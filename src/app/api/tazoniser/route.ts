// ============================================================
// /api/tazoniser — server-side data access for Tazoniser
//
// The browser never talks to Supabase directly. Every request
// is authenticated with the cs_session cookie and executed with
// the service-role key, so RLS can stay enabled (with no anon
// policies) on all tazoniser_* tables.
// ============================================================

import { NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth-store";
import { getSupabase } from "@/lib/supabase";

const MAX_DYNAMIC_LISTS = 15;

type Body = Record<string, unknown> & { action?: string };

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

async function currentEmail(req: NextRequest): Promise<string | null> {
  const token = req.cookies.get("cs_session")?.value;
  if (!token) return null;
  const user = await getSessionUser(token);
  return user?.email ?? null;
}

// ── Authorization helpers ──────────────────────────────────────

async function listRole(email: string, listId: string): Promise<"owner" | "member" | null> {
  const sb = getSupabase();
  const { data: list } = await sb
    .from("tazoniser_lists").select("user_email").eq("id", listId).maybeSingle();
  if (!list) return null;
  if (list.user_email === email) return "owner";
  const { data: member } = await sb
    .from("tazoniser_list_members").select("list_id")
    .eq("list_id", listId).eq("user_email", email).maybeSingle();
  return member ? "member" : null;
}

async function canAccessList(email: string, listId: string): Promise<boolean> {
  return (await listRole(email, listId)) !== null;
}

async function canAccessTask(email: string, taskId: string): Promise<boolean> {
  const { data: task } = await getSupabase()
    .from("tazoniser_tasks").select("user_email, list_id").eq("id", taskId).maybeSingle();
  if (!task) return false;
  if (task.list_id === "generic") return task.user_email === email;
  return canAccessList(email, task.list_id);
}

async function canAccessSubTask(email: string, subTaskId: string): Promise<boolean> {
  const { data: sub } = await getSupabase()
    .from("tazoniser_subtasks").select("task_id").eq("id", subTaskId).maybeSingle();
  return !!sub && canAccessTask(email, sub.task_id);
}

// ── GET: full state for the signed-in user ─────────────────────

export async function GET(req: NextRequest) {
  const email = await currentEmail(req);
  if (!email) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const sb = getSupabase();

  const [owned, links] = await Promise.all([
    sb.from("tazoniser_lists").select("*").eq("user_email", email).order("created_at"),
    sb.from("tazoniser_list_members").select("list_id").eq("user_email", email),
  ]);
  if (owned.error || links.error) {
    return Response.json({ error: (owned.error ?? links.error)!.message }, { status: 500 });
  }

  const ownedLists = owned.data ?? [];
  const ownedIds = new Set(ownedLists.map((l) => l.id));
  const foreignIds = (links.data ?? []).map((r) => r.list_id).filter((id) => !ownedIds.has(id));

  const [shared, generic] = await Promise.all([
    foreignIds.length
      ? sb.from("tazoniser_lists").select("*").in("id", foreignIds).order("created_at")
      : Promise.resolve({ data: [], error: null }),
    sb.from("tazoniser_tasks").select("*")
      .eq("user_email", email).eq("list_id", "generic").order("created_at"),
  ]);

  const lists = [...ownedLists, ...(shared.data ?? [])];
  const listIds = lists.map((l) => l.id);

  const [listTasks, members] = await Promise.all([
    listIds.length
      ? sb.from("tazoniser_tasks").select("*").in("list_id", listIds).order("created_at")
      : Promise.resolve({ data: [], error: null }),
    listIds.length
      ? sb.from("tazoniser_list_members").select("*").in("list_id", listIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const taskIds = [...(generic.data ?? []), ...(listTasks.data ?? [])].map((t) => t.id);
  const subtasks = taskIds.length
    ? await sb.from("tazoniser_subtasks").select("*").in("task_id", taskIds).order("created_at")
    : { data: [], error: null };

  return Response.json({
    lists,
    genericTasks: generic.data ?? [],
    listTasks: listTasks.data ?? [],
    members: members.data ?? [],
    subtasks: subtasks.data ?? [],
  });
}

// ── POST: mutations ────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const email = await currentEmail(req);
  if (!email) return Response.json({ error: "Unauthorized" }, { status: 401 });

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }

  const sb = getSupabase();
  const forbidden = () => Response.json({ error: "Forbidden" }, { status: 403 });
  const bad = () => Response.json({ error: "Invalid request" }, { status: 400 });

  const id = str(body.id);
  const taskId = str(body.taskId);
  const listId = str(body.listId);

  let result: { error: { message: string } | null };

  switch (body.action) {
    // Tasks ---------------------------------------------------
    case "addTask": {
      const title = str(body.text);
      if (!id || !title) return bad();
      const target = listId ?? "generic";
      if (target !== "generic" && !(await canAccessList(email, target))) return forbidden();
      result = await sb.from("tazoniser_tasks").insert({
        id, user_email: email, list_id: target, title, done: false, comment: "",
      });
      break;
    }
    case "updateTask": {
      if (!taskId) return bad();
      if (!(await canAccessTask(email, taskId))) return forbidden();
      const patch: Record<string, unknown> = {};
      if (typeof body.done === "boolean") patch.done = body.done;
      if (typeof body.comment === "string") patch.comment = body.comment.trim();
      if (!Object.keys(patch).length) return bad();
      result = await sb.from("tazoniser_tasks").update(patch).eq("id", taskId);
      break;
    }
    case "deleteTask": {
      if (!taskId) return bad();
      if (!(await canAccessTask(email, taskId))) return forbidden();
      result = await sb.from("tazoniser_tasks").delete().eq("id", taskId);
      break;
    }

    // Lists ---------------------------------------------------
    case "createList": {
      const name = str(body.name);
      if (!id || !name) return bad();
      const { count } = await sb.from("tazoniser_lists")
        .select("id", { count: "exact", head: true }).eq("user_email", email);
      if ((count ?? 0) >= MAX_DYNAMIC_LISTS) {
        return Response.json({ error: "List limit reached" }, { status: 409 });
      }
      result = await sb.from("tazoniser_lists").insert({ id, user_email: email, name });
      break;
    }
    case "renameList": {
      const name = str(body.name);
      if (!listId || !name) return bad();
      if ((await listRole(email, listId)) !== "owner") return forbidden();
      result = await sb.from("tazoniser_lists").update({ name }).eq("id", listId);
      break;
    }
    case "deleteList": {
      if (!listId) return bad();
      if ((await listRole(email, listId)) !== "owner") return forbidden();
      result = await sb.from("tazoniser_lists").delete().eq("id", listId);
      break;
    }

    // Sub-tasks -----------------------------------------------
    case "addSubTask": {
      const title = str(body.text);
      if (!id || !taskId || !title) return bad();
      if (!(await canAccessTask(email, taskId))) return forbidden();
      result = await sb.from("tazoniser_subtasks").insert({
        id, task_id: taskId, user_email: email, title, done: false,
      });
      break;
    }
    case "toggleSubTask": {
      const subTaskId = str(body.subTaskId);
      if (!subTaskId || typeof body.done !== "boolean") return bad();
      if (!(await canAccessSubTask(email, subTaskId))) return forbidden();
      result = await sb.from("tazoniser_subtasks").update({ done: body.done }).eq("id", subTaskId);
      break;
    }
    case "deleteSubTask": {
      const subTaskId = str(body.subTaskId);
      if (!subTaskId) return bad();
      if (!(await canAccessSubTask(email, subTaskId))) return forbidden();
      result = await sb.from("tazoniser_subtasks").delete().eq("id", subTaskId);
      break;
    }

    // Sharing -------------------------------------------------
    case "inviteMember": {
      const invitee = str(body.memberEmail)?.toLowerCase();
      if (!listId || !invitee || invitee === email) return bad();
      if ((await listRole(email, listId)) !== "owner") return forbidden();
      result = await sb.from("tazoniser_list_members").upsert({ list_id: listId, user_email: invitee });
      break;
    }
    case "removeMember": {
      const member = str(body.memberEmail)?.toLowerCase();
      if (!listId || !member) return bad();
      // Owners can remove anyone; members can remove themselves (leave).
      const role = await listRole(email, listId);
      if (role !== "owner" && !(role === "member" && member === email)) return forbidden();
      result = await sb.from("tazoniser_list_members").delete()
        .eq("list_id", listId).eq("user_email", member);
      break;
    }

    default:
      return bad();
  }

  if (result.error) return Response.json({ error: result.error.message }, { status: 500 });
  return Response.json({ ok: true });
}
