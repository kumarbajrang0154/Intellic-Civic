"""Module 2 Benchmark & Embedding Cache Script: Duplicate Detection Ablation Study.

Evaluates:
1. Text-only matching
2. Text + Category matching
3. Text + Category + Location matching
4. Text + Category + Location + Time matching

Compares:
- Raw Lexical Jaccard (Phase 1 baseline)
- TF-IDF Cosine + Civic Normalization (Lightweight Scikit-learn)
- Sentence-Transformer (all-MiniLM-L6-v2) + Civic Normalization (Dense Neural Embeddings)

Outputs real measured Precision, Recall, F1-score, Confusion Counts, Latency, and Peak RSS
to `ml-service/artifacts/duplicate_evaluation_report.json`.
"""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np

SERVICE_ROOT = Path(__file__).resolve().parent
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from app.duplicate_engine import (
    DUPLICATE_ENGINE_VERSION,
    ScoringMode,
    SemanticDuplicateEngine,
)
from data.duplicate_dataset import (
    DATASET_IS_SYNTHETIC,
    DATASET_SOURCE,
    DATASET_VERSION,
    DUPLICATE_BENCHMARK_PAIRS,
)

ARTIFACTS_DIR = SERVICE_ROOT / "artifacts"
REPORT_PATH = ARTIFACTS_DIR / "duplicate_evaluation_report.json"

MODES: list[ScoringMode] = [
    "text_only",
    "text_category",
    "text_category_geo",
    "text_category_geo_time",
]

MODE_LABELS: dict[ScoringMode, str] = {
    "text_only": "1. Text-Only",
    "text_category": "2. Text + Category",
    "text_category_geo": "3. Text + Category + Location",
    "text_category_geo_time": "4. Text + Category + Location + Time",
}

OPERATING_THRESHOLD = 0.48


def compute_binary_metrics(y_true: list[int], y_pred: list[int]) -> dict[str, Any]:
    tp = sum(1 for yt, yp in zip(y_true, y_pred) if yt == 1 and yp == 1)
    fp = sum(1 for yt, yp in zip(y_true, y_pred) if yt == 0 and yp == 1)
    fn = sum(1 for yt, yp in zip(y_true, y_pred) if yt == 1 and yp == 0)
    tn = sum(1 for yt, yp in zip(y_true, y_pred) if yt == 0 and yp == 0)

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall) / (precision + recall) if (precision + recall) > 0 else 0.0
    accuracy = (tp + tn) / len(y_true) if y_true else 0.0

    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "accuracy": round(accuracy, 4),
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
    }


def evaluate_configuration(
    engine: SemanticDuplicateEngine,
    *,
    backend_override: str,
    mode: ScoringMode,
    threshold: float = OPERATING_THRESHOLD,
) -> dict[str, Any]:
    y_true: list[int] = []
    y_pred: list[int] = []
    scores: list[float] = []
    latencies_ms: list[float] = []
    error_breakdown: dict[str, int] = {}

    for sample in DUPLICATE_BENCHMARK_PAIRS:
        q = {
            "id": f"{sample.pair_id}-a",
            "title": sample.title_a,
            "description": sample.description_a,
            "category": sample.category_a,
            "latitude": sample.lat_a,
            "longitude": sample.lng_a,
            "createdAt": sample.created_at_a,
        }
        cand = {
            "id": f"{sample.pair_id}-b",
            "title": sample.title_b,
            "description": sample.description_b,
            "category": sample.category_b,
            "latitude": sample.lat_b,
            "longitude": sample.lng_b,
            "createdAt": sample.created_at_b,
        }

        t0 = time.perf_counter_ns()
        res = engine.score_query_against_candidates(
            q,
            [cand],
            mode=mode,
            threshold=0.0,
            limit=5,
            backend_override=backend_override,  # type: ignore[arg-type]
        )
        latencies_ms.append((time.perf_counter_ns() - t0) / 1_000_000.0)

        matched = res["matches"][0] if res["matches"] else None
        score = float(matched["similarityScore"]) if matched else 0.0
        pred = 1 if score >= threshold else 0

        y_true.append(sample.is_duplicate)
        y_pred.append(pred)
        scores.append(score)

        if pred != sample.is_duplicate:
            error_breakdown[sample.pair_type] = error_breakdown.get(sample.pair_type, 0) + 1

    metrics = compute_binary_metrics(y_true, y_pred)
    metrics["mode"] = mode
    metrics["modeLabel"] = MODE_LABELS[mode]
    metrics["backend"] = backend_override
    metrics["threshold"] = threshold
    metrics["p50LatencyMs"] = round(float(np.percentile(latencies_ms, 50)), 3)
    metrics["p95LatencyMs"] = round(float(np.percentile(latencies_ms, 95)), 3)
    metrics["errorTypes"] = error_breakdown
    return metrics


def main() -> None:
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    engine = SemanticDuplicateEngine()

    st_loaded = engine.ensure_embedder(allow_remote_download=True)
    print(f"[Module 2 Benchmark] Sentence-Transformer Loaded: {st_loaded} ({engine.backend_label})")
    print(f"[Module 2 Benchmark] Initial Process RSS: {engine.get_rss_mb():.2f} MB")

    # Pre-warm embeddings cleanly before latency measurement so P50/P95 reflect warm inference
    if st_loaded:
        engine.encode_texts(["warm up municipal pothole road drainage garbage"])

    backends_to_test: list[tuple[str, str]] = [
        ("jaccard", "Phase 1 Raw Token Jaccard Baseline"),
        ("tfidf", "Normalized Civic TF-IDF Cosine"),
    ]
    if st_loaded:
        backends_to_test.append(("auto", "Sentence-Transformer (all-MiniLM-L6-v2) + Civic Norm"))

    results: list[dict[str, Any]] = []
    for backend_key, backend_name in backends_to_test:
        print(f"\n=== Backend: {backend_name} ===")
        for mode in MODES:
            res = evaluate_configuration(engine, backend_override=backend_key, mode=mode)
            res["backendDisplayName"] = backend_name
            results.append(res)
            print(
                f"  {res['modeLabel']:34s} | P={res['precision']:.4f} R={res['recall']:.4f} "
                f"F1={res['f1']:.4f} | FP={res['fp']} FN={res['fn']} | "
                f"P50={res['p50LatencyMs']:.2f}ms"
            )

    pos_count = sum(1 for s in DUPLICATE_BENCHMARK_PAIRS if s.is_duplicate == 1)
    neg_count = sum(1 for s in DUPLICATE_BENCHMARK_PAIRS if s.is_duplicate == 0)

    report = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "module": "Module 2 — Intelligent Semantic Duplicate Detection",
        "modelVersion": DUPLICATE_ENGINE_VERSION,
        "dataset": {
            "source": DATASET_SOURCE,
            "version": DATASET_VERSION,
            "isSynthetic": DATASET_IS_SYNTHETIC,
            "totalPairs": len(DUPLICATE_BENCHMARK_PAIRS),
            "positivePairs": pos_count,
            "negativePairs": neg_count,
            "operatingThreshold": OPERATING_THRESHOLD,
        },
        "runtime": {
            "sentenceTransformerLoaded": st_loaded,
            "embeddingBackend": engine.backend_label,
            "peakRssMb": engine.get_rss_mb(),
        },
        "ablationResults": results,
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\nSaved Module 2 duplicate evaluation report -> {REPORT_PATH}")
    print(f"Peak Process RSS: {engine.get_rss_mb():.2f} MB")


if __name__ == "__main__":
    main()
