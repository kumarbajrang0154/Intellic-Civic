"""Zero-Paid-API Extractive + Structured Civic Complaint Summarizer."""

from __future__ import annotations

import re

from app.language import LanguageDetectionResult
from app.priority_rules import PrioritySignal


def summarize_complaint(
    title: str,
    description: str,
    category_name: str,
    department_name: str,
    priority: str,
    language_info: LanguageDetectionResult,
    priority_signals: list[PrioritySignal],
) -> str:
    """Produce a concise, factual summary (<= 220 chars) without inventing facts."""
    clean_title = re.sub(r"\s+", " ", (title or "").strip())
    clean_desc = re.sub(r"\s+", " ", (description or "").strip())
    full_raw = f"{clean_title} {clean_desc}".lower()

    # Extract concrete observed civic nouns/locations actually present in text
    cues: list[str] = []
    if re.search(r"\b(pothole|gaddha|gadda|khadda|கூழி|குழி|गड्ढ)\b", full_raw) or "pothole" in full_raw or "गड्ढ" in full_raw:
        cues.append("pothole/road surface defect")
    if re.search(r"\b(paani bhar|pani bhar|waterlog|flood|flooded|baarish|barish|jalbharav)\b", full_raw) or "जलभराव" in full_raw or "மழை" in full_raw:
        cues.append("waterlogging/rainwater accumulation")
    if re.search(r"\b(drain|naala|nala|naali|sewer|clog|culvert)\b", full_raw) or "नाला" in full_raw or "சாக்கடை" in full_raw:
        cues.append("drainage/sewer blockage")
    if re.search(r"\b(garbage|waste|kachra|kooda|kuda|dumpster|trash|gandagi)\b", full_raw) or "कचरा" in full_raw or "குப்பை" in full_raw:
        cues.append("solid waste accumulation")
    if re.search(r"\b(streetlight|batti|vilakku|lamp|light|darkness|andhera)\b", full_raw) or "விளக்கு" in full_raw:
        cues.append("streetlight outage")
    if re.search(r"\b(wire|taar|transformer|spark|electrocution|current|bijli)\b", full_raw) or "மின்கம்பி" in full_raw or "बिजली" in full_raw:
        cues.append("electrical hazard")
    if re.search(r"\b(leak|leakage|pipeline|water supply|no water|tap water|pine ka paani|paani nahi|pipe line)\b", full_raw) or "पेयजल" in full_raw or "குடிநீர்" in full_raw:
        cues.append("water pipeline/supply issue")
    if re.search(r"\b(encroach|kabza|atikraman|illegal|footpath)\b", full_raw) or "अतिक्रमण" in full_raw:
        cues.append("encroachment obstruction")
    if re.search(r"\b(mosquito|dengue|machhar|toilet|hygiene)\b", full_raw) or "मच्छर" in full_raw:
        cues.append("public health/sanitation concern")

    zone_cues: list[str] = []
    for loc_kw, label in (
        ("school", "near school"),
        ("hospital", "near hospital"),
        ("market", "near market"),
        ("flyover", "on flyover"),
        ("highway", "on highway"),
        ("main road", "on main road"),
        ("junction", "at junction"),
        ("chauraha", "at junction"),
    ):
        if loc_kw in full_raw:
            zone_cues.append(label)

    # For purely English inputs where extractive first sentence works cleanly
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", clean_desc) if len(s.strip()) >= 12]
    if language_info.iso_code == "en" and sentences:
        lead = sentences[0]
        if clean_title and clean_title.lower() not in lead.lower() and len(clean_title) <= 65:
            candidate = f"{clean_title}: {lead}"
        else:
            candidate = lead
        if len(candidate) <= 185:
            return f"[{priority}] {candidate}"
        return f"[{priority}] {candidate[:180].rsplit(' ', 1)[0]}..."

    # For multilingual / Hinglish / short inputs, build faithful structured summary from observed cues
    if cues:
        cue_str = " & ".join(dict.fromkeys(cues[:3]))
        zone_str = f" ({', '.join(dict.fromkeys(zone_cues[:2]))})" if zone_cues else ""
        action = f"Needs {priority.lower()}-priority review by {department_name}."
        summary = f"Reported {cue_str}{zone_str}. {action}"
        return summary[:220]

    signal_note = f" ({priority_signals[0].reason})" if priority_signals else ""
    snippet = clean_title or clean_desc[:100]
    return f"[{priority} - {category_name}] {snippet}{signal_note}"[:220]
