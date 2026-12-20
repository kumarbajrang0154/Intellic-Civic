"""Grounded Retrieval-Based Investigation & Decision Support Engine (Module 5).

Reuses Module 1 multilingual normalization (`normalize_civic_text`) and Module 2
preloaded Sentence-Transformer embeddings (`all-MiniLM-L6-v2` via SemanticDuplicateEngine)
plus Haversine geospatial matching with ZERO extra model RAM overhead.

Design guarantees:
- Never fabricates historical complaint IDs or resolution notes.
- Explicitly distinguishes POSSIBLE (unconfirmed) causes from officer-confirmed causes.
- Always keeps final investigation & resolution authority with human staff.
"""

from __future__ import annotations

import time
from typing import Any

import numpy as np

from app.duplicate_engine import (
    SemanticDuplicateEngine,
    compute_jaccard_similarity,
    haversine_distance_meters,
)
from app.language import normalize_civic_text

INVESTIGATION_ENGINE_VERSION = "m5-rag-investigation-v1.0"
RESOLVED_STATUSES = {"RESOLVED", "CLOSED"}
ACTIVE_STATUSES = {"SUBMITTED", "AI_PROCESSING", "PENDING_DEPT_REVIEW", "ASSIGNED", "IN_PROGRESS"}

PLAYBOOKS: dict[str, dict[str, Any]] = {
    "drainage_flooding": {
        "label": "Drainage & Waterlogging Investigation",
        "keywords": ["drain", "drainage", "sewer", "naala", "naali", "nala", "gutter", "flood", "waterlog", "paani bhar", "culvert", "overflow", "stormwater", "saakkadai", "manhole"],
        "possibleCauses": [
            {
                "cause": "Silt, plastic waste, or construction debris obstructing stormwater grate or main line",
                "confidenceTier": "LIKELY",
                "basis": "Frequent cause of recurring localized waterlogging and slow drain outflow.",
                "verificationStep": "Lift nearest catch-basin grate safely and visually inspect depth of silt/plastic blockage.",
            },
            {
                "cause": "Collapsed or cracked underground drain culvert / sewer pipe segment",
                "confidenceTier": "MODERATE",
                "basis": "Plausible if standing water persists after surface grates are cleared or road surface sags.",
                "verificationStep": "Check road crown subsidence and run flow/dye check between consecutive manholes.",
            },
            {
                "cause": "Insufficient hydraulic slope or illegal encroachment over natural runoff channel",
                "confidenceTier": "LOW",
                "basis": "Often contributes to repeated post-monsoon pooling across adjacent properties.",
                "verificationStep": "Compare manhole invert levels and confirm channel alignment against ward layout.",
            },
        ],
        "checklist": [
            {"id": "drn-1", "category": "SAFETY", "priority": "REQUIRED", "step": "Cordon open manholes or slippery flooded carriageway with reflective cones before entry.", "rationale": "Prevent pedestrian falls and vehicle damage during inspection."},
            {"id": "drn-2", "category": "SITE_INSPECTION", "priority": "REQUIRED", "step": "Inspect upstream and downstream catch basins to isolate the exact blocked segment.", "rationale": "Pinpoints whether obstruction is local or trunk-line."},
            {"id": "drn-3", "category": "DIAGNOSTIC", "priority": "REQUIRED", "step": "Record standing water depth, odor (sewage vs rainwater), and affected road width.", "rationale": "Distinguishes stormwater clog from sanitary sewer backflow."},
            {"id": "drn-4", "category": "EVIDENCE", "priority": "REQUIRED", "step": "Capture clear BEFORE/DURING photos of the choked inlet and surrounding flow path.", "rationale": "Documents pre-clearance condition for work verification."},
            {"id": "drn-5", "category": "COORDINATION", "priority": "RECOMMENDED", "step": "Verify desilting equipment / jetting truck availability and disposal site for extracted sludge.", "rationale": "Prevents re-dumping sludge beside the drain edge."},
        ],
        "sopRecommendations": [
            "Clear inlet grating and mechanically desilt up to the nearest free-flowing downstream manhole.",
            "Flush line with high-pressure jetting unit if flow remains sluggish after manual desilting.",
            "Log waste disposal location and schedule a post-rain follow-up check if reopened previously.",
        ],
    },
    "road_pothole": {
        "label": "Road Damage & Pothole Investigation",
        "keywords": ["pothole", "crater", "gaddha", "gadda", "khadda", "road", "asphalt", "sadak", "sarak", "pit", "sinkhole", "curb", "crack", "kuzhi", "salai"],
        "possibleCauses": [
            {
                "cause": "Sub-base water ingress weakening compacted aggregate beneath asphalt wearing course",
                "confidenceTier": "LIKELY",
                "basis": "Water pooling accelerates shear cracking and crater formation under heavy traffic.",
                "verificationStep": "Check whether rainwater stands inside the cavity or adjacent drain grates are blocked.",
            },
            {
                "cause": "Improperly compacted utility trench backfill (water/telecom/gas excavation)",
                "confidenceTier": "MODERATE",
                "basis": "Common when depressions appear in straight lines or rectangular cut outlines.",
                "verificationStep": "Inspect shape of depression and verify recent utility excavation permits on this stretch.",
            },
            {
                "cause": "Fatigue failure from heavy axle loads exceeding pavement design thickness",
                "confidenceTier": "LOW",
                "basis": "Likely along bus stops, freight corridors, or sharp turning junctions.",
                "verificationStep": "Check for alligator cracking extending around the crater perimeter.",
            },
        ],
        "checklist": [
            {"id": "rd-1", "category": "SAFETY", "priority": "REQUIRED", "step": "Place warning barriers/cones ahead of crater sightline, especially near schools or turns.", "rationale": "Reduces two-wheeler crash and axle-damage risk."},
            {"id": "rd-2", "category": "DIAGNOSTIC", "priority": "REQUIRED", "step": "Measure approximate crater length, width, and depth to estimate patch material volume.", "rationale": "Ensures adequate cold/hot-mix bitumen or concrete allocation."},
            {"id": "rd-3", "category": "SITE_INSPECTION", "priority": "REQUIRED", "step": "Inspect base moisture and surrounding alligator cracking to confirm cut-back boundary.", "rationale": "Prevents shallow patch failure on next rainfall."},
            {"id": "rd-4", "category": "EVIDENCE", "priority": "REQUIRED", "step": "Photograph pothole with scale reference (curb/ruler/boot) plus wide street context.", "rationale": "Enables before/after repair quality verification."},
            {"id": "rd-5", "category": "COORDINATION", "priority": "RECOMMENDED", "step": "Check for overlapping drainage or water-main leak complaints nearby before resurfacing.", "rationale": "Resurfacing over an active leak causes rapid re-failure."},
        ],
        "sopRecommendations": [
            "Square-cut loose edges, sweep dust/standing water, and apply tack coat before compaction.",
            "Use hot-mix asphalt or compacted cold-mix according to traffic load and ambient moisture.",
            "Record material quantity and photograph finished flush patch after roller/plate compaction.",
        ],
    },
    "garbage_sanitation": {
        "label": "Solid Waste & Sanitation Investigation",
        "keywords": ["garbage", "trash", "waste", "dump", "kachra", "kooda", "kuda", "litter", "kuppai", "bin", "dustbin", "overflow", "smell", "rotting", "sanitation"],
        "possibleCauses": [
            {
                "cause": "Missed scheduled collection trip or vehicle breakdown on the assigned route",
                "confidenceTier": "LIKELY",
                "basis": "Results in abrupt bin overflow and roadside bag accumulation.",
                "verificationStep": "Verify GPS/attendance log for the assigned collection vehicle over the past 72 hours.",
            },
            {
                "cause": "Chronic open-dumping blind spot lacking adequate bin capacity or signage",
                "confidenceTier": "MODERATE",
                "basis": "Frequently appears at vacant corners, market edges, and residential boundary walls.",
                "verificationStep": "Check distance to nearest functional community bin and ask nearby vendors/residents.",
            },
            {
                "cause": "Unregulated commercial/bulk waste disposal (market produce, construction rubble)",
                "confidenceTier": "LOW",
                "basis": "Identifiable by concentrated crates, wrappers, or demolition debris.",
                "verificationStep": "Inspect waste composition (household vs commercial/C&D debris).",
            },
        ],
        "checklist": [
            {"id": "gb-1", "category": "SAFETY", "priority": "REQUIRED", "step": "Equip inspection staff with gloves/mask and check for broken glass or medical waste.", "rationale": "Protects sanitation workers from biohazard/sharps injuries."},
            {"id": "gb-2", "category": "DIAGNOSTIC", "priority": "REQUIRED", "step": "Estimate pile volume (m³) and classify type: domestic, wet organic, plastic, or C&D rubble.", "rationale": "Assigns appropriate compactor, tipper, or hazardous handler."},
            {"id": "gb-3", "category": "SITE_INSPECTION", "priority": "REQUIRED", "step": "Check whether nearby drains or footpath lanes are obstructed by runoff/leachate.", "rationale": "Assesses secondary public health and flooding risk."},
            {"id": "gb-4", "category": "EVIDENCE", "priority": "REQUIRED", "step": "Photograph full pile footprint and cleared ground after sweeping/disinfection.", "rationale": "Confirms complete removal rather than partial collection."},
        ],
        "sopRecommendations": [
            "Deploy tipper/compactor matched to estimated waste volume and segregate C&D rubble separately.",
            "Apply lime/disinfectant wash after clearing wet organic waste near residential or school zones.",
            "If repeat dumping occurs, add bin capacity, monitoring notice, or collection frequency adjustment.",
        ],
    },
    "water_supply": {
        "label": "Water Supply & Pipeline Investigation",
        "keywords": ["water", "pipeline", "pipe", "leak", "paani", "pani", "thanni", "tap", "supply", "pressure", "contaminated", "sewage smell", "muddy", "burst", "valve"],
        "possibleCauses": [
            {
                "cause": "Joint gasket failure, corrosion crack, or third-party excavation strike on distribution pipe",
                "confidenceTier": "LIKELY",
                "basis": "Primary source of low tail-end pressure, visible seepage, or burst mains.",
                "verificationStep": "Inspect street surface moisture, meter pits, and valve chambers along the supply line.",
            },
            {
                "cause": "Cross-contamination from adjacent leaking sewer line during low-pressure back-siphonage",
                "confidenceTier": "MODERATE",
                "basis": "Critical health risk whenever residents report foul odor or discolored drinking water.",
                "verificationStep": "Collect water sample for chlorine residual / turbidity test and inspect nearby sewer joints.",
            },
            {
                "cause": "Improperly closed zonal isolation valve or pump schedule outage",
                "confidenceTier": "LOW",
                "basis": "Causes uniform zero/low pressure across an entire lane or sector.",
                "verificationStep": "Confirm zonal valve position and overhead tank pumping timings.",
            },
        ],
        "checklist": [
            {"id": "wt-1", "category": "SAFETY", "priority": "REQUIRED", "step": "If foul odor or discoloration is reported, issue boil-water/non-potable advisory immediately.", "rationale": "Prevents acute waterborne illness during investigation."},
            {"id": "wt-2", "category": "DIAGNOSTIC", "priority": "REQUIRED", "step": "Test tap pressure and collect baseline turbidity/smell/chlorine sample from affected line.", "rationale": "Establishes whether contamination is localized or main-wide."},
            {"id": "wt-3", "category": "SITE_INSPECTION", "priority": "REQUIRED", "step": "Trace nearest sluice valve and inspect exposed joints for active seepage or cross-over.", "rationale": "Locates leak source before scheduling trench excavation."},
            {"id": "wt-4", "category": "EVIDENCE", "priority": "REQUIRED", "step": "Document sample clarity, leak flow, and post-repair flushing test visually.", "rationale": "Verifies restoration of clean pressurized supply."},
        ],
        "sopRecommendations": [
            "Isolate affected pipe segment, repair/replace cracked joint or clamp, and disinfect before charging.",
            "Flush line through nearest scour valve until turbidity/odor clears completely.",
            "Coordinate road reinstatement if trenching disturbed asphalt or pavement.",
        ],
    },
    "streetlight_electrical": {
        "label": "Streetlight & Electrical Safety Investigation",
        "keywords": ["streetlight", "street light", "lamp", "light", "bulb", "pole", "wire", "spark", "shock", "electricity", "bijli", "vilakku", "dark", "blackout", "transformer", "cable"],
        "possibleCauses": [
            {
                "cause": "Tripped MCB, blown feeder fuse, or timer/contactor fault at zonal pillar box",
                "confidenceTier": "LIKELY",
                "basis": "Explains multi-pole consecutive outages along one feeder stretch.",
                "verificationStep": "Inspect feeder pillar MCB/timer relay with insulated PPE and voltage tester.",
            },
            {
                "cause": "Failed LED driver/luminaire or loose overhead junction connector on single pole",
                "confidenceTier": "MODERATE",
                "basis": "Typical when adjacent poles operate normally while one pole stays dark or flickers.",
                "verificationStep": "Check pole fuse cutout and luminaire supply terminals via insulated lift.",
            },
            {
                "cause": "Storm damage, vehicle impact, or exposed degraded cable insulation creating shock risk",
                "confidenceTier": "LOW",
                "basis": "High-severity safety hazard whenever sparks, hanging wire, or leaning pole are cited.",
                "verificationStep": "De-energize affected circuit immediately before inspecting pole integrity and earthing.",
            },
        ],
        "checklist": [
            {"id": "el-1", "category": "SAFETY", "priority": "REQUIRED", "step": "De-energize feeder and cordon leaning poles, exposed wires, or sparking boxes immediately.", "rationale": "Electrocution is a life-safety hazard for citizens and crew."},
            {"id": "el-2", "category": "DIAGNOSTIC", "priority": "REQUIRED", "step": "Count dark poles to distinguish single-fixture fault from feeder pillar outage.", "rationale": "Determines whether aerial bucket or electrician suffices."},
            {"id": "el-3", "category": "SITE_INSPECTION", "priority": "REQUIRED", "step": "Verify earthing continuity, insulated cable joints, and timer/photocell switch health.", "rationale": "Prevents recurring trips during rain/moisture."},
            {"id": "el-4", "category": "EVIDENCE", "priority": "REQUIRED", "step": "Record pole number stencil and capture post-repair illumination verification photo.", "rationale": "Links asset maintenance history cleanly."},
        ],
        "sopRecommendations": [
            "Secure exposed wiring/poles first; replace faulty LED driver, cutout fuse, or MCB safely.",
            "Test illumination across the full feeder span and confirm timer schedule settings.",
        ],
    },
    "encroachment_structural": {
        "label": "Encroachment & Structural Damage Investigation",
        "keywords": ["encroach", "illegal", "footpath", "wall", "collapse", "barrier", "crack", "atikraman", "building", "debris", "sidewalk", "curb", "bridge", "railing"],
        "possibleCauses": [
            {
                "cause": "Unauthorized stall, ramp, or material storage obstructing public right-of-way",
                "confidenceTier": "LIKELY",
                "basis": "Frequently narrows pedestrian footpaths and blocks sightlines or drains.",
                "verificationStep": "Verify property boundary line against municipal right-of-way records.",
            },
            {
                "cause": "Weathering, corrosion, or vehicle impact damaging curb, railing, or retaining wall",
                "confidenceTier": "MODERATE",
                "basis": "Causes spalled concrete, exposed rebar, or displaced structural segments.",
                "verificationStep": "Inspect crack width, leaning angle, and active load-bearing risks.",
            },
        ],
        "checklist": [
            {"id": "en-1", "category": "SAFETY", "priority": "REQUIRED", "step": "Cordon unstable concrete walls, loose debris, or damaged railings immediately.", "rationale": "Prevents collapse injury to passing pedestrians."},
            {"id": "en-2", "category": "SITE_INSPECTION", "priority": "REQUIRED", "step": "Cross-check site footprint against approved municipal setback / ROW boundary map.", "rationale": "Confirms legal authority before issuing notice or removal."},
            {"id": "en-3", "category": "EVIDENCE", "priority": "REQUIRED", "step": "Capture dated wide-angle and close-up photos documenting obstruction/crack extent.", "rationale": "Supports enforcement notice and structural assessment."},
        ],
        "sopRecommendations": [
            "Escalate unstable structural cracks to structural engineering wing before pedestrian reopening.",
            "Follow formal notice and documentation protocol prior to encroachment clearance.",
        ],
    },
    "general_civic": {
        "label": "General Civic Complaint Investigation",
        "keywords": [],
        "possibleCauses": [
            {
                "cause": "Localized service disruption or asset wear requiring on-site verification",
                "confidenceTier": "LOW",
                "basis": "Insufficient domain-specific cues to narrow root cause automatically.",
                "verificationStep": "Conduct direct visual site inspection and speak with reporter/nearby witnesses.",
            }
        ],
        "checklist": [
            {"id": "gen-1", "category": "SAFETY", "priority": "REQUIRED", "step": "Assess immediate pedestrian, traffic, or electrical safety hazards on arrival.", "rationale": "Safety controls precede repair scheduling."},
            {"id": "gen-2", "category": "SITE_INSPECTION", "priority": "REQUIRED", "step": "Verify exact complaint location, affected municipal asset, and severity.", "rationale": "Confirms responsible department jurisdiction."},
            {"id": "gen-3", "category": "EVIDENCE", "priority": "REQUIRED", "step": "Upload clear BEFORE and AFTER inspection photographs with timestamp.", "rationale": "Maintains auditable resolution evidence."},
        ],
        "sopRecommendations": [
            "Confirm department ownership and assign appropriate field crew or specialist contractor.",
            "Document concrete remediation steps taken in resolution notes before marking RESOLVED.",
        ],
    },
}


