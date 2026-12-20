"""Documented SYNTHETIC Time-Series Dataset for Module 6 Predictive Risk Validation.

All records below are procedurally generated synthetic municipal counts (IS_SYNTHETIC=True)
covering 16 weeks (12 train weeks + 4 strictly held-out future validation weeks) across
8 ward-category cohorts. Do NOT present synthetic error metrics as real-world city accuracy.
"""

from __future__ import annotations

import math
import random
from datetime import datetime, timedelta, timezone
from typing import Any

IS_SYNTHETIC = True
DATASET_NAME = "IntelliCivic Synthetic 16-Week Ward Risk Benchmark (v1.0)"
BENCHMARK_ANCHOR = datetime(2026, 12, 20, 0, 0, 0, tzinfo=timezone.utc)

COHORT_SPECS = [
    {"ward": "Ward 05", "category": "Water Supply & Sanitation", "dept": "Stormwater & Drainage", "base": 3.0, "slope": 0.45, "amp": 1.1, "openProb": 0.65, "critProb": 0.65, "reopenProb": 0.25, "lat": 28.6442, "lng": 77.2118, "clusterSpread": 0.0012, "expectedRisk": "CRITICAL"},
    {"ward": "Ward 01", "category": "Roads & Infrastructure", "dept": "Public Works Department", "base": 4.0, "slope": 0.25, "amp": 0.8, "openProb": 0.55, "critProb": 0.50, "reopenProb": 0.18, "lat": 28.6316, "lng": 77.2169, "clusterSpread": 0.0014, "expectedRisk": "HIGH"},
    {"ward": "Ward 04", "category": "Sanitation & Solid Waste", "dept": "Sanitation Department", "base": 3.2, "slope": 0.18, "amp": 1.0, "openProb": 0.45, "critProb": 0.35, "reopenProb": 0.10, "lat": 28.6512, "lng": 77.1905, "clusterSpread": 0.0020, "expectedRisk": "HIGH"},
    {"ward": "Ward 12", "category": "Water Supply & Sanitation", "dept": "Water Supply Board", "base": 2.4, "slope": 0.22, "amp": 0.6, "openProb": 0.40, "critProb": 0.45, "reopenProb": 0.12, "lat": 28.6756, "lng": 77.2249, "clusterSpread": 0.0022, "expectedRisk": "ELEVATED"},
    {"ward": "Ward 08", "category": "Electricity & Streetlights", "dept": "Electrical Department", "base": 3.5, "slope": -0.18, "amp": 0.5, "openProb": 0.20, "critProb": 0.30, "reopenProb": 0.05, "lat": 28.6496, "lng": 77.1674, "clusterSpread": 0.0038, "expectedRisk": "ELEVATED"},
    {"ward": "Ward 09", "category": "Urban Planning & Encroachment", "dept": "Urban Planning", "base": 1.8, "slope": 0.02, "amp": 0.4, "openProb": 0.25, "critProb": 0.15, "reopenProb": 0.00, "lat": 28.6120, "lng": 77.2090, "clusterSpread": 0.0055, "expectedRisk": "LOW"},
    {"ward": "Ward 15", "category": "Health & Public Sanitation", "dept": "Health Department", "base": 2.0, "slope": -0.08, "amp": 0.3, "openProb": 0.15, "critProb": 0.20, "reopenProb": 0.00, "lat": 28.6610, "lng": 77.1810, "clusterSpread": 0.0060, "expectedRisk": "LOW"},
    {"ward": "Ward 11", "category": "Roads & Infrastructure", "dept": "Public Works Department", "base": 1.2, "slope": 0.00, "amp": 0.3, "openProb": 0.10, "critProb": 0.10, "reopenProb": 0.00, "lat": 28.6200, "lng": 77.2450, "clusterSpread": 0.0070, "expectedRisk": "LOW"},
]


def generate_synthetic_risk_benchmark(seed: int = 42, total_weeks: int = 16) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Return (train_records_weeks_0_to_11, future_records_weeks_12_to_15, cohort_ground_truth)."""
    rng = random.Random(seed)
    train_end_dt = BENCHMARK_ANCHOR - timedelta(days=28)
    train_records: list[dict[str, Any]] = []
    future_records: list[dict[str, Any]] = []
    ground_truth: list[dict[str, Any]] = []
    seq = 1

    for spec in COHORT_SPECS:
        weekly_series: list[int] = []
        for w in range(total_weeks):
            seasonal = spec["amp"] * math.sin((2.0 * math.pi * w) / 4.0)
            lam = max(0.3, spec["base"] + spec["slope"] * w + seasonal + rng.gauss(0, 0.35))
            count = max(0, int(round(lam)))
            weekly_series.append(count)

            week_start = BENCHMARK_ANCHOR - timedelta(days=7 * (total_weeks - w))
            for _ in range(count):
                offset_days = rng.uniform(0.0, 6.9)
                created_at = week_start + timedelta(days=offset_days)
                is_open = rng.random() < spec["openProb"]
                is_crit = rng.random() < spec["critProb"]
                reopen = 1 if (not is_open and rng.random() < spec["reopenProb"]) else 0
                rec = {
                    "id": f"syn-r-{seq}",
                    "ward": spec["ward"],
                    "categoryName": spec["category"],
                    "departmentName": spec["dept"],
                    "status": "IN_PROGRESS" if is_open else "RESOLVED",
                    "priority": "HIGH" if is_crit else "MEDIUM",
                    "reopenCount": reopen,
                    "latitude": round(spec["lat"] + rng.uniform(-spec["clusterSpread"], spec["clusterSpread"]), 6),
                    "longitude": round(spec["lng"] + rng.uniform(-spec["clusterSpread"], spec["clusterSpread"]), 6),
                    "createdAt": created_at.isoformat(),
                }
                seq += 1
                if created_at < train_end_dt:
                    train_records.append(rec)
                else:
                    future_records.append(rec)

        ground_truth.append(
            {
                "ward": spec["ward"],
                "category": spec["category"],
                "expectedRisk": spec["expectedRisk"],
                "trainWeekly": weekly_series[: total_weeks - 4],
                "future4WeekTotal": sum(weekly_series[total_weeks - 4 :]),
            }
        )

    return train_records, future_records, ground_truth
