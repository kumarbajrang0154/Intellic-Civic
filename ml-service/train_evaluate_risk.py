"""Offline Rolling-Origin Temporal Validation Harness for Module 6 Predictive Risk Engine."""

from __future__ import annotations

import json
import math
import resource
import statistics
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sklearn.metrics import accuracy_score, f1_score

from app.risk_engine import RISK_ENGINE_VERSION, PredictiveRiskEngine, forecast_weekly_series
from data.risk_dataset import (
    BENCHMARK_ANCHOR,
    DATASET_NAME,
    IS_SYNTHETIC,
    generate_synthetic_risk_benchmark,
)

ARTIFACT_DIR = Path(__file__).resolve().parent / "artifacts"
REPORT_PATH = ARTIFACT_DIR / "risk_evaluation_report.json"


def _peak_rss_mb() -> float:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)


def _mae(y_true: list[float], y_pred: list[float]) -> float:
    return round(sum(abs(a - b) for a, b in zip(y_true, y_pred)) / max(1, len(y_true)), 3)


def _rmse(y_true: list[float], y_pred: list[float]) -> float:
    return round(math.sqrt(sum((a - b) ** 2 for a, b in zip(y_true, y_pred)) / max(1, len(y_true))), 3)


def _smape(y_true: list[float], y_pred: list[float]) -> float:
    vals = []
    for a, b in zip(y_true, y_pred):
        denom = abs(a) + abs(b)
        vals.append(0.0 if denom == 0 else (200.0 * abs(a - b)) / denom)
    return round(sum(vals) / max(1, len(vals)), 2)


def main() -> None:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    train_records, _future_records, ground_truth = generate_synthetic_risk_benchmark(seed=42, total_weeks=16)
    train_anchor = BENCHMARK_ANCHOR - timedelta(days=28)

    engine = PredictiveRiskEngine()

    # Warm-up + latency measurement
    latencies_ms = []
    res = {}
    for _ in range(5):
        t0 = time.perf_counter()
        res = engine.analyze(
            train_records,
            lookback_days=84,
            horizon_days=28,
            reference_now_iso=train_anchor.isoformat(),
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    pred_by_key = {(w["ward"], w["category"]): w for w in res["wardRisks"]}

    y_true_4w: list[float] = []
    y_naive_4w: list[float] = []
    y_roll4_4w: list[float] = []
    y_ridge_4w: list[float] = []
    inside_interval = 0

    for gt in ground_truth:
        actual = float(gt["future4WeekTotal"])
        train_w = gt["trainWeekly"]
        y_true_4w.append(actual)
        # Baseline 1: Naive prior-4-week persistence
        y_naive_4w.append(float(sum(train_w[-4:])))
        # Baseline 2: Overall rolling mean scaled to 4 weeks
        y_roll4_4w.append(round((sum(train_w) / max(1, len(train_w))) * 4.0, 2))
        # Module 6: Ridge lag + trend forecast
        fc = forecast_weekly_series(train_w, horizon_days=28)
        y_ridge_4w.append(float(fc["forecastNextHorizon"]))
        if fc["forecastLower"] <= actual <= fc["forecastUpper"]:
            inside_interval += 1

    # Risk tier ordering check (high-risk cohorts ranked above low-risk cohorts)
    ordered_risks = [w["riskScore"] for w in res["wardRisks"]]
    crit_high_gt = [
        pred_by_key[(g["ward"], g["category"])]["riskScore"]
        for g in ground_truth
        if g["expectedRisk"] in {"CRITICAL", "HIGH"}
    ]
    low_gt = [
        pred_by_key[(g["ward"], g["category"])]["riskScore"]
        for g in ground_truth
        if g["expectedRisk"] == "LOW"
    ]
    ranking_separation_gap = round(statistics.mean(crit_high_gt) - statistics.mean(low_gt), 2)

    y_tier_true = [g["expectedRisk"] for g in ground_truth]
    y_tier_pred = [pred_by_key[(g["ward"], g["category"])]["riskLevel"] for g in ground_truth]

    report = {
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": RISK_ENGINE_VERSION,
        "provider": "python-risk-ml",
        "isSyntheticBenchmark": IS_SYNTHETIC,
        "datasetName": DATASET_NAME,
        "datasetNote": (
            "16-week synthetic panel (12 train weeks -> 4 strictly held-out future weeks) across 8 ward-category cohorts. "
            "Synthetic metrics validate algorithmic correctness and error behavior — NOT real-world municipal failure accuracy."
        ),
        "trainRecordCount": len(train_records),
        "cohortCount": len(ground_truth),
        "peakRssMb": _peak_rss_mb(),
        "meanLatencyMs": round(statistics.mean(latencies_ms), 2),
        "p50LatencyMs": round(statistics.median(latencies_ms), 2),
        "forecastValidation4WeekHoldout": {
            "naivePersistence": {
                "mae": _mae(y_true_4w, y_naive_4w),
                "rmse": _rmse(y_true_4w, y_naive_4w),
                "smapePct": _smape(y_true_4w, y_naive_4w),
            },
            "rollingMean": {
                "mae": _mae(y_true_4w, y_roll4_4w),
                "rmse": _rmse(y_true_4w, y_roll4_4w),
                "smapePct": _smape(y_true_4w, y_roll4_4w),
            },
            "ridgeLagTrend": {
                "mae": _mae(y_true_4w, y_ridge_4w),
                "rmse": _rmse(y_true_4w, y_ridge_4w),
                "smapePct": _smape(y_true_4w, y_ridge_4w),
                "intervalCoveragePct": round((inside_interval / max(1, len(ground_truth))) * 100.0, 1),
            },
        },
        "riskScoringDiagnostics": {
            "tierAccuracy": round(float(accuracy_score(y_tier_true, y_tier_pred)), 4),
            "tierMacroF1": round(float(f1_score(y_tier_true, y_tier_pred, average="macro", zero_division=0)), 4),
            "highVsLowScoreGap": ranking_separation_gap,
            "scoreRange": [min(ordered_risks), max(ordered_risks)],
        },
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
