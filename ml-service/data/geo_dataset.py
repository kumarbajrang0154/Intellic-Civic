"""Documented SYNTHETIC Geo-Spatial Civic Benchmark for DBSCAN clustering evaluation.

Note: All records generated here are synthetic approximations anchored around an
urban municipal coordinate grid for deterministic algorithm evaluation only.
They do not represent real citizen complaints or historical municipal failure data.
"""

from __future__ import annotations

import math
import random
from datetime import datetime, timedelta, timezone
from typing import Any

IS_SYNTHETIC = True
DATASET_NAME = "IntelliCivic Synthetic Urban Spatial Benchmark (v1.0)"
REFERENCE_NOW = datetime(2026, 12, 18, 12, 0, 0, tzinfo=timezone.utc)
EARTH_RADIUS_M = 6_371_000.0


def _offset_lat_lng(lat: float, lng: float, north_m: float, east_m: float) -> tuple[float, float]:
    dlat = math.degrees(north_m / EARTH_RADIUS_M)
    dlng = math.degrees(east_m / (EARTH_RADIUS_M * math.cos(math.radians(lat))))
    return round(lat + dlat, 6), round(lng + dlng, 6)


def generate_synthetic_geo_benchmark(seed: int = 42) -> dict[str, Any]:
    rng = random.Random(seed)

    # 5 spatial civic hotspot prototypes + 9 isolated background outliers (noise = -1)
    hotspot_specs = [
        {
            "true_cluster": 0,
            "ward": "Ward 01 - Connaught Core",
            "center": (28.6315, 77.2167),
            "spread_m": 135.0,
            "recent_count": 9,
            "prior_count": 2,
            "drift_north_m": 75.0,
            "drift_east_m": 55.0,
            "category": "Road Damage & Potholes",
            "department": "Public Works Department",
            "priorities": ["CRITICAL", "HIGH", "HIGH", "MEDIUM"],
            "statuses": ["SUBMITTED", "UNDER_REVIEW", "IN_PROGRESS", "RESOLVED"],
            "expected_trend": "EMERGING",
        },
        {
            "true_cluster": 1,
            "ward": "Ward 12 - Paharganj",
            "center": (28.6442, 77.2118),
            "spread_m": 155.0,
            "recent_count": 5,
            "prior_count": 4,
            "drift_north_m": 10.0,
            "drift_east_m": -12.0,
            "category": "Drainage & Flooding",
            "department": "Stormwater & Drainage",
            "priorities": ["CRITICAL", "HIGH", "MEDIUM"],
            "statuses": ["IN_PROGRESS", "ASSIGNED", "SUBMITTED", "RESOLVED"],
            "expected_trend": "PERSISTENT",
        },
        {
            "true_cluster": 2,
            "ward": "Ward 04 - Karol Bagh",
            "center": (28.6512, 77.1905),
            "spread_m": 140.0,
            "recent_count": 7,
            "prior_count": 1,
            "drift_north_m": 40.0,
            "drift_east_m": 25.0,
            "category": "Garbage & Sanitation",
            "department": "Solid Waste Management",
            "priorities": ["HIGH", "MEDIUM", "MEDIUM"],
            "statuses": ["SUBMITTED", "UNDER_REVIEW", "SUBMITTED"],
            "expected_trend": "EMERGING",
        },
        {
            "true_cluster": 3,
            "ward": "Ward 08 - Patel Nagar",
            "center": (28.6496, 77.1674),
            "spread_m": 145.0,
            "recent_count": 1,
            "prior_count": 6,
            "drift_north_m": -5.0,
            "drift_east_m": 8.0,
            "category": "Street Lighting",
            "department": "Electrical & Lighting",
            "priorities": ["MEDIUM", "LOW", "HIGH"],
            "statuses": ["RESOLVED", "RESOLVED", "CLOSED", "IN_PROGRESS"],
            "expected_trend": "COOLING",
        },
        {
            "true_cluster": 4,
            "ward": "Ward 15 - Civil Lines",
            "center": (28.6758, 77.2248),
            "spread_m": 120.0,
            "recent_count": 3,
            "prior_count": 3,
            "drift_north_m": 15.0,
            "drift_east_m": -10.0,
            "category": "Water Supply Leakage",
            "department": "Water Supply Board",
            "priorities": ["HIGH", "CRITICAL", "MEDIUM"],
            "statuses": ["ASSIGNED", "IN_PROGRESS", "SUBMITTED", "RESOLVED"],
            "expected_trend": "PERSISTENT",
        },
    ]

    records: list[dict[str, Any]] = []
    ground_truth: list[int] = []
    idx_counter = 1

    for spec in hotspot_specs:
        base_lat, base_lng = spec["center"]
        spread = spec["spread_m"]

        # Prior half-window [16..29 days ago]
        for _ in range(spec["prior_count"]):
            north = rng.gauss(0.0, spread * 0.45)
            east = rng.gauss(0.0, spread * 0.45)
            lat, lng = _offset_lat_lng(base_lat, base_lng, north, east)
            days_ago = rng.uniform(16.0, 29.0)
            dt = REFERENCE_NOW - timedelta(days=days_ago)
            records.append(
                {
                    "id": f"syn-geo-{idx_counter:03d}",
                    "ticketId": f"GEO-SYN-{idx_counter:03d}",
                    "latitude": lat,
                    "longitude": lng,
                    "ward": spec["ward"],
                    "categoryName": spec["category"],
                    "departmentName": spec["department"],
                    "priority": rng.choice(spec["priorities"]),
                    "status": rng.choice(spec["statuses"]),
                    "createdAt": dt.isoformat(),
                }
            )
            ground_truth.append(spec["true_cluster"])
            idx_counter += 1

        # Recent half-window [0.5..14 days ago]
        for _ in range(spec["recent_count"]):
            north = spec["drift_north_m"] + rng.gauss(0.0, spread * 0.45)
            east = spec["drift_east_m"] + rng.gauss(0.0, spread * 0.45)
            lat, lng = _offset_lat_lng(base_lat, base_lng, north, east)
            days_ago = rng.uniform(0.5, 14.0)
            dt = REFERENCE_NOW - timedelta(days=days_ago)
            records.append(
                {
                    "id": f"syn-geo-{idx_counter:03d}",
                    "ticketId": f"GEO-SYN-{idx_counter:03d}",
                    "latitude": lat,
                    "longitude": lng,
                    "ward": spec["ward"],
                    "categoryName": spec["category"],
                    "departmentName": spec["department"],
                    "priority": rng.choice(spec["priorities"]),
                    "status": rng.choice(spec["statuses"]),
                    "createdAt": dt.isoformat(),
                }
            )
            ground_truth.append(spec["true_cluster"])
            idx_counter += 1

    # 9 isolated background spatial outliers strictly >1.5km from all cluster centers & each other
    outlier_offsets = [
        (28.5980, 77.1520, "Ward 19 - Delhi Cantt", "Street Lighting"),
        (28.7060, 77.1410, "Ward 22 - Pitampura", "Road Damage & Potholes"),
        (28.5820, 77.2610, "Ward 25 - Lajpat Nagar", "Garbage & Sanitation"),
        (28.6980, 77.2840, "Ward 28 - Shahdara", "Drainage & Flooding"),
        (28.5540, 77.1940, "Ward 31 - Hauz Khas", "Water Supply Leakage"),
        (28.7290, 77.2020, "Ward 34 - Model Town", "Road Damage & Potholes"),
        (28.6180, 77.3090, "Ward 37 - Mayur Vihar", "Garbage & Sanitation"),
        (28.6620, 77.1180, "Ward 40 - Rajouri Garden", "Street Lighting"),
        (28.5320, 77.2450, "Ward 42 - Kalkaji", "Drainage & Flooding"),
    ]
    for lat, lng, ward, cat in outlier_offsets:
        dt = REFERENCE_NOW - timedelta(days=rng.uniform(1.0, 28.0))
        records.append(
            {
                "id": f"syn-geo-{idx_counter:03d}",
                "ticketId": f"GEO-SYN-{idx_counter:03d}",
                "latitude": lat,
                "longitude": lng,
                "ward": ward,
                "categoryName": cat,
                "departmentName": "General Engineering",
                "priority": "MEDIUM",
                "status": "SUBMITTED",
                "createdAt": dt.isoformat(),
            }
        )
        ground_truth.append(-1)
        idx_counter += 1

    return {
        "isSynthetic": IS_SYNTHETIC,
        "datasetName": DATASET_NAME,
        "referenceNowIso": REFERENCE_NOW.isoformat(),
        "totalRecords": len(records),
        "trueClusterCount": len(hotspot_specs),
        "trueNoiseCount": len(outlier_offsets),
        "hotspotSpecs": [
            {"ward": s["ward"], "expectedTrend": s["expected_trend"]}
            for s in hotspot_specs
        ],
        "records": records,
        "groundTruthLabels": ground_truth,
    }
