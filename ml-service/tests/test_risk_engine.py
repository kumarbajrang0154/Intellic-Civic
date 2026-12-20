from __future__ import annotations

from datetime import timedelta

from fastapi.testclient import TestClient

from app.main import app
from app.risk_engine import RISK_DISCLAIMER, PredictiveRiskEngine, forecast_weekly_series
from data.risk_dataset import BENCHMARK_ANCHOR, generate_synthetic_risk_benchmark


def test_empty_records_returns_honest_zero_analysis():
    engine = PredictiveRiskEngine()
    res = engine.analyze([], lookback_days=90, horizon_days=30)
    assert res["ok"] is True
    assert res["totalAnalyzed"] == 0
    assert res["wardRisks"] == []
    assert res["disclaimer"] == RISK_DISCLAIMER


def test_risk_score_factors_sum_exactly_and_ranks_surging_above_low():
    train_records, _, _ = generate_synthetic_risk_benchmark(seed=42, total_weeks=16)
    anchor = (BENCHMARK_ANCHOR - timedelta(days=28)).isoformat()
    engine = PredictiveRiskEngine()
    res = engine.analyze(
        train_records,
        hotspots=[
            {
                "label": "HS-01 · Ward 05 Drainage",
                "centroidLatitude": 28.6442,
                "centroidLongitude": 77.2118,
                "radiusMeters": 450,
            }
        ],
        lookback_days=84,
        horizon_days=28,
        reference_now_iso=anchor,
    )

    assert res["ok"] is True
    assert len(res["wardRisks"]) == 8
    top = res["wardRisks"][0]
    bottom = res["wardRisks"][-1]
    assert top["ward"] == "Ward 05"
    assert top["riskLevel"] in {"CRITICAL", "HIGH"}
    assert top["inActiveHotspot"] is True
    assert top["recurringProximityPairs"] > 0
    assert top["riskScore"] > bottom["riskScore"] + 30

    for item in res["wardRisks"]:
        factor_sum = round(sum(f["score"] for f in item["factorBreakdown"]), 1)
        assert abs(factor_sum - item["riskScore"]) <= 0.15
        assert item["forecastLower"] <= item["forecastNextHorizon"] <= item["forecastUpper"]


def test_ridge_forecast_uses_lag_regression_on_sufficient_history():
    series = [2, 3, 2, 4, 3, 5, 4, 6, 5, 7, 6, 8]
    fc = forecast_weekly_series(series, horizon_days=28)
    assert fc["modelUsed"] == "ridge-lag-trend"
    assert fc["forecastNextHorizon"] >= 20
    assert fc["forecastLower"] <= fc["forecastNextHorizon"] <= fc["forecastUpper"]

    sparse = forecast_weekly_series([1, 0], horizon_days=28)
    assert sparse["modelUsed"] == "sparse-baseline"


def test_fastapi_risk_endpoint():
    train_records, _, _ = generate_synthetic_risk_benchmark(seed=42, total_weeks=16)
    anchor = (BENCHMARK_ANCHOR - timedelta(days=28)).isoformat()
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/risk/analyze",
            json={
                "records": train_records[:120],
                "lookbackDays": 84,
                "horizonDays": 30,
                "referenceNowIso": anchor,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["provider"] == "python-risk-ml"
        assert body["disclaimer"] == RISK_DISCLAIMER
        assert len(body["wardRisks"]) >= 1
