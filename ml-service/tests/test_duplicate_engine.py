"""Pytest Suite for IntelliCivic Module 2 Semantic Duplicate Detection Engine."""

from __future__ import annotations

import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.duplicate_engine import SemanticDuplicateEngine, compute_geo_score, compute_temporal_score, haversine_distance_meters
from app.main import app


def test_haversine_geo_and_temporal_decay_math():
    dist_m = haversine_distance_meters(28.6139, 77.2090, 28.6148, 77.2090)
    assert 95 <= dist_m <= 105
    near_geo = compute_geo_score(dist_m)
    far_geo = compute_geo_score(2500.0)
    assert near_geo is not None and near_geo > 0.85
    assert far_geo == 0.0

    from datetime import datetime, timedelta, timezone

    now = datetime(2026, 12, 18, 12, 0, tzinfo=timezone.utc)
    recent_score, recent_hours = compute_temporal_score(now, now - timedelta(hours=6))
    stale_score, stale_days_hours = compute_temporal_score(now, now - timedelta(days=70))
    assert recent_score is not None and recent_score > 0.95
    assert recent_hours == 6.0
    assert stale_score == 0.0
    assert stale_days_hours == 70 * 24.0


def test_semantic_paraphrase_and_hinglish_matching():
    engine = SemanticDuplicateEngine()
    engine.ensure_embedder(allow_remote_download=False)

    query = {
        "id": "q-hinglish",
        "ticketId": "IC-M2-1",
        "title": "School ke paas sadak par bada gaddha",
        "description": "School ke paas road par bahut bada pothole hai aur baarish ka paani bhar jata hai.",
        "category": "Roads & Infrastructure",
        "latitude": 28.6139,
        "longitude": 77.2090,
        "createdAt": "2026-12-18T10:00:00Z",
    }

    candidates = [
        {
            "id": "c-true-paraphrase",
            "ticketId": "IC-M2-2",
            "title": "Waterlogged asphalt cavity near school gate",
            "description": "Large deep pothole on school road collecting rainwater and causing hazard.",
            "category": "Roads & Infrastructure",
            "latitude": 28.6143,
            "longitude": 77.2092,
            "createdAt": "2026-12-18T02:00:00Z",
        },
        {
            "id": "c-colocated-garbage",
            "ticketId": "IC-M2-3",
            "title": "Overflowing garbage dustbin at main corner",
            "description": "Solid waste rubbish uncollected for 3 days causing foul smell.",
            "category": "Sanitation & Solid Waste",
            "latitude": 28.61391,
            "longitude": 77.20901,
            "createdAt": "2026-12-18T09:00:00Z",
        },
        {
            "id": "c-far-away",
            "ticketId": "IC-M2-4",
            "title": "Waterlogged asphalt cavity near school gate",
            "description": "Large deep pothole on school road collecting rainwater and causing hazard.",
            "category": "Roads & Infrastructure",
            "latitude": 28.7200,
            "longitude": 77.3100,
            "createdAt": "2026-12-18T08:00:00Z",
        },
        {
            "id": "c-stale",
            "ticketId": "IC-M2-5",
            "title": "Waterlogged asphalt cavity near school gate",
            "description": "Large deep pothole on school road collecting rainwater and causing hazard.",
            "category": "Roads & Infrastructure",
            "latitude": 28.6140,
            "longitude": 77.2091,
            "createdAt": "2026-09-01T08:00:00Z",
        },
    ]

    result = engine.score_query_against_candidates(query, candidates, threshold=0.45)
    matched_ids = [m["id"] for m in result["matches"]]
    assert "c-true-paraphrase" in matched_ids
    assert "c-colocated-garbage" not in matched_ids
    assert "c-far-away" not in matched_ids
    assert "c-stale" not in matched_ids
    assert len(result["clusters"]) == 1
    assert result["clusters"][0]["memberCount"] == 2
    assert len(result["matches"][0]["reasons"]) >= 1


def test_fastapi_duplicate_scoring_endpoint_and_auth():
    client = TestClient(app)

    payload = {
        "query": {
            "id": "cmp-q",
            "ticketId": "IC-Q",
            "title": "Main water supply pipe burst near hospital",
            "description": "Clean drinking water flooding main street junction.",
            "categoryId": "cat-water-uuid",
            "latitude": 28.6182,
            "longitude": 77.2021,
            "createdAt": "2026-12-18T09:00:00Z",
        },
        "candidates": [
            {
                "id": "cmp-c1",
                "ticketId": "IC-C1",
                "title": "Broken municipal water line flooding hospital road",
                "description": "Potable pipe rupture wasting drinking water near hospital gate.",
                "categoryId": "cat-water-uuid",
                "category": "Water Supply & Sanitation",
                "latitude": 28.6185,
                "longitude": 77.2023,
                "createdAt": "2026-12-18T06:00:00Z",
            }
        ],
    }

    resp = client.post("/api/v1/duplicates/score", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is True
    assert len(body["matches"]) == 1
    assert body["matches"][0]["ticketId"] == "IC-C1"
    assert body["matches"][0]["similarityScore"] >= 0.45

    prev = os.environ.get("ML_SERVICE_SECRET")
    try:
        os.environ["ML_SERVICE_SECRET"] = "dup-test-secret"
        unauth = client.post("/api/v1/duplicates/score", json=payload)
        assert unauth.status_code == 401
        auth = client.post(
            "/api/v1/duplicates/score",
            json=payload,
            headers={"Authorization": "Bearer dup-test-secret"},
        )
        assert auth.status_code == 200
    finally:
        if prev is None:
            os.environ.pop("ML_SERVICE_SECRET", None)
        else:
            os.environ["ML_SERVICE_SECRET"] = prev
