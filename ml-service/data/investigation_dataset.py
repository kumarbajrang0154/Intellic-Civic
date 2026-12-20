"""Documented SYNTHETIC Historical Case Corpus for Module 5 Retrieval Benchmarking.

All tickets below are synthetic municipal records (IS_SYNTHETIC = True) for offline
evaluation of Recall@3, Precision@3, MRR, Playbook Routing, and Anti-Hallucination
Grounding. Qualitative Human Reviewer Assessment (helpfulnessRating 1..5) is
collected directly from real officers in production and is never fabricated here.
"""

from __future__ import annotations

IS_SYNTHETIC = True
DATASET_NAME = "IntelliCivic Synthetic Historical Investigation Benchmark (v1.0)"

SYNTHETIC_HISTORICAL_CASES = [
    # Drainage & Flooding (3)
    {"id": "h-drn-1", "ticketId": "INC-HIST-1001", "title": "Stormwater drain choked with plastic near bus stand", "description": "Heavy waterlogging on road after rain due to blocked storm drain grate.", "categoryName": "Water Supply & Sanitation", "departmentName": "Stormwater & Drainage", "ward": "Ward 12", "status": "RESOLVED", "priority": "HIGH", "latitude": 28.6440, "longitude": 77.2115, "resolutionNotes": "Removed 140kg plastic and silt from catch basin and flushed culvert line with jetting unit.", "turnaroundHours": 18, "feedbackRating": 5, "reopenCount": 0},
    {"id": "h-drn-2", "ticketId": "INC-HIST-1002", "title": "Sewer line overflow causing dirty water pooling", "description": "Foul-smelling naala overflowing onto residential lane.", "categoryName": "Water Supply & Sanitation", "departmentName": "Stormwater & Drainage", "ward": "Ward 12", "status": "CLOSED", "priority": "CRITICAL", "latitude": 28.6451, "longitude": 77.2122, "resolutionNotes": "Mechanically rodded trunk sewer between MH-14 and MH-15 and cleared concrete debris.", "turnaroundHours": 11, "feedbackRating": 4, "reopenCount": 0},
    {"id": "h-drn-3", "ticketId": "INC-HIST-1003", "title": "Culvert flooding at school gate after monsoon", "description": "Blocked roadside gutter traps ankle-deep rainwater.", "categoryName": "Water Supply & Sanitation", "departmentName": "Stormwater & Drainage", "ward": "Ward 01", "status": "RESOLVED", "priority": "HIGH", "latitude": 28.6316, "longitude": 77.2169, "resolutionNotes": "Spot-cleared grate only without desilting downstream pipe; reopened once after rain.", "turnaroundHours": 36, "feedbackRating": 2, "reopenCount": 1},
    # Road & Pothole (3)
    {"id": "h-rd-1", "ticketId": "INC-HIST-2001", "title": "Deep pothole near metro station entry", "description": "Large asphalt crater causing two-wheeler skids and rainwater pooling.", "categoryName": "Roads & Infrastructure", "departmentName": "Public Works Department", "ward": "Ward 01", "status": "RESOLVED", "priority": "HIGH", "latitude": 28.6318, "longitude": 77.2170, "resolutionNotes": "Square-cut damaged rim, drained cavity, applied tack coat and compacted hot-mix bitumen.", "turnaroundHours": 24, "feedbackRating": 5, "reopenCount": 0},
    {"id": "h-rd-2", "ticketId": "INC-HIST-2002", "title": "Sunken road patch after water pipeline dig", "description": "Trench backfill settled leaving steep pit across main lane.", "categoryName": "Roads & Infrastructure", "departmentName": "Public Works Department", "ward": "Ward 04", "status": "CLOSED", "priority": "MEDIUM", "latitude": 28.6510, "longitude": 77.1904, "resolutionNotes": "Re-excavated loose soil, layered GSB/WMM compaction, and resurfaced flush with road.", "turnaroundHours": 42, "feedbackRating": 4, "reopenCount": 0},
    {"id": "h-rd-3", "ticketId": "INC-HIST-2003", "title": "Alligator cracking and potholes on market circle", "description": "Repeated surface raveling around busy bus turning bay.", "categoryName": "Roads & Infrastructure", "departmentName": "Public Works Department", "ward": "Ward 01", "status": "RESOLVED", "priority": "HIGH", "latitude": 28.6324, "longitude": 77.2165, "resolutionNotes": "Milled weakened wearing course 40mm and laid dense bituminous macadam patch.", "turnaroundHours": 48, "feedbackRating": 5, "reopenCount": 0},
    # Garbage & Sanitation (3)
    {"id": "h-gb-1", "ticketId": "INC-HIST-3001", "title": "Overflowing garbage bin behind vegetable market", "description": "Uncollected trash bags spilling over footpath for 3 days.", "categoryName": "Sanitation & Solid Waste", "departmentName": "Sanitation Department", "ward": "Ward 04", "status": "RESOLVED", "priority": "HIGH", "latitude": 28.6514, "longitude": 77.1908, "resolutionNotes": "Cleared 2.5 ton wet/dry waste with tipper truck and disinfected pavement with bleaching powder.", "turnaroundHours": 9, "feedbackRating": 5, "reopenCount": 0},
    {"id": "h-gb-2", "ticketId": "INC-HIST-3002", "title": "Illegal open dumping of plastic waste on corner", "description": "Residents dumping household trash bags beside vacant plot wall.", "categoryName": "Sanitation & Solid Waste", "departmentName": "Sanitation Department", "ward": "Ward 08", "status": "CLOSED", "priority": "MEDIUM", "latitude": 28.6495, "longitude": 77.1672, "resolutionNotes": "Removed pile, added two covered twin-bins, and painted no-dumping warning signage.", "turnaroundHours": 20, "feedbackRating": 4, "reopenCount": 0},
    {"id": "h-gb-3", "ticketId": "INC-HIST-3003", "title": "Missed doorstep garbage van collection", "description": "Sanitation truck did not visit Sector 4 lanes.", "categoryName": "Sanitation & Solid Waste", "departmentName": "Sanitation Department", "ward": "Ward 04", "status": "RESOLVED", "priority": "MEDIUM", "latitude": 28.6507, "longitude": 77.1912, "resolutionNotes": "Dispatched backup collection auto and reassigned route driver schedule.", "turnaroundHours": 14, "feedbackRating": 4, "reopenCount": 0},
    # Water Supply (3)
    {"id": "h-wt-1", "ticketId": "INC-HIST-4001", "title": "Drinking water smells like sewage", "description": "Foul-odor brownish tap water in Block C houses.", "categoryName": "Water Supply & Sanitation", "departmentName": "Water Supply Board", "ward": "Ward 15", "status": "RESOLVED", "priority": "CRITICAL", "latitude": 28.6756, "longitude": 77.2249, "resolutionNotes": "Issued boil advisory, replaced cracked CI joint near sewer crossing, flushed and passed turbidity test.", "turnaroundHours": 16, "feedbackRating": 5, "reopenCount": 0},
    {"id": "h-wt-2", "ticketId": "INC-HIST-4002", "title": "Underground water main burst leaking on street", "description": "Continuous clean water gushing out from broken pipe.", "categoryName": "Water Supply & Sanitation", "departmentName": "Water Supply Board", "ward": "Ward 15", "status": "RESOLVED", "priority": "HIGH", "latitude": 28.6761, "longitude": 77.2245, "resolutionNotes": "Isolated sluice valve V-9, installed stainless repair clamp on 150mm main, restored supply.", "turnaroundHours": 8, "feedbackRating": 5, "reopenCount": 0},
    {"id": "h-wt-3", "ticketId": "INC-HIST-4003", "title": "No morning water pressure in residential lane", "description": "Tail-end taps dry during morning pumping slot.", "categoryName": "Water Supply & Sanitation", "departmentName": "Water Supply Board", "ward": "Ward 15", "status": "CLOSED", "priority": "MEDIUM", "latitude": 28.6752, "longitude": 77.2254, "resolutionNotes": "Rebalanced partially jammed zonal isolation valve and verified pressure at tail-end tap.", "turnaroundHours": 15, "feedbackRating": 4, "reopenCount": 0},
    # Streetlight & Electrical (3)
    {"id": "h-el-1", "ticketId": "INC-HIST-5001", "title": "Whole street dark — 6 streetlights out", "description": "Complete blackout on feeder road near park since evening.", "categoryName": "Electricity & Streetlights", "departmentName": "Electrical Department", "ward": "Ward 08", "status": "RESOLVED", "priority": "HIGH", "latitude": 28.6498, "longitude": 77.1676, "resolutionNotes": "Reset tripped 3-phase MCB and replaced burnt timer contactor inside pillar box PB-4.", "turnaroundHours": 7, "feedbackRating": 5, "reopenCount": 0},
    {"id": "h-el-2", "ticketId": "INC-HIST-5002", "title": "Exposed sparking wire on electric pole", "description": "Dangerous live cable hanging low near hospital gate.", "categoryName": "Electricity & Streetlights", "departmentName": "Electrical Department", "ward": "Ward 01", "status": "RESOLVED", "priority": "CRITICAL", "latitude": 28.6320, "longitude": 77.2180, "resolutionNotes": "De-energized feeder immediately, re-insulated damaged splice with heat-shrink sleeve, verified earthing.", "turnaroundHours": 3, "feedbackRating": 5, "reopenCount": 0},
    {"id": "h-el-3", "ticketId": "INC-HIST-5003", "title": "Single LED streetlight flickering near crossing", "description": "Corner lamp post keeps turning off and on at night.", "categoryName": "Electricity & Streetlights", "departmentName": "Electrical Department", "ward": "Ward 08", "status": "CLOSED", "priority": "LOW", "latitude": 28.6492, "longitude": 77.1669, "resolutionNotes": "Replaced failing 60W LED driver module and tightened cutout fuse terminals.", "turnaroundHours": 26, "feedbackRating": 4, "reopenCount": 0},
    # Encroachment & Structural (3)
    {"id": "h-en-1", "ticketId": "INC-HIST-6001", "title": "Broken pedestrian railing on overpass", "description": "Cracked concrete parapet and bent metal rail risk falls.", "categoryName": "Urban Planning & Encroachment", "departmentName": "Public Works Department", "ward": "Ward 01", "status": "RESOLVED", "priority": "HIGH", "latitude": 28.6330, "longitude": 77.2158, "resolutionNotes": "Barricaded damaged bay, welded replacement railing panel, and grouted parapet crack.", "turnaroundHours": 30, "feedbackRating": 5, "reopenCount": 0},
    {"id": "h-en-2", "ticketId": "INC-HIST-6002", "title": "Illegal vendor stalls blocking entire footpath", "description": "Pedestrians forced onto busy road due to footpath encroachment.", "categoryName": "Urban Planning & Encroachment", "departmentName": "Urban Planning", "ward": "Ward 04", "status": "CLOSED", "priority": "MEDIUM", "latitude": 28.6515, "longitude": 77.1900, "resolutionNotes": "Issued 48h encroachment notice and cleared unauthorized frames from ROW boundary.", "turnaroundHours": 54, "feedbackRating": 4, "reopenCount": 0},
    {"id": "h-en-3", "ticketId": "INC-HIST-6003", "title": "Spalled boundary wall concrete shedding rubble", "description": "Cracked municipal park wall shedding plaster onto sidewalk.", "categoryName": "Urban Planning & Encroachment", "departmentName": "Public Works Department", "ward": "Ward 08", "status": "RESOLVED", "priority": "MEDIUM", "latitude": 28.6499, "longitude": 77.1680, "resolutionNotes": "Cordoned area, chipped loose spalled plaster, repaired rebar cover with structural mortar.", "turnaroundHours": 38, "feedbackRating": 4, "reopenCount": 0},
]

