"""Pytest Suite for IntelliCivic Module 1 ML Engine."""

from __future__ import annotations

import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.language import detect_language, normalize_civic_text
from app.main import app, engine
from app.priority_rules import extract_priority_signals, fuse_priority_prediction
from train_evaluate import BUNDLE_PATH, run_training_and_evaluation


def ensure_trained() -> None:
    if not BUNDLE_PATH.exists():
        run_training_and_evaluation()
    if not engine.is_loaded:
        engine.load()


def test_hinglish_language_detection_and_normalization():
    text = "School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai."
    lang = detect_language(text)
    assert lang.iso_code == "hi"
    assert lang.is_code_mixed is True
    assert "Hinglish" in lang.label

    norm = normalize_civic_text(text)
    assert "waterlogging" in norm
    assert "pothole" in norm
    assert "school" in norm


def test_unicode_script_language_detection():
    assert detect_language("सड़क पर बड़ा गड्ढा है").iso_code == "hi"
    assert detect_language("தெருவிளக்கு எரியவில்லை").iso_code == "ta"
    assert detect_language("Broken streetlight near market road").iso_code == "en"


def test_priority_rules_escalate_electrical_and_school_pothole():
    hinglish = "School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai."
    norm = normalize_civic_text(hinglish)
    signals = extract_priority_signals(hinglish, norm)
    codes = {s.code for s in signals}
    assert "VULNERABLE_PUBLIC_ZONE" in codes
    assert "SEVERE_FLOODING_OR_BLOCKAGE" in codes

    final_prio, conf, reasons = fuse_priority_prediction("MEDIUM", {"MEDIUM": 0.65, "HIGH": 0.3}, signals)
    assert final_prio == "HIGH"
    assert conf >= 0.74
    assert len(reasons) >= 1

    elec = "Live electric wire sparking on wet pavement outside hospital."
    elec_signals = extract_priority_signals(elec, normalize_civic_text(elec))
    crit_prio, crit_conf, _ = fuse_priority_prediction("HIGH", {"HIGH": 0.7}, elec_signals)
    assert crit_prio == "CRITICAL"
    assert crit_conf >= 0.88


def test_end_to_end_ml_engine_on_user_hinglish_example():
    ensure_trained()
    res = engine.predict(
        title="Road Damage Near School",
        description="School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai.",
    )
    assert res["categoryName"] == "Roads & Infrastructure"
    assert res["departmentName"] == "Roads & Infrastructure"
    assert res["priority"] == "HIGH"
    assert res["detectedLanguage"]["code"] == "hi"
    assert 0.0 < res["confidenceScore"] <= 1.0
    assert len(res["summary"]) > 10
    assert len(res["explanation"]["categoryFactors"]) >= 1
    assert res["model"]["provider"] == "python-ml"
    # ~141 MB standalone for Module 1; ~515 MB peak when SentenceTransformer + PyTorch CPU are also loaded
    assert res["model"]["rssMb"] if "rssMb" in res["model"] else engine.get_rss_mb() < 900


def test_fastapi_endpoints_and_bearer_auth():
    ensure_trained()
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["ok"] is True

    # Open when ML_SERVICE_SECRET unset
    resp = client.post(
        "/api/v1/triage/analyze",
        json={
            "title": "Garbage overflow",
            "description": "Uncollected community garbage bin spilling onto street for 4 days.",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["categoryName"] == "Sanitation & Solid Waste"
    assert "explanation" in body

    # Enforce bearer auth when ML_SERVICE_SECRET is set
    prev = os.environ.get("ML_SERVICE_SECRET")
    os.environ["ML_SERVICE_SECRET"] = "test-ml-secret-123"
    try:
        unauth = client.post(
            "/api/v1/triage/analyze",
            json={"title": "Test", "description": "Deep pothole near school crossing"},
        )
        assert unauth.status_code == 401

        auth = client.post(
            "/api/v1/triage/analyze",
            headers={"Authorization": "Bearer test-ml-secret-123"},
            json={"title": "Test", "description": "Deep pothole near school crossing"},
        )
        assert auth.status_code == 200
    finally:
        if prev is None:
            os.environ.pop("ML_SERVICE_SECRET", None)
        else:
            os.environ["ML_SERVICE_SECRET"] = prev
