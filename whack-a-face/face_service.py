#!/usr/bin/env python3
"""Whack-a-Face expression service.

Generates real face-expression images from an uploaded photo using
MediaPipe face-mesh landmarks + Gaussian control-point warping.
"""

import base64
import io
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np

print("importing mediapipe (first run may take a moment)...")
import mediapipe as mp 

MODEL_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "models", "face_landmarker.task")

# --- MediaPipe face-mesh  landmark indices (canonical 468 set) ---
MOUTH_L, MOUTH_R = 61, 291          # mouth corners
LIP_TOP_L, LIP_TOP_M, LIP_TOP_R = 13, 78, 323
LIP_BOT_L, LIP_BOT_M, LIP_BOT_R = 14, 170, 375
CHEEK_L, CHEEK_R = 234, 454
BROW_IN_L, BROW_IN_R = 334, 105     # inner brows (near nose bridge)
BROW_MID_L, BROW_MID_R = 336, 53
BROW_OUT_L, BROW_OUT_R = 276, 64
EYE_OUT_L, EYE_OUT_R = 263, 33
EYE_TOP_L, EYE_TOP_R = 386, 159     # upper lid midpoints
EYE_BOT_L, EYE_BOT_R = 374, 145     # lower lid midpoints
NOSE_TIP, NOSE_ROOT = 1, 2
CHIN = 152


# --- Gaussian control-point displacement (smooth local warping) ---
def build_displacement_field(shape, anchors, radius_px, intensity=1.0):
    """Anchors: list of (x, y, dx, dy). Returns float32 (H, W, 2) field."""
    h, w = shape[:2]
    field = np.zeros((h, w, 2), dtype=np.float32)
    if not anchors:
        return field
    ys, xs = np.mgrid[0:h, 0:w]
    r = max(3.0, float(radius_px))
    sigma2 = (r * 0.65) ** 2
    for ax, ay, dx, dy in anchors:
        if abs(dx) < 0.35 and abs(dy) < 0.35:
            continue
        d2 = (xs - ax) ** 2 + (ys - ay) ** 2
        g = np.exp(-d2 / (2 * sigma2)) * intensity
        g = g.astype(np.float32)
        field[..., 0] += g * dx
        field[..., 1] += g * dy
    return field


def warp_image(img, anchors, radius_px, intensity=1.0):
    """Warp img (BGR uint8) using Gaussian control-point displacement."""
    h, w = img.shape[:2]
    field = build_displacement_field((h, w), anchors, radius_px, intensity)
    map_x = np.broadcast_to(np.arange(w, dtype=np.float32), (h, w)) - field[..., 0]
    map_y = np.broadcast_to(np.arange(h, dtype=np.float32)[:, None], (h, w)) - field[..., 1]
    return cv2.remap(img, map_x, map_y, cv2.INTER_LINEAR,
                     borderMode=cv2.BORDER_REPLICATE)


def face_bbox_from_landmarks(pts):
    """Minimal bounding box around the face core (eyes + brows + mouth)."""
    core = [pts[i] for i in (EYE_OUT_L, EYE_OUT_R, BROW_OUT_L, BROW_OUT_R,
                             MOUTH_L, MOUTH_R, NOSE_TIP, EYE_TOP_L, EYE_TOP_R)]
    xs = [p[0] for p in core]
    ys = [p[1] for p in core]
    pad_x = int((max(xs) - min(xs)) * 0.35)
    pad_y = int((max(ys) - min(ys)) * 0.35)
    return (int(min(xs) - pad_x), int(min(ys) - pad_y),
            int(max(xs) + pad_x), int(max(ys) + pad_y))


def crop_face_region(img, bbox):
    h, w = img.shape[:2]
    x0 = max(0, bbox[0]); y0 = max(0, bbox[1])
    x1 = min(w, bbox[2]); y1 = min(h, bbox[3])
    if x1 - x0 < 32 or y1 - y0 < 32:
        return None
    return img[y0:y1, x0:x1].copy()


def composite_region(img, region, bbox, blur_px=6):
    """Blend the warped region back with a feathered mask."""
    h, w = img.shape[:2]
    x0, y0, x1, y1 = bbox
    mask = np.ones(region.shape[:2], dtype=np.float32)
    if blur_px and blur_px > 0:
        k = 2 * int(blur_px) + 1
        mask = cv2.GaussianBlur(mask, (k, k), 0)
    img[y0:y1, x0:x1] = (mask[..., None] * region +
                          (1 - mask[..., None]) * img[y0:y1, x0:x1]).astype(np.uint8)


