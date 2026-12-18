-- ============================================================
-- CalmSpace — RLS lockdown
--
-- CalmSpace uses its own auth (users table + cs_session cookie),
-- not Supabase Auth, so Postgres cannot tell which user a browser
-- request belongs to. All data access therefore goes through the
-- Next.js server using SUPABASE_SERVICE_ROLE_KEY, which bypasses
-- RLS. The public anon key gets NO access at all.
--
-- Run in the Supabase SQL editor. Safe to re-run.
-- ============================================================

alter table public.users                  enable row level security;
alter table public.tazoniser_lists        enable row level security;
alter table public.tazoniser_tasks        enable row level security;
alter table public.tazoniser_subtasks     enable row level security;
alter table public.tazoniser_list_members enable row level security;

-- Remove any policies that were added to "make it work again"
-- (e.g. USING (true) for anon). No policies = deny-all for anon.
do $$
declare p record;
begin
  for p in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in ('users','tazoniser_lists','tazoniser_tasks',
                        'tazoniser_subtasks','tazoniser_list_members')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;
