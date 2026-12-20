"""Offline Retrieval & Grounding Evaluation Harness for Module 5 Investigation Assistant."""

from __future__ import annotations

import json
import resource
import statistics
import time
from datetime import datetime, timezone
from pathlib import Path

from app.duplicate_engine import LOCAL_MODEL_DIR, SemanticDuplicateEngine, compute_jaccard_similarity
from app.investigation_engine import INVESTIGATION_ENGINE_VERSION, InvestigationEngine
from data.investigation_dataset import (
    DATASET_NAME,
    IS_SYNTHETIC,
    SYNTHETIC_HISTORICAL_CASES,
    SYNTHETIC_QUERIES,
)

ARTIFACT_DIR = Path(__file__).resolve().parent / "artifacts"
REPORT_PATH = ARTIFACT_DIR / "investigation_evaluation_report.json"


def _peak_rss_mb() -> float:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)


def main() -> None:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    dup_engine = SemanticDuplicateEngine()
    if (LOCAL_MODEL_DIR / "modules.json").exists():
        dup_engine.ensure_embedder(allow_remote_download=False)
    inv_engine = InvestigationEngine(dup_engine)

    # Warm up encoder
    inv_engine.assist(SYNTHETIC_QUERIES[0]["query"], SYNTHETIC_HISTORICAL_CASES, max_cases=3)

    # Baseline: Raw keyword Jaccard top-3 retrieval
    baseline_recalls = []
    baseline_precisions = []
    baseline_mrrs = []

    # Module 5: Semantic MiniLM + Category + Geo + Resolution Quality
    rag_recalls = []
    rag_precisions = []
    rag_mrrs = []
    playbook_hits = 0
    grounding_ok = 0
    latencies_ms = []
    observed_backends: set[str] = set()

    for item in SYNTHETIC_QUERIES:
        q = item["query"]
        relevant = set(item["relevantTicketIds"])

        # Raw Jaccard baseline
        q_text = f"{q['title']} {q['description']}"
        jac_ranked = sorted(
            SYNTHETIC_HISTORICAL_CASES,
            key=lambda c: compute_jaccard_similarity(q_text, f"{c['title']} {c['description']}"),
            reverse=True,
        )[:3]
        jac_ids = [c["ticketId"] for c in jac_ranked]
        jac_hits = len([tid for tid in jac_ids if tid in relevant])
        baseline_recalls.append(jac_hits / max(1, len(relevant)))
        baseline_precisions.append(jac_hits / 3.0)
        b_rr = next((1.0 / (i + 1) for i, tid in enumerate(jac_ids) if tid in relevant), 0.0)
        baseline_mrrs.append(b_rr)

        # Module 5 Semantic Retrieval
        t0 = time.perf_counter()
        res = inv_engine.assist(q, SYNTHETIC_HISTORICAL_CASES, max_cases=3)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
        observed_backends.add(str(res.get("retrievalBackend") or "unknown"))

        ret_ids = [c["ticketId"] for c in res["retrievedCases"][:3]]
        r_hits = len([tid for tid in ret_ids if tid in relevant])
        rag_recalls.append(r_hits / max(1, len(relevant)))
        rag_precisions.append(r_hits / 3.0)
        r_rr = next((1.0 / (i + 1) for i, tid in enumerate(ret_ids) if tid in relevant), 0.0)
        rag_mrrs.append(r_rr)

        if res["playbookKey"] == item["expectedPlaybook"]:
            playbook_hits += 1
        if res["groundingCheck"]["allCitedTicketsValid"]:
            grounding_ok += 1

    actual_backend = (
        next(iter(observed_backends))
        if len(observed_backends) == 1
        else ",".join(sorted(observed_backends))
    )

    report = {
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": INVESTIGATION_ENGINE_VERSION,
        "retrievalBackend": actual_backend,
        "isSyntheticBenchmark": IS_SYNTHETIC,
        "datasetName": DATASET_NAME,
        "datasetNote": (
            "Synthetic 18-case corpus & 6 bilingual/paraphrased investigation queries for offline retrieval evaluation. "
            "Qualitative Human Reviewer Assessment (helpfulnessRating 1..5) is collected in production via officer feedback."
        ),
        "corpusSize": len(SYNTHETIC_HISTORICAL_CASES),
        "queryCount": len(SYNTHETIC_QUERIES),
        "peakRssMb": _peak_rss_mb(),
        "baselineRawJaccard": {
            "precisionAt3": round(statistics.mean(baseline_precisions), 4),
            "recallAt3": round(statistics.mean(baseline_recalls), 4),
            "mrr": round(statistics.mean(baseline_mrrs), 4),
        },
        "module5SemanticRag": {
            "precisionAt3": round(statistics.mean(rag_precisions), 4),
            "recallAt3": round(statistics.mean(rag_recalls), 4),
            "mrr": round(statistics.mean(rag_mrrs), 4),
            "playbookAccuracy": round(playbook_hits / max(1, len(SYNTHETIC_QUERIES)), 4),
            "groundingRate": round(grounding_ok / max(1, len(SYNTHETIC_QUERIES)), 4),
            "meanLatencyMs": round(statistics.mean(latencies_ms), 2),
            "p50LatencyMs": round(statistics.median(latencies_ms), 2),
        },
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
