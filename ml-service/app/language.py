"""Multilingual & Code-Mixed Civic Language Detection + Normalization."""

from __future__ import annotations

import re
from dataclasses import dataclass

# Common Romanized Hindi (Hinglish) civic & function words (lowercased)
HINGLISH_MARKERS = {
    "ke",
    "ki",
    "ka",
    "ko",
    "se",
    "hai",
    "hain",
    "tha",
    "the",
    "thi",
    "par",
    "pe",
    "mein",
    "aur",
    "nahi",
    "nahin",
    "bahut",
    "bada",
    "badi",
    "paas",
    "aas",
    "pas",
    "raha",
    "rahi",
    "rahe",
    "ho",
    "gaya",
    "gayi",
    "hota",
    "jata",
    "jati",
    "wala",
    "wali",
    "paani",
    "pani",
    "baarish",
    "barish",
    "sadak",
    "sarak",
    "gaddha",
    "gadda",
    "khadda",
    "kachra",
    "kooda",
    "kuda",
    "gandagi",
    "naala",
    "nala",
    "naali",
    "nali",
    "bijli",
    "khamba",
    "taar",
    "batti",
    "jal",
    "toot",
    "tuta",
    "band",
    "khula",
    "badbu",
    "safai",
    "mohalla",
    "gali",
    "chauraha",
    "dengue",
    "machhar",
    "kabza",
}

# Common Romanized Tamil (Tanglish) markers
TANGLISH_MARKERS = {
    "irukku",
    "illa",
    "illai",
    "romba",
    "theru",
    "salai",
    "thanni",
    "mazhai",
    "kuppai",
    "vilakku",
    "min",
    "saakkadai",
    "kuzhi",
    "aana",
    "innaiku",
    "naal",
    "inga",
    "anga",
    "pakkathula",
    "kittathatta",
}

# Canonical semantic normalization glossary appended cleanly for ML feature extraction
# (original tokens stay intact; mapped canonical civic terms help zero-API CPU inference)
MULTILINGUAL_CIVIC_GLOSSARY: dict[str, str] = {
    # Romanized Hindi (Hinglish) -> canonical English civic concepts
    "sadak": "road street asphalt",
    "sarak": "road street asphalt",
    "gaddha": "pothole road crater",
    "gadda": "pothole road crater",
    "khadda": "pothole pit excavation",
    "pothole": "pothole road crater",
    "paani": "water pipeline drainage",
    "pani": "water pipeline drainage",
    "bhar": "flooding waterlogging clogged",
    "baarish": "rainwater monsoon flooding storm drain",
    "barish": "rainwater monsoon flooding storm drain",
    "naala": "drainage sewer storm drain",
    "nala": "drainage sewer storm drain",
    "naali": "drainage gutter clog",
    "nali": "drainage gutter clog",
    "sewer": "sewer drainage overflow",
    "gutter": "drainage sewer clog",
    "kachra": "garbage solid waste trash",
    "kooda": "garbage solid waste trash",
    "kuda": "garbage solid waste trash",
    "gandagi": "garbage filth waste sanitation",
    "safai": "sanitation cleaning sweeping garbage",
    "badbu": "foul odor stench waste sewage",
    "bijli": "electricity power voltage wire",
    "taar": "electric wire cable spark",
    "khamba": "electric pole streetlight",
    "batti": "streetlight lamp electricity",
    "andhera": "darkness broken streetlight",
    "chauraha": "road intersection traffic junction",
    "gali": "lane street residential road",
    "mohalla": "neighborhood locality street",
    "toot": "broken damaged collapsed",
    "tuta": "broken damaged collapsed",
    "machhar": "mosquito vector public health",
    "toilet": "public toilet hygiene health",
    "hospital": "hospital medical zone urgent",
    "school": "school student zone high priority",
    "kabza": "encroachment illegal construction footpath block",
    "atikraman": "encroachment illegal occupation",
    "park": "public park municipal encroachment",
    # Devanagari Hindi terms
    "सड़क": "road street asphalt",
    "गड्ढा": "pothole road damage",
    "गड्ढे": "pothole road damage",
    "पानी": "water pipeline leakage drainage",
    "बारिश": "rainwater flooding storm drain",
    "जलभराव": "waterlogging flooded street drainage",
    "नाला": "drainage sewer blocked drain",
    "नाली": "drainage gutter overflow",
    "सीवर": "sewer sewage overflow",
    "कचरा": "garbage waste collection dumpster",
    "कूड़ा": "garbage waste pile sanitation",
    "गंदगी": "garbage filth sanitation",
    "बिजली": "electricity power outage transformer",
    "तार": "exposed live electric wire hazard",
    "स्ट्रीट": "streetlight lamp post",
    "लाइट": "streetlight light bulb",
    "बत्ती": "streetlight electricity",
    "खंभा": "electric pole streetlight",
    "अंधेरा": "darkness streetlight failure",
    "मच्छर": "mosquito health hygiene vector",
    "शौचालय": "public toilet sanitation health",
    "अतिक्रमण": "encroachment illegal structure",
    # Tamil script terms
    "சாலை": "road street pothole",
    "குழி": "pothole road crater",
    "தண்ணீர்": "water supply leakage drainage",
    "மழை": "rainwater monsoon flooding",
    "சாக்கடை": "sewer drainage overflow blockage",
    "கழிவு": "waste sewage garbage",
    "குப்பை": "garbage waste bin trash",
    "மின்சாரம்": "electricity power transformer",
    "தெருவிளக்கு": "streetlight lamp electricity",
    "விளக்கு": "streetlight light outage",
    "மின்கம்பி": "electric wire danger spark",
    "கொசு": "mosquito public health dengue",
    "ஆக்கிரமிப்பு": "encroachment illegal blocking",
    # Romanized Tamil (Tanglish)
    "theru": "street lane road",
    "salai": "road street asphalt",
    "thanni": "water pipeline drainage",
    "kuppai": "garbage solid waste",
    "vilakku": "streetlight lamp",
    "saakkadai": "drainage sewer clog",
    "kuzhi": "pothole road pit",
}

