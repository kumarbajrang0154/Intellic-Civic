"""Explainable AI (Linear SHAP / Feature Attribution) for Civic Triage."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from app.priority_rules import PrioritySignal


@dataclass
class TokenContribution:
    token: str
    weight: float
    direction: str  # "supports" | "opposes"


def extract_linear_contributions(
    text_vector: Any,
    feature_names: np.ndarray,
    class_coef: np.ndarray,
    feature_means: np.ndarray | None = None,
    raw_text: str = "",
    top_k: int = 8,
) -> list[TokenContribution]:
    """
    Compute exact per-token Linear SHAP attributions on non-zero tokens:
      phi_j = coef_j * (x_j - mean_j)
    Only returns word/phrase tokens (filtering pure character sub-ngrams where cleaner word hits exist).
    """
    row = text_vector.toarray().ravel() if hasattr(text_vector, "toarray") else np.asarray(text_vector).ravel()
    nonzero_idx = np.flatnonzero(row)
    if nonzero_idx.size == 0:
        return []

    raw_lower = raw_text.lower()
    mean_vec = feature_means if feature_means is not None else np.zeros_like(row)
    contributions: list[TokenContribution] = []

    for idx in nonzero_idx:
        token = str(feature_names[idx])
        if token.startswith("char__"):
            continue
        if token.startswith("word__"):
            token = token[6:]
        # Skip raw subword fragments ending/starting with space unless no whole tokens exist
        if token.startswith("char:") or (len(token) <= 2 and token not in raw_lower):
            continue
        phi = float(class_coef[idx] * (row[idx] - mean_vec[idx]))
        if abs(phi) < 1e-4:
            continue
        contributions.append(
            TokenContribution(
                token=token,
                weight=round(phi, 4),
                direction="supports" if phi >= 0 else "opposes",
            )
        )

    # Prefer positive supporting signals first, ordered by magnitude
    positive = sorted((c for c in contributions if c.weight > 0), key=lambda c: c.weight, reverse=True)
    negative = sorted((c for c in contributions if c.weight < 0), key=lambda c: abs(c.weight), reverse=True)

    selected = positive[: max(1, top_k - 2)] + negative[:2]
    return selected[:top_k]


def build_human_explanation(
    predicted_category: str,
    predicted_department: str,
    category_confidence: float,
    runner_up_category: str | None,
    runner_up_confidence: float | None,
    top_features: list[TokenContribution],
    priority: str,
    priority_reasons: list[str],
    priority_signals: list[PrioritySignal],
) -> dict[str, Any]:
    """Assemble structured Explainable AI payload persisted in AiPrediction.explanationJson."""
    positive_tokens = [f'"{c.token}" (+{c.weight:.2f})' for c in top_features if c.weight > 0][:4]
    feature_summary = (
        f"Key civic terms influencing {predicted_category}: {', '.join(positive_tokens)}."
        if positive_tokens
        else f"Classified as {predicted_category} ({round(category_confidence * 100)}% model confidence)."
    )

    narrative_parts = [feature_summary]
    if priority_signals:
        narrative_parts.append(f"Priority set to {priority}: {'; '.join(priority_reasons[:2])}.")
    else:
        narrative_parts.append(f"Priority evaluated as {priority}.")

    if runner_up_category and runner_up_confidence is not None and runner_up_confidence >= 0.18:
        narrative_parts.append(
            f"Secondary signal: {runner_up_category} ({round(runner_up_confidence * 100)}%)."
        )

    return {
        "reasoning": " ".join(narrative_parts),
        "categoryFactors": [
            {"token": c.token, "impact": c.weight, "direction": c.direction}
            for c in top_features
        ],
        "priorityReasons": priority_reasons,
        "prioritySignals": [
            {
                "code": s.code,
                "severity": s.severity,
                "reason": s.reason,
                "matchedTerms": s.matched_terms,
            }
            for s in priority_signals
        ],
        "runnerUp": (
            {
                "category": runner_up_category,
                "confidence": round(runner_up_confidence, 4),
            }
            if runner_up_category and runner_up_confidence is not None
            else None
        ),
    }
