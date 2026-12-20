"""Deterministic Rule-Based Priority & Civic Hazard Signal Engine."""

from __future__ import annotations

import re
from dataclasses import dataclass

PRIORITY_RANK = {"LOW": 0, "MEDIUM": 1, "HIGH": 2, "CRITICAL": 3}


@dataclass(frozen=True)
class PrioritySignal:
    code: str
    severity: str
    weight: float
    reason: str
    matched_terms: list[str]


CRITICAL_PATTERNS: list[tuple[str, str, list[str]]] = [
    (
        "LIFE_SAFETY_ELECTRICAL",
        "Exposed live electrical wires, sparking transformer, or electrocution hazard",
        [
            "live wire",
            "live electric wire",
            "live power",
            "electric wire",
            "exposed wire",
            "naked wire",
            "snapped wire",
            "high tension",
            "electrocution",
            "electric shock",
            "sparking",
            "transformer spark",
            "transformer fire",
            "taar toot",
            "bijli ka taar",
            "nanga taar",
            "current lag",
            "current aa raha",
            "chingari",
            "मछली",
            "மின்கம்பி",
            "जीवित तार",
        ],
    ),
    (
        "STRUCTURAL_OR_GAS_EMERGENCY",
        "Structural collapse, open manhole fall risk, fire, or gas leak emergency",
        [
            "bridge collapse",
            "wall collapse",
            "road caved",
            "sinkhole",
            "open manhole",
            "missing manhole",
            "manhole cover missing",
            "gas leak",
            "fire hazard",
            "accident happened",
            "people fell",
            "ambulance blocked",
            "गैस लीक",
            "खुला मैनहोल",
        ],
    ),
    (
        "CONTAMINATED_WATER_HEALTH",
        "Drinking water contamination or epidemic sewage hazard",
        [
            "contaminated drinking",
            "sewage in drinking",
            "dirty drinking water",
            "waterborne",
            "cholera",
            "ganda paani pine",
        ],
    ),
]

HIGH_PATTERNS: list[tuple[str, str, list[str]]] = [
    (
        "VULNERABLE_PUBLIC_ZONE",
        "Located near school, hospital, clinic, or major transit corridor",
        [
            "school",
            "college",
            "hospital",
            "clinic",
            "ambulance",
            "highway",
            "arterial",
            "flyover",
            "main road",
            "bus stand",
            "railway",
            "junction",
            "chauraha",
        ],
    ),
    (
        "SEVERE_FLOODING_OR_BLOCKAGE",
        "Waterlogging, monsoon drainage blockage, or overflowing sewer",
        [
            "waterlogging",
            "water logging",
            "flooded",
            "flooding",
            "paani bhar",
            "pani bhar",
            "jalbharav",
            "जलभराव",
            "baarish",
            "barish",
            "blocked drain",
            "drainage blockage",
            "sewer overflow",
            "clogged",
            "burst pipe",
            "pipe burst",
            "overflowing",
            "சாக்கடை",
            "மழை",
        ],
    ),
    (
        "MAJOR_INFRASTRUCTURE_DEFECT",
        "Large road crater, deep pothole, dark corridor, or multi-day service failure",
        [
            "deep pothole",
            "huge pothole",
            "big pothole",
            "bahut bada",
            "major pothole",
            "blackout",
            "no water supply",
            "3 days",
            "4 days",
            "5 days",
            "one week",
            "several days",
            "kai din",
            "hafte",
            "dangerous",
            "severe",
            "urgent",
        ],
    ),
]

LOW_PATTERNS: list[tuple[str, str, list[str]]] = [
    (
        "MINOR_MAINTENANCE",
        "Routine maintenance, cosmetic repainting, or non-urgent minor defect",
        [
            "repaint",
            "faded paint",
            "bench",
            "trim branch",
            "minor crack",
            "small crack",
            "cosmetic",
            "signboard faded",
            "beautification",
        ],
    )
]


def extract_priority_signals(raw_text: str, normalized_text: str) -> list[PrioritySignal]:
    """Identify deterministic civic urgency and hazard rules in complaint text."""
    combined = f"{raw_text.lower()} {normalized_text.lower()}"
    signals: list[PrioritySignal] = []

    for code, reason, terms in CRITICAL_PATTERNS:
        hits = [t for t in terms if _contains_term(combined, t)]
        if hits:
            signals.append(PrioritySignal(code=code, severity="CRITICAL", weight=0.45, reason=reason, matched_terms=hits[:5]))

    for code, reason, terms in HIGH_PATTERNS:
        hits = [t for t in terms if _contains_term(combined, t)]
        if hits:
            signals.append(PrioritySignal(code=code, severity="HIGH", weight=0.25, reason=reason, matched_terms=hits[:5]))

    for code, reason, terms in LOW_PATTERNS:
        hits = [t for t in terms if _contains_term(combined, t)]
        if hits:
            signals.append(PrioritySignal(code=code, severity="LOW", weight=0.15, reason=reason, matched_terms=hits[:5]))

    return signals


def _contains_term(haystack: str, term: str) -> bool:
    if re.search(r"[^\x00-\x7F]", term) or " " in term:
        return term in haystack
    return bool(re.search(rf"\b{re.escape(term)}\b", haystack))


def fuse_priority_prediction(
    ml_priority: str,
    ml_proba: dict[str, float],
    signals: list[PrioritySignal],
) -> tuple[str, float, list[str]]:
    """Combine calibrated ML priority probabilities with safety-first deterministic rules."""
    final_priority = ml_priority if ml_priority in PRIORITY_RANK else "MEDIUM"
    conf = float(ml_proba.get(final_priority, 0.5))
    reasons: list[str] = []

    has_critical = [s for s in signals if s.severity == "CRITICAL"]
    has_high = [s for s in signals if s.severity == "HIGH"]
    has_low = [s for s in signals if s.severity == "LOW"]

    if has_critical:
        final_priority = "CRITICAL"
        conf = max(conf, 0.88)
        reasons.extend(s.reason for s in has_critical)
    elif len(has_high) >= 2:
        if PRIORITY_RANK[final_priority] < PRIORITY_RANK["HIGH"]:
            final_priority = "HIGH"
        conf = max(conf, 0.82)
        reasons.extend(s.reason for s in has_high)
    elif len(has_high) == 1:
        if PRIORITY_RANK[final_priority] < PRIORITY_RANK["HIGH"]:
            final_priority = "HIGH"
            conf = max(conf, 0.74)
        reasons.append(has_high[0].reason)
    elif has_low and final_priority in {"LOW", "MEDIUM"} and not has_high and not has_critical:
        final_priority = "LOW"
        conf = max(conf, 0.72)
        reasons.extend(s.reason for s in has_low)

    if not reasons:
        reasons.append(f"ML urgency classifier predicted {final_priority} priority based on severity phrasing.")

    return final_priority, round(min(max(conf, 0.05), 0.99), 4), reasons
