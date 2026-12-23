"""Offline Evaluation Benchmark for Module 7 Google OR-Tools Resource Allocation."""

from __future__ import annotations

import json
import resource
import statistics
from datetime import datetime, timezone
from pathlib import Path

from app.allocation_engine import ALLOCATION_ENGINE_VERSION, ResourceAllocationEngine
from data.allocation_dataset import DATASET_NAME, IS_SYNTHETIC, SYNTHETIC_SCENARIOS

ARTIFACT_DIR = Path(__file__).resolve().parent / "artifacts"
REPORT_PATH = ARTIFACT_DIR / "allocation_evaluation_report.json"


def _peak_rss_mb() -> float:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)


def main() -> None:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    engine = ResourceAllocationEngine()

    scenario_results = []
    base_spreads, opt_spreads = [], []
    base_dists, opt_dists = [], []
    base_hrs, opt_hrs = [], []
    base_crit, opt_crit = [], []
    base_grp, opt_grp = [], []
    latencies = []

    for sc in SYNTHETIC_SCENARIOS:
        res = engine.optimize(
            sc["workers"],
            sc["tasks"],
            max_tasks_per_worker=sc["maxTasksPerWorker"],
        )
        bm = res["baselineMetrics"]
        om = res["optimizedMetrics"]
        base_spreads.append(bm["spread"])
        opt_spreads.append(om["spread"])
        base_dists.append(bm["totalDistanceKm"])
        opt_dists.append(om["totalDistanceKm"])
        base_hrs.append(bm["estCompletionHours"])
        opt_hrs.append(om["estCompletionHours"])
        base_crit.append(bm["criticalAssignedPct"])
        opt_crit.append(om["criticalAssignedPct"])
        base_grp.append(bm["nearbyGroupingPct"])
        opt_grp.append(om["nearbyGroupingPct"])
        latencies.append(res["inferenceMs"])

        scenario_results.append(
            {
                "scenario": sc["name"],
                "solverStatus": res["solverStatus"],
                "baselineSpread": bm["spread"],
                "optimizedSpread": om["spread"],
                "baselineDistanceKm": bm["totalDistanceKm"],
                "optimizedDistanceKm": om["totalDistanceKm"],
                "baselineEstHours": bm["estCompletionHours"],
                "optimizedEstHours": om["estCompletionHours"],
                "baselineCriticalPct": bm["criticalAssignedPct"],
                "optimizedCriticalPct": om["criticalAssignedPct"],
                "baselineGroupingPct": bm["nearbyGroupingPct"],
                "optimizedGroupingPct": om["nearbyGroupingPct"],
                "inferenceMs": res["inferenceMs"],
            }
        )

    avg_base_dist = statistics.mean(base_dists)
    avg_opt_dist = statistics.mean(opt_dists)

    report = {
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": ALLOCATION_ENGINE_VERSION,
        "solverBackend": "python-ortools-cpsat",
        "isSyntheticBenchmark": IS_SYNTHETIC,
        "datasetName": DATASET_NAME,
        "scenarioCount": len(SYNTHETIC_SCENARIOS),
        "peakRssMb": _peak_rss_mb(),
        "meanLatencyMs": round(statistics.mean(latencies), 2),
        "p50LatencyMs": round(statistics.median(latencies), 2),
        "aggregateComparison": {
            "fifoBaseline": {
                "avgWorkloadSpread": round(statistics.mean(base_spreads), 2),
                "avgTotalDistanceKm": round(avg_base_dist, 2),
                "avgEstCompletionHours": round(statistics.mean(base_hrs), 2),
                "avgCriticalAssignedPct": round(statistics.mean(base_crit), 1),
                "avgNearbyGroupingPct": round(statistics.mean(base_grp), 1),
            },
            "ortoolsCpSat": {
                "avgWorkloadSpread": round(statistics.mean(opt_spreads), 2),
                "avgTotalDistanceKm": round(avg_opt_dist, 2),
                "avgEstCompletionHours": round(statistics.mean(opt_hrs), 2),
                "avgCriticalAssignedPct": round(statistics.mean(opt_crit), 1),
                "avgNearbyGroupingPct": round(statistics.mean(opt_grp), 1),
                "distanceReductionPct": round(((avg_base_dist - avg_opt_dist) / max(avg_base_dist, 0.01)) * 100.0, 1),
            },
        },
        "scenarios": scenario_results,
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