_landmarker = None
_landmarker_lock = threading.RLock()  # reentrant: detect() holds it while _get_landmarker re-acquires


def _get_landmarker():
    """Lazily create (and share) a MediaPipe Tasks FaceLandmarker."""
    global _landmarker
    with _landmarker_lock:
        if _landmarker is None:
            options = mp.tasks.vision.FaceLandmarkerOptions(
                base_options=mp.tasks.BaseOptions(model_asset_path=MODEL_PATH),
                num_faces=16,
                min_face_detection_confidence=0.4,
                min_face_presence_confidence=0.4,
            )
            _landmarker = mp.tasks.vision.FaceLandmarker.create_from_options(options)
    return _landmarker


def get_landmarks(bgr_img):
    """Detect all faces. Returns list of (468x2 int32 pts, face_bbox) or []."""
    rgb = np.ascontiguousarray(cv2.cvtColor(bgr_img, cv2.COLOR_BGR2RGB))
    mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
    with _landmarker_lock:
        result = _get_landmarker().detect(mp_img)
    if not result.face_landmarks:
        return []
    h, w = bgr_img.shape[:2]
    faces = []
    for landmark_list in result.face_landmarks:
        pts = np.zeros((468, 2), dtype=np.int32)
        for i, lm in enumerate(landmark_list[:468]):
            pts[i] = [int(lm.x * w), int(lm.y * h)]
        faces.append((pts, face_bbox_from_landmarks(pts)))
    return faces


# --- Expression recipes (delta offsets, all in px) ---
def recipe_smile(u):
    return [
        (MOUTH_L, (-2 * u, -1 * u)), (MOUTH_R, (2 * u, -1 * u)),
        (LIP_TOP_L, (0.6 * u, -0.7 * u)), (LIP_TOP_R, (-0.6 * u, -0.7 * u)),
        (LIP_TOP_M, (0, 0.5 * u)),
        (LIP_BOT_M, (0, 0.9 * u)),
        (CHEEK_L, (-0.9 * u, -1.4 * u)), (CHEEK_R, (0.9 * u, -1.4 * u)),
        (EYE_BOT_L, (0, 0.6 * u)), (EYE_BOT_R, (0, 0.6 * u)),
    ]


def recipe_grin(u):
    return [
        (MOUTH_L, (-2.4 * u, -2.6 * u)), (MOUTH_R, (2.4 * u, -2.6 * u)),
        (LIP_TOP_L, (0.9 * u, -1.6 * u)), (LIP_TOP_R, (-0.9 * u, -1.6 * u)),
        (LIP_TOP_M, (0, 0.9 * u)),
        (LIP_BOT_M, (0, 3.4 * u)), (CHIN, (0, 0.8 * u)),
        (CHEEK_L, (-1.2 * u, -1.9 * u)), (CHEEK_R, (1.2 * u, -1.9 * u)),
        (EYE_BOT_L, (0, 1.0 * u)), (EYE_BOT_R, (0, 1.0 * u)),
    ]


def recipe_sad(u):
    return [
        (MOUTH_L, (0.9 * u, 2.2 * u)), (MOUTH_R, (-0.9 * u, 2.2 * u)),
        (LIP_TOP_L, (0.4 * u, 1.0 * u)), (LIP_TOP_R, (-0.4 * u, 1.0 * u)),
        (LIP_TOP_M, (0, 1.7 * u)), (LIP_BOT_M, (0, 1.3 * u)),
        (BROW_IN_L, (0, -1.8 * u)), (BROW_IN_R, (0, -1.8 * u)),
        (BROW_MID_L, (0, -0.9 * u)), (BROW_MID_R, (0, -0.9 * u)),
    ]


def recipe_angry(u):
    return [
        (BROW_IN_L, (0, -2.6 * u)), (BROW_IN_R, (0, -2.6 * u)),
        (BROW_MID_L, (0, -1.3 * u)), (BROW_MID_R, (0, -1.3 * u)),
        (EYE_TOP_L, (0, -0.9 * u)), (EYE_TOP_R, (0, -0.9 * u)),
        (EYE_OUT_L, (0, -0.5 * u)), (EYE_OUT_R, (0, -0.5 * u)),
        (MOUTH_L, (0.5 * u, 1.6 * u)), (MOUTH_R, (-0.5 * u, 1.6 * u)),
        (NOSE_TIP, (0, -0.4 * u)),
    ]


