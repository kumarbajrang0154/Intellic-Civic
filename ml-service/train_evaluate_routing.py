"""Offline Route Optimization Benchmark for Module 8 Google OR-Tools Routing."""

from __future__ import annotations

import json
import resource
import statistics
from datetime import datetime, timezone
from pathlib import Path

from app.routing_engine import ROUTING_ENGINE_VERSION, RouteOptimizationEngine
from data.routing_dataset import DATASET_NAME, IS_SYNTHETIC, SYNTHETIC_ROUTES

ARTIFACT_DIR = Path(__file__).resolve().parent / "artifacts"
REPORT_PATH = ARTIFACT_DIR / "routing_evaluation_report.json"


def _peak_rss_mb() -> float:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)


def main() -> None:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    engine = RouteOptimizationEngine()

    case_results = []
    fifo_dists, nn_dists, opt_dists = [], [], []
    fifo_mins, opt_mins, latencies = [], [], []

    for sc in SYNTHETIC_ROUTES:
        res = engine.optimize(
            sc["stops"],
            start_lat=sc["startLat"],
            start_lng=sc["startLng"],
            mode=sc["mode"],
            return_to_origin=sc["returnToOrigin"],
            time_limit_seconds=0.35,
        )
        fifo_dists.append(res["baselineDistanceKm"])
        nn_dists.append(res["nearestNeighborDistanceKm"])
        opt_dists.append(res["totalDistanceKm"])
        fifo_mins.append(res["baselineMinutes"])
        opt_mins.append(res["estimatedTotalMinutes"])
        latencies.append(res["inferenceMs"])

        case_results.append(
            {
                "scenario": sc["name"],
                "mode": sc["mode"],
                "stops": len(sc["stops"]),
                "returnToOrigin": sc["returnToOrigin"],
                "fifoDistanceKm": res["baselineDistanceKm"],
                "nearestNeighborDistanceKm": res["nearestNeighborDistanceKm"],
                "ortoolsDistanceKm": res["totalDistanceKm"],
                "distanceSavedVsFifoPct": res["distanceReductionPct"],
                "fifoEstMinutes": res["baselineMinutes"],
                "ortoolsEstMinutes": res["estimatedTotalMinutes"],
                "inferenceMs": res["inferenceMs"],
            }
        )

    avg_fifo = statistics.mean(fifo_dists)
    avg_nn = statistics.mean(nn_dists)
    avg_opt = statistics.mean(opt_dists)

    report = {
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": ROUTING_ENGINE_VERSION,
        "solverBackend": "python-ortools-routing",
        "isSyntheticBenchmark": IS_SYNTHETIC,
        "datasetName": DATASET_NAME,
        "scenarioCount": len(SYNTHETIC_ROUTES),
        "peakRssMb": _peak_rss_mb(),
        "meanLatencyMs": round(statistics.mean(latencies), 2),
        "p50LatencyMs": round(statistics.median(latencies), 2),
        "aggregateComparison": {
            "fifoInputOrder": {
                "avgDistanceKm": round(avg_fifo, 2),
                "avgEstMinutes": round(statistics.mean(fifo_mins), 1),
            },
            "nearestNeighborHeuristic": {
                "avgDistanceKm": round(avg_nn, 2),
            },
            "ortoolsGuidedLocalSearch": {
                "avgDistanceKm": round(avg_opt, 2),
                "avgEstMinutes": round(statistics.mean(opt_mins), 1),
                "avgReductionVsFifoPct": round(((avg_fifo - avg_opt) / max(avg_fifo, 0.01)) * 100.0, 1),
                "avgReductionVsNearestNeighborPct": round(((avg_nn - avg_opt) / max(avg_nn, 0.01)) * 100.0, 1),
            },
        },
        "scenarios": case_results,
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
