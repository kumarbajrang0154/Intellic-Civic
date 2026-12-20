from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.geo_engine import GeoSpatialEngine, haversine_meters
from app.main import app
from data.geo_dataset import generate_synthetic_geo_benchmark


def test_haversine_sanity():
    # ~0.00449 deg lat is ~500m
    dist = haversine_meters(28.6315, 77.2167, 28.6360, 77.2167)
    assert 480.0 < dist < 520.0


def test_dbscan_identifies_five_clusters_and_outliers():
    benchmark = generate_synthetic_geo_benchmark(seed=42)
    engine = GeoSpatialEngine()
    res = engine.analyze(
        benchmark["records"],
        eps_meters=450,
        min_samples=3,
        lookback_days=30,
        reference_now_iso=benchmark["referenceNowIso"],
    )

    assert res["algorithm"] == "DBSCAN_HAVERSINE"
    assert res["metrics"]["totalGeotagged"] == 50
    assert res["metrics"]["hotspotCount"] == 5
    assert res["metrics"]["noiseCount"] == 9
    assert res["metrics"]["clusteredCount"] == 41
    assert res["metrics"]["silhouetteScore"] is not None
    assert res["metrics"]["silhouetteScore"] > 0.75
    assert res["metrics"]["daviesBouldinScore"] is not None
    assert res["metrics"]["daviesBouldinScore"] < 0.5

    # Every hotspot must include buffered polygon vertices & explainable reasons
    for hs in res["hotspots"]:
        assert len(hs["hullPolygon"]) >= 3
        assert len(hs["reasons"]) >= 2
        assert hs["intensityScore"] > 0

    # Trend classification verification
    ward_trends = {hs["ward"]: hs["trendDirection"] for hs in res["hotspots"]}
    assert ward_trends["Ward 01 - Connaught Core"] == "EMERGING"
    assert ward_trends["Ward 04 - Karol Bagh"] == "EMERGING"
    assert ward_trends["Ward 08 - Patel Nagar"] == "COOLING"


def test_dbscan_handles_zero_and_collinear_points():
    now = datetime(2026, 12, 18, 12, 0, 0, tzinfo=timezone.utc)
    engine = GeoSpatialEngine()

    empty = engine.analyze([])
    assert empty["metrics"]["totalGeotagged"] == 0
    assert empty["hotspots"] == []

    # 3 collinear / coincident points plus 1 invalid (0, 0) coordinate
    records = [
        {"id": "c1", "ticketId": "T1", "latitude": 28.63, "longitude": 77.21, "createdAt": now.isoformat()},
        {"id": "c2", "ticketId": "T2", "latitude": 28.6305, "longitude": 77.21, "createdAt": now.isoformat()},
        {"id": "c3", "ticketId": "T3", "latitude": 28.6310, "longitude": 77.21, "createdAt": (now - timedelta(days=20)).isoformat()},
        {"id": "bad", "ticketId": "TBAD", "latitude": 0.0, "longitude": 0.0, "createdAt": now.isoformat()},
    ]
    res = engine.analyze(records, eps_meters=350, min_samples=3, lookback_days=30, reference_now_iso=now.isoformat())
    assert res["metrics"]["totalGeotagged"] == 3
    assert res["metrics"]["skippedInvalid"] == 1
    assert res["metrics"]["hotspotCount"] == 1
    assert len(res["hotspots"][0]["hullPolygon"]) == 12  # Ring fallback on collinear points
    assert res["metrics"]["silhouetteScore"] is None  # Only 1 cluster


def test_fastapi_geo_analyze_endpoint():
    benchmark = generate_synthetic_geo_benchmark(seed=42)
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/geo/analyze",
            json={
                "records": benchmark["records"][:25],
                "epsMeters": 450,
                "minSamples": 3,
                "lookbackDays": 30,
                "referenceNowIso": benchmark["referenceNowIso"],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["algorithm"] == "DBSCAN_HAVERSINE"
        assert body["metrics"]["totalGeotagged"] == 25
        assert len(body["temporalBuckets"]) > 0