PHRASE_MAP: tuple[tuple[str, str], ...] = (
    ("paani bhar", "waterlogging flooded puddle"),
    ("pani bhar", "waterlogging flooded puddle"),
    ("bahut bada", "large severe major"),
    ("bahut badi", "large severe major"),
    ("nahi ho rahi", "not done neglected uncollected"),
    ("nahi chal rahi", "not working out broken"),
    ("band padi", "non functional broken out of order"),
    ("band hai", "not working stopped outage"),
    ("kharab hai", "broken faulty damaged"),
    ("toot gaya", "broken damaged collapsed"),
    ("school ke paas", "near school children hazard high priority"),
    ("hospital ke paas", "near hospital medical emergency"),
)


@dataclass(frozen=True)
class LanguageDetectionResult:
    iso_code: str
    label: str
    script: str
    is_code_mixed: bool
    confidence: float
    matched_markers: list[str]


def detect_language(text: str, hint: str | None = None) -> LanguageDetectionResult:
    """Detect script-based or Romanized code-mixed language (Hinglish / Tanglish)."""
    clean = (text or "").strip()

    # 1. Explicit non-Latin Unicode scripts first
    if re.search(r"[\u0900-\u097F]", clean):
        return LanguageDetectionResult("hi", "Hindi (Devanagari)", "Devanagari", False, 0.99, [])
    if re.search(r"[\u0B80-\u0BFF]", clean):
        return LanguageDetectionResult("ta", "Tamil", "Tamil", False, 0.99, [])
    if re.search(r"[\u0C00-\u0C7F]", clean):
        return LanguageDetectionResult("te", "Telugu", "Telugu", False, 0.99, [])
    if re.search(r"[\u0C80-\u0CFF]", clean):
        return LanguageDetectionResult("kn", "Kannada", "Kannada", False, 0.99, [])
    if re.search(r"[\u0D00-\u0D7F]", clean):
        return LanguageDetectionResult("ml", "Malayalam", "Malayalam", False, 0.99, [])
    if re.search(r"[\u0980-\u09FF]", clean):
        return LanguageDetectionResult("bn", "Bengali", "Bengali", False, 0.99, [])
    if re.search(r"[\u0A80-\u0AFF]", clean):
        return LanguageDetectionResult("gu", "Gujarati", "Gujarati", False, 0.99, [])
    if re.search(r"[\u0A00-\u0A7F]", clean):
        return LanguageDetectionResult("pa", "Punjabi", "Gurmukhi", False, 0.99, [])

    # 2. Romanized Hinglish / Tanglish word markers
    tokens = re.findall(r"[a-zA-Z]+", clean.lower())
    hi_matches = [t for t in tokens if t in HINGLISH_MARKERS]
    ta_matches = [t for t in tokens if t in TANGLISH_MARKERS]

    unique_hi = list(dict.fromkeys(hi_matches))
    unique_ta = list(dict.fromkeys(ta_matches))

    # Require >=2 markers (or >=1 strong marker alongside hint/domain words) to trigger Hinglish
    if len(unique_hi) >= 2 and len(unique_hi) >= len(unique_ta):
        ratio = len(hi_matches) / max(len(tokens), 1)
        conf = round(min(0.96, 0.68 + 0.05 * len(unique_hi) + 0.3 * ratio), 2)
        return LanguageDetectionResult("hi", "Hindi (Hinglish)", "Latin (Code-Mixed)", True, conf, unique_hi[:6])

    if len(unique_ta) >= 2:
        ratio = len(ta_matches) / max(len(tokens), 1)
        conf = round(min(0.95, 0.68 + 0.05 * len(unique_ta) + 0.3 * ratio), 2)
        return LanguageDetectionResult("ta", "Tamil (Tanglish)", "Latin (Code-Mixed)", True, conf, unique_ta[:6])

    if hint and hint.strip().lower()[:2] in {"hi", "ta", "te", "kn", "ml", "bn", "gu", "pa", "or"}:
        code = hint.strip().lower()[:2]
        return LanguageDetectionResult(code, f"Detected ({code.upper()})", "Latin", True, 0.65, [])

    return LanguageDetectionResult("en", "English", "Latin", False, 0.95 if tokens else 0.5, [])


def normalize_civic_text(text: str) -> str:
    """Normalize punctuation and enrich multilingual/Hinglish text with canonical English civic tokens."""
    raw = (text or "").strip()
    lowered = re.sub(r"\s+", " ", raw.lower())
    enrichments: list[str] = []

    for phrase, gloss in PHRASE_MAP:
        if phrase in lowered:
            enrichments.append(gloss)

    for token in re.findall(r"[^\s.,!?;:()\[\]\"']+", lowered):
        gloss = MULTILINGUAL_CIVIC_GLOSSARY.get(token)
        if gloss:
            enrichments.append(gloss)

    if not enrichments:
        return lowered
    return f"{lowered} {' '.join(enrichments)}"