def recipe_surprised(u):
    return [
        (BROW_IN_L, (0, -3.6 * u)), (BROW_IN_R, (0, -3.6 * u)),
        (BROW_MID_L, (0, -3.0 * u)), (BROW_MID_R, (0, -3.0 * u)),
        (BROW_OUT_L, (0, -2.2 * u)), (BROW_OUT_R, (0, -2.2 * u)),
        (EYE_BOT_L, (0, 1.9 * u)), (EYE_BOT_R, (0, 1.9 * u)),
        (MOUTH_L, (-0.7 * u, 1.2 * u)), (MOUTH_R, (0.7 * u, 1.2 * u)),
        (LIP_TOP_M, (0, -0.9 * u)), (LIP_BOT_M, (0, 2.8 * u)),
    ]


def recipe_sleepy(u):
    return [
        (EYE_TOP_L, (0, 1.4 * u)), (EYE_TOP_R, (0, 1.4 * u)),
        (EYE_BOT_L, (0, -0.7 * u)), (EYE_BOT_R, (0, -0.7 * u)),
        (MOUTH_L, (0.5 * u, 0.8 * u)), (MOUTH_R, (-0.5 * u, 0.8 * u)),
        (LIP_BOT_M, (0, 0.6 * u)),
        (BROW_MID_L, (0, 0.8 * u)), (BROW_MID_R, (0, 0.8 * u)),
    ]


EXPRESSIONS = {
    "smile": {"label": "Smiling", "recipe": recipe_smile, "radius": 0.55, "intensity": 1.0},
    "grin": {"label": "Grinning", "recipe": recipe_grin, "radius": 0.62, "intensity": 1.0},
    "sad": {"label": "Sad", "recipe": recipe_sad, "radius": 0.55, "intensity": 1.0},
    "angry": {"label": "Angry", "recipe": recipe_angry, "radius": 0.50, "intensity": 1.0},
    "surprised": {"label": "Surprised", "recipe": recipe_surprised, "radius": 0.55, "intensity": 1.0},
    "sleepy": {"label": "Sleepy", "recipe": recipe_sleepy, "radius": 0.42, "intensity": 1.0},
    "cool": {"label": "Cool", "overlay": True},
}


def apply_expression(img, faces, key):
    """Return a warped copy of img (BGR) with the expression applied.

    faces: list of (pts, bbox) from get_landmarks().
    For 'cool', only a sunglasses overlay is added (no warping).
    """
    spec = EXPRESSIONS[key]
    out = img.copy()
    if spec.get("overlay"):
        draw_sunglasses(out, faces)
        return out
    for pts, bbox in faces:
        u = max(6.0, (bbox[2] - bbox[0]) / 26.0)
        anchors = []
        for idx, (dx, dy) in spec["recipe"](u):
            p = pts[idx]
            anchors.append((float(p[0]), float(p[1]), dx, dy))
        region = crop_face_region(out, bbox)
        if region is None:
            continue
        anchors_local = [(ax - bbox[0], ay - bbox[1], dx, dy)
                         for ax, ay, dx, dy in anchors]
        warped = warp_image(region, anchors_local,
                            radius_px=u * spec["radius"],
                            intensity=spec["intensity"])
        composite_region(out, warped, bbox,
                         blur_px=max(3, int(u * 0.5)))
    return out