SYNTHETIC_QUERIES = [
    {
        "query": {"id": "q-1", "ticketId": "INC-Q-1", "title": "Naala block hone se sadak par paani bhar gaya hai", "description": "Baarish ke baad drain grate kachre se band hai aur sewage overflow ho raha hai.", "categoryName": "Water Supply & Sanitation", "latitude": 28.6442, "longitude": 77.2118},
        "expectedPlaybook": "drainage_flooding",
        "relevantTicketIds": ["INC-HIST-1001", "INC-HIST-1002", "INC-HIST-1003"],
    },
    {
        "query": {"id": "q-2", "ticketId": "INC-Q-2", "title": "School ke paas road par bahut bada pothole hai", "description": "Asphalt crater fills with rainwater right outside gate causing bike accidents.", "categoryName": "Roads & Infrastructure", "latitude": 28.6315, "longitude": 77.2167, "visionClasses": ["pothole"]},
        "expectedPlaybook": "road_pothole",
        "relevantTicketIds": ["INC-HIST-2001", "INC-HIST-2002", "INC-HIST-2003"],
    },
    {
        "query": {"id": "q-3", "ticketId": "INC-Q-3", "title": "Kachra pichle teen din se saaf nahi hua", "description": "Overflowing trash heap and rotting waste bags near market lane.", "categoryName": "Sanitation & Solid Waste", "latitude": 28.6512, "longitude": 77.1905, "visionClasses": ["garbage_accumulation"]},
        "expectedPlaybook": "garbage_sanitation",
        "relevantTicketIds": ["INC-HIST-3001", "INC-HIST-3002", "INC-HIST-3003"],
    },
    {
        "query": {"id": "q-4", "ticketId": "INC-Q-4", "title": "Drinking water tastes muddy with foul drain odor", "description": "Residents suspect sewage mixing into morning tap supply.", "categoryName": "Water Supply & Sanitation", "latitude": 28.6758, "longitude": 77.2248},
        "expectedPlaybook": "water_supply",
        "relevantTicketIds": ["INC-HIST-4001", "INC-HIST-4002", "INC-HIST-4003"],
    },
    {
        "query": {"id": "q-5", "ticketId": "INC-Q-5", "title": "Entire stretch dark with sparking wire on pole", "description": "Bijli ka taar khula latak raha hai aur sab street lights band hain.", "categoryName": "Electricity & Streetlights", "latitude": 28.6496, "longitude": 77.1674},
        "expectedPlaybook": "streetlight_electrical",
        "relevantTicketIds": ["INC-HIST-5001", "INC-HIST-5002", "INC-HIST-5003"],
    },
    {
        "query": {"id": "q-6", "ticketId": "INC-Q-6", "title": "Damaged footpath railing and concrete chunks falling", "description": "Cracked bridge wall and unauthorized stall blocking walking path.", "categoryName": "Urban Planning & Encroachment", "latitude": 28.6328, "longitude": 77.2160},
        "expectedPlaybook": "encroachment_structural",
        "relevantTicketIds": ["INC-HIST-6001", "INC-HIST-6002", "INC-HIST-6003"],
    },
]
