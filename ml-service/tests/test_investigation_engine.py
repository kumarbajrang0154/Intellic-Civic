from __future__ import annotations

from fastapi.testclient import TestClient

from app.duplicate_engine import LOCAL_MODEL_DIR, SemanticDuplicateEngine
from app.investigation_engine import InvestigationEngine, detect_playbook_key
from app.main import app
from data.investigation_dataset import SYNTHETIC_HISTORICAL_CASES, SYNTHETIC_QUERIES


def test_playbook_detection_hinglish_and_cv_hint():
    assert detect_playbook_key("Naala band hai paani bhar raha hai", "Water Supply") == "drainage_flooding"
    assert detect_playbook_key("Large hazard outside market", "", ["pothole"]) == "road_pothole"
    assert detect_playbook_key("Kachra dher footpath par", "Sanitation") == "garbage_sanitation"
    assert detect_playbook_key("Bijli ka khula taar", "Electricity") == "streetlight_electrical"


def test_investigation_retrieves_grounded_cases_and_marks_causes_unconfirmed():
    dup_engine = SemanticDuplicateEngine()
    if (LOCAL_MODEL_DIR / "modules.json").exists():
        dup_engine.ensure_embedder(allow_remote_download=False)
    inv_engine = InvestigationEngine(dup_engine)

    q = dict(SYNTHETIC_QUERIES[0]["query"])
    q["isInHotspot"] = True
    q["hotspotLabel"] = "HS-01 · Ward 12 Drainage"
    q["visionBlurry"] = True

    res = inv_engine.assist(q, SYNTHETIC_HISTORICAL_CASES, max_cases=6)
    assert res["ok"] is True
    if (LOCAL_MODEL_DIR / "modules.json").exists():
        assert res["retrievalBackend"] == "python-rag-minilm"
    assert res["playbookKey"] == "drainage_flooding"
    assert res["similarCaseCount"] >= 3
    assert res["resolvedCaseCount"] >= 3
    assert res["groundingCheck"]["allCitedTicketsValid"] is True

    # Every hypothesis must explicitly remain unconfirmed
    for cause in res["possibleRootCauses"]:
        assert cause["confirmed"] is False
        assert "UNCONFIRMED" in cause["statusLabel"]

    # Context-enriched checklist items must appear
    checklist_ids = {item["id"] for item in res["investigationChecklist"]}
    assert "ctx-hotspot" in checklist_ids
    assert "ctx-cv-quality" in checklist_ids
    assert "ctx-reopen" in checklist_ids  # INC-HIST-1003 had reopenCount=1


def test_empty_corpus_never_fabricates_history():
    dup_engine = SemanticDuplicateEngine()
    inv_engine = InvestigationEngine(dup_engine)
    res = inv_engine.assist(
        {"id": "solo-1", "title": "Overflowing drain near school", "description": "Blocked culvert"},
        [],
    )
    assert res["ok"] is True
    assert res["similarCaseCount"] == 0
    assert res["groundingCheck"]["zeroHistoricalCases"] is True
    assert all(r["citedTicketId"] is None for r in res["resolutionRecommendations"])


def test_fastapi_investigation_endpoint():
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/investigation/assist",
            json={
                "query": SYNTHETIC_QUERIES[1]["query"],
                "candidates": SYNTHETIC_HISTORICAL_CASES,
                "maxCases": 3,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["playbookKey"] == "road_pothole"
        assert body["groundingCheck"]["allCitedTicketsValid"] is True
        assert body["similarCaseCount"] >= 1