def detect_playbook_key(text: str, category_name: str = "", vision_classes: list[str] | None = None) -> str:
    combined = normalize_civic_text(f"{text} {category_name}").lower()
    if vision_classes:
        vc_set = {v.lower() for v in vision_classes}
        if "pothole" in vc_set and any(k in combined for k in ("road", "pothole", "crater", "gaddha", "sadak", "asphalt")):
            return "road_pothole"
        if "garbage_accumulation" in vc_set and any(k in combined for k in ("garbage", "waste", "trash", "kachra", "dump")):
            return "garbage_sanitation"

    best_key = "general_civic"
    best_hits = 0
    for key, spec in PLAYBOOKS.items():
        if key == "general_civic":
            continue
        hits = sum(1 for kw in spec["keywords"] if kw in combined)
        if hits > best_hits:
            best_hits = hits
            best_key = key

    if best_key == "general_civic" and vision_classes:
        vc_lower = vision_classes[0].lower()
        if vc_lower == "pothole":
            return "road_pothole"
        if vc_lower == "garbage_accumulation":
            return "garbage_sanitation"
        if vc_lower == "infrastructure_damage":
            return "encroachment_structural"

    return best_key


class InvestigationEngine:
    """Grounded Retrieval-Augmented Investigation Assistant reusing M2 embedder."""

    version = INVESTIGATION_ENGINE_VERSION

    def __init__(self, embedder_engine: SemanticDuplicateEngine):
        self.embedder_engine = embedder_engine

    def assist(
        self,
        query: dict[str, Any],
        candidates: list[dict[str, Any]],
        max_cases: int = 6,
        nearby_radius_meters: float = 1500.0,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        q_title = str(query.get("title") or "")
        q_desc = str(query.get("description") or "")
        q_cat = str(query.get("categoryName") or "").strip().lower()
        q_lat = query.get("latitude")
        q_lng = query.get("longitude")
        q_vision_classes = [str(c) for c in (query.get("visionClasses") or []) if c]
        q_in_hotspot = bool(query.get("isInHotspot"))
        q_hotspot_label = str(query.get("hotspotLabel") or "").strip() or None
        q_vision_blurry = bool(query.get("visionBlurry"))
        q_vision_poor_light = bool(query.get("visionPoorLighting"))

        playbook_key = detect_playbook_key(f"{q_title} {q_desc}", q_cat, q_vision_classes)
        playbook = PLAYBOOKS[playbook_key]

        q_raw_text = f"{q_title}. {q_desc}".strip()
        q_norm = normalize_civic_text(q_raw_text)

        # Compute dense cosine similarities across query + candidates using shared M2 embedder
        valid_candidates = [c for c in candidates if str(c.get("id") or "") != str(query.get("id") or "")]
        sem_scores: list[float] = []
        retrieval_backend = "python-rag-tfidf"

        if valid_candidates:
            cand_texts_norm = [
                normalize_civic_text(f"{c.get('title') or ''}. {c.get('description') or ''}".strip())
                for c in valid_candidates
            ]
            embeddings, _backend = self.embedder_engine.encode_texts([q_norm, *cand_texts_norm])
            if embeddings is not None and len(embeddings) == len(valid_candidates) + 1:
                q_vec = embeddings[0]
                c_vecs = embeddings[1:]
                sims = np.dot(c_vecs, q_vec)
                sem_scores = [max(0.0, min(1.0, float(s))) for s in sims]
                retrieval_backend = "python-rag-minilm"
            else:
                sem_scores = [
                    compute_jaccard_similarity(q_norm, txt) for txt in cand_texts_norm
                ]
                retrieval_backend = "python-rag-lexical"

        scored_cases: list[dict[str, Any]] = []
        nearby_cases: list[dict[str, Any]] = []

        for idx, cand in enumerate(valid_candidates):
            sem_sim = sem_scores[idx] if idx < len(sem_scores) else 0.0
            c_cat = str(cand.get("categoryName") or "").strip().lower()
            cat_match = bool(q_cat and c_cat and q_cat == c_cat)
            c_lat = cand.get("latitude")
            c_lng = cand.get("longitude")
            dist_m: float | None = None
            if (
                isinstance(q_lat, (int, float))
                and isinstance(q_lng, (int, float))
                and isinstance(c_lat, (int, float))
                and isinstance(c_lng, (int, float))
                and (q_lat != 0 or q_lng != 0)
                and (c_lat != 0 or c_lng != 0)
            ):
                dist_m = round(haversine_distance_meters(float(q_lat), float(q_lng), float(c_lat), float(c_lng)), 1)

            c_status = str(cand.get("status") or "").upper()
            is_resolved = c_status in RESOLVED_STATUSES
            res_notes = str(cand.get("resolutionNotes") or "").strip() or None
            rating = cand.get("feedbackRating")
            reopen_count = int(cand.get("reopenCount") or 0)

            geo_boost = max(0.0, (1.0 - dist_m / nearby_radius_meters)) * 0.14 if (dist_m is not None and dist_m <= nearby_radius_meters) else 0.0
            cat_boost = 0.16 if cat_match else 0.0
            quality_adj = 0.0
            if is_resolved and res_notes:
                quality_adj += 0.08 if (isinstance(rating, (int, float)) and rating >= 4 and reopen_count == 0) else 0.04
            if reopen_count > 0 or (isinstance(rating, (int, float)) and rating <= 2):
                quality_adj -= 0.06

            combined_score = max(0.0, min(1.0, round(0.72 * sem_sim + cat_boost + geo_boost + quality_adj, 4)))

            item = {
                "id": str(cand.get("id") or ""),
                "ticketId": str(cand.get("ticketId") or ""),
                "title": str(cand.get("title") or ""),
                "status": c_status,
                "priority": cand.get("priority"),
                "categoryName": cand.get("categoryName"),
                "departmentName": cand.get("departmentName"),
                "ward": cand.get("ward"),
                "similarityScore": combined_score,
                "semanticScore": round(sem_sim, 4),
                "categoryMatch": cat_match,
                "distanceMeters": dist_m,
                "isResolved": is_resolved,
                "resolutionNotes": res_notes,
                "turnaroundHours": cand.get("turnaroundHours"),
                "feedbackRating": rating,
                "reopenCount": reopen_count,
                "createdAt": cand.get("createdAt"),
                "resolvedAt": cand.get("resolvedAt"),
            }

            if combined_score >= 0.25 or (cat_match and dist_m is not None and dist_m <= 800.0):
                scored_cases.append(item)

            if dist_m is not None and dist_m <= nearby_radius_meters:
                nearby_cases.append(item)

        scored_cases.sort(
            key=lambda x: (
                1 if (x["isResolved"] and x["resolutionNotes"]) else 0,
                x["similarityScore"],
            ),
            reverse=True,
        )
        retrieved_cases = scored_cases[: max(1, min(12, int(max_cases)))]
        nearby_cases.sort(key=lambda x: x["distanceMeters"] if x["distanceMeters"] is not None else 1e9)
        nearby_out = nearby_cases[:8]

        resolved_with_notes = [c for c in retrieved_cases if c["isResolved"] and c["resolutionNotes"]]
        nearby_active = [c for c in nearby_out if c["status"] in ACTIVE_STATUSES]
        reopened_matches = [c for c in retrieved_cases if c["reopenCount"] > 0]

        # Build dynamic checklist grounded in M3/M4/historical context
        checklist: list[dict[str, Any]] = [
            {**entry, "checked": False} for entry in playbook["checklist"]
        ]
        if q_in_hotspot:
            checklist.append(
                {
                    "id": "ctx-hotspot",
                    "category": "COORDINATION",
                    "priority": "REQUIRED",
                    "step": f"Coordinate ward-level sweep: complaint lies inside active DBSCAN hotspot ({q_hotspot_label or 'Clustered Zone'}).",
                    "rationale": "Multiple geotagged tickets in this hotspot suggest a potential shared corridor issue.",
                    "checked": False,
                }
            )
        if q_vision_blurry or q_vision_poor_light:
            checklist.append(
                {
                    "id": "ctx-cv-quality",
                    "category": "EVIDENCE",
                    "priority": "REQUIRED",
                    "step": "Capture a sharper, well-lit inspection photo (intake image flagged blurry or poor exposure by OpenCV).",
                    "rationale": "Ensures reliable before/after repair verification.",
                    "checked": False,
                }
            )
        if q_vision_classes:
            checklist.append(
                {
                    "id": "ctx-cv-verify",
                    "category": "SITE_INSPECTION",
                    "priority": "RECOMMENDED",
                    "step": f"Confirm field extent of CV-detected hazard(s): {', '.join(sorted(set(q_vision_classes)))}.",
                    "rationale": "Human officer must confirm automated visual detections on site.",
                    "checked": False,
                }
            )
        if nearby_active:
            checklist.append(
                {
                    "id": "ctx-nearby",
                    "category": "COORDINATION",
                    "priority": "RECOMMENDED",
                    "step": f"Cross-check {len(nearby_active)} active nearby complaint(s) within {int(nearby_radius_meters)}m for joint crew dispatch.",
                    "rationale": "Avoids duplicate mobilizations or incomplete spot fixes.",
                    "checked": False,
                }
            )
        if reopened_matches:
            ids = ", ".join(c["ticketId"] for c in reopened_matches[:2] if c["ticketId"])
            checklist.append(
                {
                    "id": "ctx-reopen",
                    "category": "DIAGNOSTIC",
                    "priority": "REQUIRED",
                    "step": f"Review prior reopened case(s) ({ids}) to avoid repeating an incomplete repair method.",
                    "rationale": "Similar historical ticket(s) required rework after initial closure.",
                    "checked": False,
                }
            )

        # Grounded Recommendations (actual DB records first, then standard SOP)
        recommendations: list[dict[str, Any]] = []
        for hc in resolved_with_notes[:3]:
            rating_str = f" · Citizen rating {hc['feedbackRating']}/5" if hc.get("feedbackRating") else ""
            reopen_warn = " [Caution: reopened previously]" if hc["reopenCount"] > 0 else ""
            recommendations.append(
                {
                    "source": "HISTORICAL_CASE",
                    "citedTicketId": hc["ticketId"],
                    "similarityScore": hc["similarityScore"],
                    "text": f"Reference {hc['ticketId']} ({round(hc['similarityScore'] * 100)}% match{rating_str}): {hc['resolutionNotes'][:260]}{reopen_warn}",
                }
            )
        for sop in playbook["sopRecommendations"]:
            recommendations.append(
                {
                    "source": "STANDARD_SOP",
                    "citedTicketId": None,
                    "similarityScore": None,
                    "text": sop,
                }
            )

        possible_causes = [
            {
                **c,
                "confirmed": False,
                "statusLabel": "POSSIBLE (UNCONFIRMED)",
            }
            for c in playbook["possibleCauses"]
        ]

        valid_candidate_ids = {str(c.get("ticketId") or "") for c in valid_candidates}
        all_cited_valid = all(
            (r["citedTicketId"] is None or r["citedTicketId"] in valid_candidate_ids)
            for r in recommendations
        )

        return {
            "ok": True,
            "modelVersion": self.version,
            "retrievalBackend": retrieval_backend,
            "synthesisProvider": "grounded-template",
            "playbookKey": playbook_key,
            "playbookLabel": playbook["label"],
            "similarCaseCount": len(retrieved_cases),
            "resolvedCaseCount": len(resolved_with_notes),
            "nearbyCount": len(nearby_out),
            "retrievedCases": retrieved_cases,
            "nearbyComplaints": nearby_out,
            "possibleRootCauses": possible_causes,
            "investigationChecklist": checklist,
            "resolutionRecommendations": recommendations,
            "groundingCheck": {
                "allCitedTicketsValid": all_cited_valid,
                "zeroHistoricalCases": len(retrieved_cases) == 0,
            },
            "evidenceNote": (
                f"Retrieved {len(retrieved_cases)} similar record(s) ({len(resolved_with_notes)} resolved with notes) and {len(nearby_out)} nearby record(s) within {int(nearby_radius_meters)}m."
                if retrieved_cases or nearby_out
                else "No matching historical or nearby complaints found in the current database scope. Checklist uses standard SOP templates only."
            ),
            "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
        }
