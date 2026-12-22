"""Smoke test for face_service.py (no real photo required).

Run: python3 test_smoke.py
"""
import sys
import numpy as np
import cv2

import face_service as fs


def make_fake_pts():
    pts = np.zeros((468, 2), np.int32)
    pts[fs.EYE_TOP_L] = [120, 100]
    pts[fs.EYE_OUT_L] = [90, 100]
    pts[fs.EYE_TOP_R] = [260, 100]
    pts[fs.EYE_OUT_R] = [290, 100]
    pts[fs.EYE_BOT_L] = [120, 112]
    pts[fs.EYE_BOT_R] = [260, 112]
    pts[fs.BROW_IN_L] = [140, 75]
    pts[fs.BROW_MID_L] = [110, 70]
    pts[fs.BROW_OUT_L] = [80, 78]
    pts[fs.BROW_IN_R] = [230, 75]
    pts[fs.BROW_MID_R] = [260, 70]
    pts[fs.BROW_OUT_R] = [295, 78]
    pts[fs.NOSE_TIP] = [190, 140]
    pts[fs.MOUTH_L] = [150, 200]
    pts[fs.MOUTH_R] = [230, 200]
    pts[fs.LIP_TOP_L] = [150, 195]
    pts[fs.LIP_TOP_M] = [190, 192]
    pts[fs.LIP_TOP_R] = [230, 195]
    pts[fs.LIP_BOT_M] = [190, 210]
    pts[fs.CHEEK_L] = [120, 160]
    pts[fs.CHEEK_R] = [270, 160]
    pts[fs.CHIN] = [190, 250]
    return pts


def main():
    img = (np.random.rand(300, 400, 3) * 255).astype(np.uint8)

    # 1) displacement field + warp
    anchors = [(100.0, 150.0, -12.0, -6.0), (300.0, 150.0, 12.0, -6.0)]
    warped = fs.warp_image(img, anchors, radius_px=30.0)
    assert warped.shape == img.shape
    assert not np.array_equal(warped, img)
    print("1. warp_image OK")

    # 2) bbox + crop + composite
    pts = make_fake_pts()
    bbox = fs.face_bbox_from_landmarks(pts)
    print("2. face bbox:", bbox)
    region = fs.crop_face_region(img, bbox)
    assert region is not None
    fs.composite_region(img, region, bbox)
    print("   crop/composite OK, region shape:", region.shape)

    # 3) every expression on the synthetic face
    for key in fs.EXPRESSIONS:
        out = fs.apply_expression(img.copy(), [(pts, bbox)], key)
        changed = int(np.abs(out.astype(int) - img.astype(int)).sum())
        assert changed > 0, key
        print("3. %-10s OK (pixels changed: %d)" % (key, changed))

    # 4) real MediaPipe detection on a blank image
    faces = fs.get_landmarks(img)
    assert faces == []
    print("4. mediapipe blank-image detection OK, faces:", len(faces))

    # 5) jpeg encode helper
    b64 = fs.bgr_to_jpeg_b64(img)
    assert len(b64) > 100
    print("5. jpeg b64 OK, len:", len(b64))

    print("ALL SMOKE TESTS PASSED")


if __name__ == "__main__":
    main()