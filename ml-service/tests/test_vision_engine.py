from __future__ import annotations

import base64
import random

import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.main import app
from app.vision_engine import CivicVisionEngine, decode_image_source, inspect_image_quality
from data.cv_dataset import (
    _draw_pothole,
    _noisy_pavement_background,
    _render_single_sample,
)


def _encode_data_uri(img: np.ndarray, quality: int = 92) -> str:
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    assert ok
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def test_decode_blocks_ssrf_and_handles_base64():
    img, img_hash, err = decode_image_source("http://127.0.0.1:3000/secret.jpg")
    assert img is None and err is not None

    img_meta, _, err_meta = decode_image_source("http://169.254.169.254/latest/meta-data")
    assert img_meta is None and err_meta is not None

    sample = np.full((240, 240, 3), 90, dtype=np.uint8)
    uri = _encode_data_uri(sample)
    decoded, h, derr = decode_image_source(uri)
    assert decoded is not None and derr is None and len(h) == 64


def test_opencv_image_quality_flags_blur_and_dark_images():
    rng = random.Random(101)
    np_rng = np.random.default_rng(101)
    sharp_img, _ = _render_single_sample("pothole", rng, np_rng)
    q_sharp = inspect_image_quality(sharp_img)
    assert q_sharp["isBlurry"] is False
    assert q_sharp["sharpnessScore"] > 40.0

    blurry = cv2.GaussianBlur(sharp_img, (25, 25), 9.0)
    q_blur = inspect_image_quality(blurry)
    assert q_blur["isBlurry"] is True

    dark = np.full((240, 240, 3), 12, dtype=np.uint8)
    q_dark = inspect_image_quality(dark)
    assert q_dark["isPoorLighting"] is True


def test_yolo_detects_civic_hazards_and_verifies_before_after():
    engine = CivicVisionEngine()
    assert engine.is_weights_cached, "Trained civic_yolov8n.pt artifact must exist before pytest"

    rng = random.Random(99)
    np_rng = np.random.default_rng(99)
    pothole_img, _ = _render_single_sample("pothole", rng, np_rng)
    clean_img = _noisy_pavement_background(random.Random(77), np.random.default_rng(77))

    res_pothole = engine.analyze_image(_encode_data_uri(pothole_img), conf_threshold=0.25)
    assert res_pothole["ok"] is True
    assert res_pothole["status"] == "DETECTED"
    assert res_pothole["predictedClass"] == "pothole"
    assert res_pothole["suggestedCategory"] == "Roads & Infrastructure"
    assert res_pothole["detectionCount"] >= 1
    assert res_pothole["detections"][0]["confidence"] >= 0.25

    # Pair with identical/re-encoded image -> reject duplicate repair photo
    reencoded_dup = cv2.imencode(".jpg", pothole_img, [int(cv2.IMWRITE_JPEG_QUALITY), 80])[1]
    dup_uri = "data:image/jpeg;base64," + base64.b64encode(reencoded_dup.tobytes()).decode("ascii")
    same_check = engine.verify_before_after(_encode_data_uri(pothole_img), dup_uri)
    assert same_check["ok"] is True
    assert same_check["workVerified"] is False
    assert same_check["metrics"]["sameImageDetected"] is True

    # Pair with patched same asphalt base (pothole before -> clean patch after)
    base_before = _noisy_pavement_background(random.Random(123), np.random.default_rng(123))
    base_after = base_before.copy()
    _draw_pothole(base_before, random.Random(123), np.random.default_rng(123), 160, 160, 52, 46)
    cv2.ellipse(base_after, (160, 160), (54, 48), 0, 0, 360, (78, 80, 82), -1)

    repaired = engine.verify_before_after(_encode_data_uri(base_before), _encode_data_uri(base_after))
    assert repaired["ok"] is True
    assert repaired["workVerified"] is True
    assert repaired["metrics"]["beforeDetectionCount"] >= 1
    assert repaired["metrics"]["afterDetectionCount"] == 0

    # Clean road still gives structured non-crashing response
    clean_res = engine.analyze_image(_encode_data_uri(clean_img), conf_threshold=0.28)
    assert clean_res["ok"] is True
    assert clean_res["detectionCount"] == 0


def test_fastapi_vision_endpoints():
    rng = random.Random(202)
    np_rng = np.random.default_rng(202)
    garbage_img, _ = _render_single_sample("garbage_accumulation", rng, np_rng)
    uri = _encode_data_uri(garbage_img)

    with TestClient(app) as client:
        res = client.post(
            "/api/v1/vision/analyze",
            json={"imageSource": uri, "confThreshold": 0.25, "complaintHint": "Overflowing trash bags"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["status"] == "DETECTED"
        assert body["predictedClass"] == "garbage_accumulation"
        assert body["suggestedCategory"] == "Sanitation & Solid Waste"