def draw_sunglasses(img, faces):
    """Draw a simple wayfarer-style sunglasses pair over each face."""
    h, w = img.shape[:2]
    for pts, bbox in faces:
        eye_l = pts[EYE_TOP_L].astype(np.float32)
        eye_r = pts[EYE_TOP_R].astype(np.float32)
        eye_out_l = pts[EYE_OUT_L]
        eye_out_r = pts[EYE_OUT_R]
        brow_l = pts[BROW_MID_L]
        brow_r = pts[BROW_MID_R]

        lens_w = int(np.linalg.norm(eye_out_l - eye_out_r))
        if lens_w < 24:
            continue
        cx_l, cy_l = int(eye_l[0]), int(eye_l[1])
        cx_r, cy_r = int(eye_r[0]), int(eye_r[1])
        bw = max(8, int(lens_w * 0.16))

        def draw_lens(cx, cy, arm_x0, arm_x1):
            hw, hh = int(lens_w * 0.52), int(lens_w * 0.42)
            x0 = max(0, cx - hw); y0 = max(0, cy - hh)
            x1 = min(w, cx + hw); y1 = min(h, cy + hh)
            sub = img[y0:y1, x0:x1]
            mh, mw = sub.shape[:2]
            mask = np.zeros((mh, mw), dtype=np.uint8)
            cv2.ellipse(mask, (cx - x0, cy - y0), (hw, hh), 0, 0, 360, 255, -1)
            tint = np.zeros_like(sub)
            tint[:, :] = (70, 45, 20)  # BGR amber-dark
            sub[mask > 0] = cv2.addWeighted(
                sub[mask > 0], 0.35, tint[mask > 0], 0.65, 0)
            # frame
            cv2.ellipse(sub, (cx - x0, cy - y0), (hw, hh), 0, 0, 360,
                        (30, 25, 20), max(2, bw))
            # temple arm (lens edge -> outer eye corner)
            ax0 = max(0, min(arm_x0, arm_x1))
            ax1 = min(w, max(arm_x0, arm_x1))
            if ax1 > ax0:
                img[cy - 2:cy + 2, ax0:ax1] = (30, 25, 20)

        draw_lens(cx_l, cy_l, cx_l - int(lens_w * 0.5), eye_out_l[0])
        draw_lens(cx_r, cy_r, cx_r + int(lens_w * 0.5), eye_out_r[0])
        # bridge between lenses
        b1 = (min(cx_l, cx_r) + int(lens_w * 0.35),
              int((cy_l + cy_r) / 2) - int(lens_w * 0.10))
        b2 = (max(cx_l, cx_r) - int(lens_w * 0.35),
              int((cy_l + cy_r) / 2) - int(lens_w * 0.10))
        cv2.line(img, b1, b2, (30, 25, 20), bw)


# --- Image helpers ---
def bgr_to_jpeg_b64(img, quality=88, max_side=1280):
    h, w = img.shape[:2]
    if max(h, w) > max_side:
        scale = max_side / max(h, w)
        img = cv2.resize(img, (int(w * scale), int(h * scale)),
                         interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError("JPEG encode failed")
    return base64.b64encode(buf.tobytes()).decode("ascii")


def decode_upload(data):
    if data.startswith(b"base64,"):
        data = data[len("base64,"):]
    try:
        raw = base64.b64decode(data, validate=True)
    except Exception:
        raw = data
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode image. Send a JPEG/PNG photo.")
    return img


class ServiceHandler(BaseHTTPRequestHandler):
    server_version = "WhackFaceService/1.0"

    def _send_json(self, obj, status=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if self.path in ("/", "/health"):
            self._send_json({"status": "ok",
                             "expressions": list(EXPRESSIONS.keys())})
        else:
            self._send_json({"error": "Not found"}, 404)

    def do_POST(self):
        if self.path.rstrip("/") != "/generate":
            self._send_json({"error": "Not found"}, 404)
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            if length <= 0 or length > 15_000_000:
                self._send_json({"error": "Body must be 1..15MB"}, 400)
                return
            img = decode_upload(self.rfile.read(length))
            faces = get_landmarks(img)
            if not faces:
                self._send_json(
                    {"error": "No face detected. Use a clear frontal photo."},
                    422)
                return
            result = {"faces_detected": len(faces), "images": {}}
            for key in EXPRESSIONS:
                out = apply_expression(img, faces, key)
                result["images"][key] = bgr_to_jpeg_b64(out)
            self._send_json(result)
        except ValueError as e:
            self._send_json({"error": str(e)}, 400)
        except Exception as e:
            print("generate error:", e, file=sys.stderr)
            self._send_json({"error": "Internal error: %s" % e}, 500)

    def log_message(self, fmt, *args):
        sys.stdout.write("[%s] %s\n" % (self.address_string(), fmt % args))


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    httpd = ThreadingHTTPServer(("127.0.0.1", port), ServiceHandler)
    print("Whack-a-Face expression service listening on http://127.0.0.1:%d"
          % port)
    print("POST /generate  (raw image bytes or base64 body)")
    httpd.serve_forever()


if __name__ == "__main__":
    main()
