"""Offline Evaluation Harness for Module 3 DBSCAN (Haversine) Geospatial Intelligence."""

from __future__ import annotations

import json
import resource
import statistics
import time
from datetime import datetime, timezone
from pathlib import Path

from sklearn.metrics import adjusted_rand_score, normalized_mutual_info_score, precision_recall_fscore_support

from app.geo_engine import GEO_ENGINE_VERSION, GeoSpatialEngine
from data.geo_dataset import IS_SYNTHETIC, DATASET_NAME, generate_synthetic_geo_benchmark

ARTIFACT_DIR = Path(__file__).resolve().parent / "artifacts"
REPORT_PATH = ARTIFACT_DIR / "geo_evaluation_report.json"


def _peak_rss_mb() -> float:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)


def main() -> None:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    benchmark = generate_synthetic_geo_benchmark(seed=42)
    records = benchmark["records"]
    y_true = benchmark["groundTruthLabels"]
    ref_now_iso = benchmark["referenceNowIso"]

    engine = GeoSpatialEngine()
    sweep_configs = [
        {"epsMeters": 120, "minSamples": 3},
        {"epsMeters": 250, "minSamples": 3},
        {"epsMeters": 450, "minSamples": 3},
        {"epsMeters": 450, "minSamples": 4},
        {"epsMeters": 900, "minSamples": 3},
        {"epsMeters": 2600, "minSamples": 3},
    ]

    sweep_results = []
    # Warm up once before timing
    engine.analyze(records, eps_meters=450, min_samples=3, lookback_days=30, reference_now_iso=ref_now_iso)

    for cfg in sweep_configs:
        eps_m = cfg["epsMeters"]
        min_s = cfg["minSamples"]

        latencies = []
        result = None
        for _ in range(5):
            t0 = time.perf_counter()
            result = engine.analyze(
                records,
                eps_meters=eps_m,
                min_samples=min_s,
                lookback_days=30,
                reference_now_iso=ref_now_iso,
            )
            latencies.append((time.perf_counter() - t0) * 1000.0)

        assert result is not None
        assignments = result["pointAssignments"]
        cluster_map = {h["clusterId"]: idx for idx, h in enumerate(result["hotspots"])}
        y_pred = [
            cluster_map[assignments[rec["id"]]] if assignments.get(rec["id"]) in cluster_map else -1
            for rec in records
        ]

        ari = round(float(adjusted_rand_score(y_true, y_pred)), 4)
        nmi = round(float(normalized_mutual_info_score(y_true, y_pred)), 4)

        true_noise = [1 if lbl == -1 else 0 for lbl in y_true]
        pred_noise = [1 if lbl == -1 else 0 for lbl in y_pred]
        p_n, r_n, f1_n, _ = precision_recall_fscore_support(
            true_noise, pred_noise, average="binary", zero_division=0
        )

        # Verify hotspot trend detection accuracy when 5 clusters match wards
        trend_matches = 0
        expected_by_ward = {s["ward"]: s["expectedTrend"] for s in benchmark["hotspotSpecs"]}
        for hs in result["hotspots"]:
            if expected_by_ward.get(hs["ward"]) == hs["trendDirection"]:
                trend_matches += 1

        sweep_results.append(
            {
                "epsMeters": eps_m,
                "minSamples": min_s,
                "clustersFormed": result["metrics"]["hotspotCount"],
                "clusteredCount": result["metrics"]["clusteredCount"],
                "noisePredicted": result["metrics"]["noiseCount"],
                "silhouetteScore": result["metrics"]["silhouetteScore"],
                "daviesBouldinScore": result["metrics"]["daviesBouldinScore"],
                "adjustedRandIndex": ari,
                "normalizedMutualInfo": nmi,
                "noisePrecision": round(float(p_n), 4),
                "noiseRecall": round(float(r_n), 4),
                "noiseF1": round(float(f1_n), 4),
                "wardTrendAccuracy": round(trend_matches / max(1, len(benchmark["hotspotSpecs"])), 4),
                "meanInferenceMs": round(statistics.mean(latencies), 2),
                "p50InferenceMs": round(statistics.median(latencies), 2),
            }
        )

    recommended = next(
        (r for r in sweep_results if r["epsMeters"] == 450 and r["minSamples"] == 3),
        sweep_results[0],
    )

    report = {
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": GEO_ENGINE_VERSION,
        "algorithm": "sklearn.cluster.DBSCAN(metric='haversine', algorithm='ball_tree') + ConvexHull",
        "isSyntheticBenchmark": IS_SYNTHETIC,
        "datasetName": DATASET_NAME,
        "datasetNote": (
            "Synthetic multi-cluster urban spatial benchmark (5 hotspots + 9 background outliers) for "
            "offline clustering validation. Real-world cluster boundaries depend on municipal GPS density."
        ),
        "totalRecords": benchmark["totalRecords"],
        "trueClusters": benchmark["trueClusterCount"],
        "trueNoisePoints": benchmark["trueNoiseCount"],
        "peakRssMb": _peak_rss_mb(),
        "recommendedProductionDefaults": recommended,
        "hyperparameterSweep": sweep_results,
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
