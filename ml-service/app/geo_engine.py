from __future__ import annotations

import math
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
from scipy.spatial import ConvexHull, QhullError
from sklearn.cluster import DBSCAN
from sklearn.metrics import davies_bouldin_score, silhouette_score

GEO_ENGINE_VERSION = "geo-dbscan-haversine-v1.0"
EARTH_RADIUS_M = 6_371_000.0
RESOLVED_STATUSES = {"RESOLVED", "CLOSED", "REJECTED", "DUPLICATE"}
CRITICAL_HIGH_PRIORITIES = {"CRITICAL", "HIGH"}
PRIORITY_WEIGHTS = {
    "CRITICAL": 4.0,
    "HIGH": 2.5,
    "MEDIUM": 1.5,
    "LOW": 1.0,
}


def is_valid_coordinate(lat: Any, lng: Any) -> bool:
    if not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)):
        return False
    if math.isnan(lat) or math.isnan(lng) or math.isinf(lat) or math.isinf(lng):
        return False
    if abs(lat) > 90.0 or abs(lng) > 180.0:
        return False
    if lat == 0.0 and lng == 0.0:
        return False
    return True


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlmb / 2.0) ** 2
    return EARTH_RADIUS_M * 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def haversine_distance_matrix(coords_rad: np.ndarray) -> np.ndarray:
    """Exact pairwise Haversine distances in meters for DBSCAN silhouette scoring."""
    lat = coords_rad[:, 0:1]
    lng = coords_rad[:, 1:2]
    dlat = lat - lat.T
    dlng = lng - lng.T
    a = np.sin(dlat / 2.0) ** 2 + np.cos(lat) * np.cos(lat.T) * (np.sin(dlng / 2.0) ** 2)
    a = np.clip(a, 0.0, 1.0)
    return EARTH_RADIUS_M * 2.0 * np.arctan2(np.sqrt(a), np.sqrt(1.0 - a))


def project_local_meters(latitudes: np.ndarray, longitudes: np.ndarray, ref_lat: float, ref_lng: float) -> np.ndarray:
    """Equirectangular local tangent projection in meters around reference point."""
    cos_lat = max(0.05, math.cos(math.radians(ref_lat)))
    dx = np.radians(longitudes - ref_lng) * EARTH_RADIUS_M * cos_lat
    dy = np.radians(latitudes - ref_lat) * EARTH_RADIUS_M
    return np.column_stack([dx, dy])


def _parse_iso_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        cleaned = value.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


def _compass_direction(dlat: float, dlng: float) -> str:
    if abs(dlat) < 1e-6 and abs(dlng) < 1e-6:
        return "stationary"
    angle = math.degrees(math.atan2(dlng, dlat)) % 360.0
    dirs = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"]
    idx = int((angle + 22.5) // 45.0) % 8
    return dirs[idx]


def _polygon_area_sq_km(xy_meters: np.ndarray) -> float:
    if len(xy_meters) < 3:
        return 0.002
    x = xy_meters[:, 0]
    y = xy_meters[:, 1]
    area_m2 = 0.5 * abs(float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))))
    return max(0.002, round(area_m2 / 1_000_000.0, 4))


def _build_hotspot_polygon(
    latitudes: np.ndarray,
    longitudes: np.ndarray,
    centroid_lat: float,
    centroid_lng: float,
    radius_meters: float,
) -> tuple[list[list[float]], float]:
    """Builds a buffered convex hull polygon [[lat, lng], ...] and area (sq km)."""
    cos_lat = max(0.05, math.cos(math.radians(centroid_lat)))
    xy = project_local_meters(latitudes, longitudes, centroid_lat, centroid_lng)

    # Deduplicate points within ~1 meter to avoid degenerate Qhull errors
    rounded = np.round(xy, 1)
    _, unique_idx = np.unique(rounded, axis=0, return_index=True)
    unique_xy = xy[np.sort(unique_idx)]

    if len(unique_xy) >= 3:
        try:
            hull = ConvexHull(unique_xy)
            hull_xy = unique_xy[hull.vertices]
            # Buffer each hull vertex outward by 35m so markers never sit directly on edge
            buffered_xy = []
            for vx, vy in hull_xy:
                norm = math.hypot(vx, vy)
                scale = (norm + 35.0) / norm if norm > 1e-6 else 1.0
                buffered_xy.append([vx * scale, vy * scale])
            buffered_arr = np.array(buffered_xy, dtype=float)
            area_sq_km = _polygon_area_sq_km(buffered_arr)
            polygon = [
                [
                    round(centroid_lat + math.degrees(pt[1] / EARTH_RADIUS_M), 6),
                    round(centroid_lng + math.degrees(pt[0] / (EARTH_RADIUS_M * cos_lat)), 6),
                ]
                for pt in buffered_arr
            ]
            return polygon, area_sq_km
        except QhullError:
            pass

    # Fallback symmetric 12-vertex ring for collinear or <3 unique points
    ring_radius_m = max(45.0, radius_meters + 25.0)
    polygon = []
    ring_xy = []
    for step in range(12):
        theta = (2.0 * math.pi * step) / 12.0
        px = ring_radius_m * math.cos(theta)
        py = ring_radius_m * math.sin(theta)
        ring_xy.append([px, py])
        polygon.append(
            [
                round(centroid_lat + math.degrees(py / EARTH_RADIUS_M), 6),
                round(centroid_lng + math.degrees(px / (EARTH_RADIUS_M * cos_lat)), 6),
            ]
        )
    return polygon, _polygon_area_sq_km(np.array(ring_xy, dtype=float))


class GeoSpatialEngine:
    """Real DBSCAN (Haversine) + Convex Hull + Spatio-Temporal Civic Intelligence Engine."""

    version = GEO_ENGINE_VERSION

    def analyze(
        self,
        records: list[dict[str, Any]],
        eps_meters: int = 450,
        min_samples: int = 3,
        lookback_days: int = 30,
        reference_now_iso: str | None = None,
    ) -> dict[str, Any]:
        started = time.perf_counter()

        now_dt = _parse_iso_dt(reference_now_iso) or datetime.now(timezone.utc)
        lookback_days = max(1, min(365, int(lookback_days)))
        half_window = timedelta(days=max(1, lookback_days) / 2.0)
        cutoff_dt = now_dt - half_window

        valid_items: list[dict[str, Any]] = []
        skipped_invalid = 0
        for row in records:
            lat = row.get("latitude")
            lng = row.get("longitude")
            if not is_valid_coordinate(lat, lng):
                skipped_invalid += 1
                continue
            dt = _parse_iso_dt(row.get("createdAt")) or now_dt
            valid_items.append(
                {
                    "id": str(row.get("id", "")),
                    "ticketId": str(row.get("ticketId", "")),
                    "latitude": float(lat),
                    "longitude": float(lng),
                    "ward": (str(row.get("ward") or "Unspecified").strip() or "Unspecified"),
                    "categoryName": str(row.get("categoryName") or "General").strip() or "General",
                    "departmentName": str(row.get("departmentName") or "Unassigned").strip() or "Unassigned",
                    "priority": str(row.get("priority") or "MEDIUM").upper(),
                    "status": str(row.get("status") or "SUBMITTED").upper(),
                    "createdAtDt": dt,
                    "createdAt": dt.isoformat(),
                    "isRecent": dt >= cutoff_dt,
                }
            )

        n_total = len(valid_items)
        eps_m = max(50, min(10_000, int(eps_meters)))
        min_pts = max(2, min(25, int(min_samples)))

        if n_total == 0:
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
            return {
                "algorithm": "DBSCAN_HAVERSINE",
                "modelVersion": self.version,
                "inferenceMs": elapsed_ms,
                "parameters": {
                    "epsMeters": eps_m,
                    "minSamples": min_pts,
                    "lookbackDays": lookback_days,
                    "cutoffIso": cutoff_dt.isoformat(),
                },
                "metrics": {
                    "totalGeotagged": 0,
                    "skippedInvalid": skipped_invalid,
                    "hotspotCount": 0,
                    "clusteredCount": 0,
                    "noiseCount": 0,
                    "noiseRatioPct": 0.0,
                    "silhouetteScore": None,
                    "daviesBouldinScore": None,
                    "averageDensityPerSqKm": 0.0,
                    "qualityNote": "No valid geotagged complaints found in the selected scope.",
                },
                "hotspots": [],
                "wards": [],
                "temporalBuckets": [],
                "pointAssignments": {},
            }

        coords_deg = np.array([[item["latitude"], item["longitude"]] for item in valid_items], dtype=float)
        coords_rad = np.radians(coords_deg)
        eps_rad = float(eps_m) / EARTH_RADIUS_M

        dbscan = DBSCAN(eps=eps_rad, min_samples=min_pts, metric="haversine", algorithm="ball_tree")
        labels = dbscan.fit_predict(coords_rad)

        unique_cluster_ids = sorted(int(c) for c in set(labels) if c >= 0)
        noise_count = int(np.sum(labels == -1))
        clustered_count = n_total - noise_count

        # Cluster quality evaluation on non-noise points (requires >= 2 clusters & > n_clusters points)
        silhouette: float | None = None
        davies_bouldin: float | None = None
        quality_note = ""

        if len(unique_cluster_ids) >= 2 and clustered_count > len(unique_cluster_ids):
            non_noise_mask = labels >= 0
            nn_labels = labels[non_noise_mask]
            nn_rad = coords_rad[non_noise_mask]
            nn_deg = coords_deg[non_noise_mask]
            try:
                dist_m = haversine_distance_matrix(nn_rad)
                silhouette = round(float(silhouette_score(dist_m, nn_labels, metric="precomputed")), 4)
            except Exception:
                silhouette = None
            try:
                mean_lat = float(np.mean(nn_deg[:, 0]))
                mean_lng = float(np.mean(nn_deg[:, 1]))
                xy_m = project_local_meters(nn_deg[:, 0], nn_deg[:, 1], mean_lat, mean_lng)
                davies_bouldin = round(float(davies_bouldin_score(xy_m, nn_labels)), 4)
            except Exception:
                davies_bouldin = None
            quality_note = (
                f"Evaluated {len(unique_cluster_ids)} Haversine clusters across {clustered_count} clustered "
                f"tickets ({noise_count} isolated spatial outliers)."
            )
        elif len(unique_cluster_ids) == 1:
            quality_note = (
                "Only 1 hotspot cluster formed; Silhouette and Davies-Bouldin indices require >= 2 distinct clusters."
            )
        else:
            quality_note = (
                f"No dense clusters met eps={eps_m}m and minSamples={min_pts}; try widening eps or lowering minSamples."
            )

        raw_clusters: list[dict[str, Any]] = []
        raw_point_cluster: dict[int, int] = {}

        for cid in unique_cluster_ids:
            indices = [idx for idx, lbl in enumerate(labels) if int(lbl) == cid]
            members = [valid_items[idx] for idx in indices]
            lats = np.array([m["latitude"] for m in members], dtype=float)
            lngs = np.array([m["longitude"] for m in members], dtype=float)
            centroid_lat = float(np.mean(lats))
            centroid_lng = float(np.mean(lngs))

            distances_from_centroid = [
                haversine_meters(centroid_lat, centroid_lng, m["latitude"], m["longitude"])
                for m in members
            ]
            radius_m = max(25.0, round(float(max(distances_from_centroid)), 1))
            hull_polygon, area_sq_km = _build_hotspot_polygon(
                lats, lngs, centroid_lat, centroid_lng, radius_m
            )

            count = len(members)
            density_per_sq_km = round(count / max(0.002, area_sq_km), 1)
            unresolved_count = sum(1 for m in members if m["status"] not in RESOLVED_STATUSES)
            critical_high_count = sum(1 for m in members if m["priority"] in CRITICAL_HIGH_PRIORITIES)
            severity_weight_sum = sum(PRIORITY_WEIGHTS.get(m["priority"], 1.5) for m in members)

            cat_counts = Counter(m["categoryName"] for m in members)
            dept_counts = Counter(m["departmentName"] for m in members)
            ward_counts = Counter(m["ward"] for m in members)
            dominant_category = cat_counts.most_common(1)[0][0]
            dominant_department = dept_counts.most_common(1)[0][0]
            dominant_ward = ward_counts.most_common(1)[0][0]

            recent_members = [m for m in members if m["isRecent"]]
            prior_members = [m for m in members if not m["isRecent"]]
            recent_count = len(recent_members)
            prior_count = len(prior_members)

            if prior_count > 0:
                growth_pct = round(((recent_count - prior_count) / prior_count) * 100.0, 1)
            elif recent_count > 0:
                growth_pct = 100.0
            else:
                growth_pct = 0.0

            if growth_pct >= 30.0 and (recent_count - prior_count) >= 2:
                trend_direction = "EMERGING"
            elif prior_count == 0 and recent_count >= min_pts:
                trend_direction = "EMERGING"
            elif growth_pct <= -20.0:
                trend_direction = "COOLING"
            else:
                trend_direction = "PERSISTENT"

            centroid_drift_m: float | None = None
            drift_direction: str | None = None
            if recent_count >= 1 and prior_count >= 1:
                p_lat = float(np.mean([m["latitude"] for m in prior_members]))
                p_lng = float(np.mean([m["longitude"] for m in prior_members]))
                r_lat = float(np.mean([m["latitude"] for m in recent_members]))
                r_lng = float(np.mean([m["longitude"] for m in recent_members]))
                centroid_drift_m = round(haversine_meters(p_lat, p_lng, r_lat, r_lng), 1)
                drift_direction = _compass_direction(r_lat - p_lat, r_lng - p_lng)

            raw_clusters.append(
                {
                    "_rawCid": cid,
                    "_indices": indices,
                    "complaintIds": [m["id"] for m in members],
                    "ticketIds": [m["ticketId"] for m in members][:12],
                    "ward": dominant_ward,
                    "label": f"{dominant_ward} · {dominant_category}",
                    "centroid": {
                        "latitude": round(centroid_lat, 6),
                        "longitude": round(centroid_lng, 6),
                    },
                    "radiusMeters": radius_m,
                    "areaSqKm": area_sq_km,
                    "complaintCount": count,
                    "densityPerSqKm": density_per_sq_km,
                    "criticalHighCount": critical_high_count,
                    "unresolvedCount": unresolved_count,
                    "dominantCategory": dominant_category,
                    "dominantDepartment": dominant_department,
                    "recentCount": recent_count,
                    "priorCount": prior_count,
                    "growthPct": growth_pct,
                    "trendDirection": trend_direction,
                    "centroidDriftMeters": centroid_drift_m,
                    "driftDirection": drift_direction,
                    "hullPolygon": hull_polygon,
                    "_severitySum": severity_weight_sum,
                }
            )

        # Normalize intensity score (0..100) across detected clusters + raw volume
        max_sev = max((c["_severitySum"] for c in raw_clusters), default=1.0)
        max_density = max((c["densityPerSqKm"] for c in raw_clusters), default=1.0)
        hotspots: list[dict[str, Any]] = []

        for c in raw_clusters:
            sev_norm = c["_severitySum"] / max(1.0, max_sev)
            dens_norm = math.log1p(c["densityPerSqKm"]) / max(1.0, math.log1p(max_density))
            unresolved_ratio = c["unresolvedCount"] / max(1, c["complaintCount"])
            trend_boost = 0.12 if c["trendDirection"] == "EMERGING" else (0.04 if c["trendDirection"] == "PERSISTENT" else 0.0)
            score = min(100.0, round((0.45 * sev_norm + 0.30 * dens_norm + 0.25 * unresolved_ratio + trend_boost) * 89.0, 1))

            reasons = [
                f"{c['complaintCount']} complaints clustered within {int(round(c['radiusMeters']))}m radius (~{c['densityPerSqKm']}/km²)",
                f"{c['unresolvedCount']} unresolved ({round(unresolved_ratio * 100)}%); {c['criticalHighCount']} Critical/High priority",
            ]
            if c["trendDirection"] == "EMERGING":
                reasons.append(f"Emerging spatial hotspot: {c['recentCount']} recent vs {c['priorCount']} prior ({c['growthPct']:+.1f}%)")
            elif c["trendDirection"] == "COOLING":
                reasons.append(f"Cooling activity: {c['recentCount']} recent vs {c['priorCount']} prior ({c['growthPct']:+.1f}%)")
            else:
                reasons.append(f"Persistent recurrence across recent ({c['recentCount']}) and prior ({c['priorCount']}) windows")
            if c["centroidDriftMeters"] is not None and c["centroidDriftMeters"] >= 30.0:
                reasons.append(f"Hotspot center drifted ~{int(round(c['centroidDriftMeters']))}m {c['driftDirection']}")

            hotspots.append(
                {
                    "_rawCid": c["_rawCid"],
                    "_indices": c["_indices"],
                    "clusterRank": 0,
                    "clusterId": f"HS-{c['_rawCid'] + 1}",
                    "label": c["label"],
                    "ward": c["ward"],
                    "centroid": c["centroid"],
                    "radiusMeters": c["radiusMeters"],
                    "areaSqKm": c["areaSqKm"],
                    "complaintCount": c["complaintCount"],
                    "densityPerSqKm": c["densityPerSqKm"],
                    "criticalHighCount": c["criticalHighCount"],
                    "unresolvedCount": c["unresolvedCount"],
                    "dominantCategory": c["dominantCategory"],
                    "dominantDepartment": c["dominantDepartment"],
                    "intensityScore": score,
                    "recentCount": c["recentCount"],
                    "priorCount": c["priorCount"],
                    "growthPct": c["growthPct"],
                    "trendDirection": c["trendDirection"],
                    "centroidDriftMeters": c["centroidDriftMeters"],
                    "driftDirection": c["driftDirection"],
                    "hullPolygon": c["hullPolygon"],
                    "reasons": reasons,
                    "complaintIds": c["complaintIds"],
                    "ticketIds": c["ticketIds"],
                }
            )

        hotspots.sort(key=lambda h: (h["intensityScore"], h["complaintCount"], h["criticalHighCount"]), reverse=True)
        point_assignments: dict[str, str | None] = {}
        for rank_idx, hs in enumerate(hotspots, start=1):
            hs["clusterRank"] = rank_idx
            hs["clusterId"] = f"HS-{rank_idx:02d}"
            for pt_idx in hs["_indices"]:
                raw_point_cluster[pt_idx] = rank_idx
                point_assignments[valid_items[pt_idx]["id"]] = hs["clusterId"]
            del hs["_rawCid"]
            del hs["_indices"]

        for idx, item in enumerate(valid_items):
            if item["id"] not in point_assignments:
                point_assignments[item["id"]] = None

        # Ward-Level Problem Analysis
        ward_groups: dict[str, list[tuple[int, dict[str, Any]]]] = defaultdict(list)
        for idx, item in enumerate(valid_items):
            ward_groups[item["ward"]].append((idx, item))

        wards_out: list[dict[str, Any]] = []
        for ward_name, rows in ward_groups.items():
            w_items = [r[1] for r in rows]
            w_count = len(w_items)
            w_unresolved = sum(1 for m in w_items if m["status"] not in RESOLVED_STATUSES)
            w_critical = sum(1 for m in w_items if m["priority"] in CRITICAL_HIGH_PRIORITIES)
            w_clustered = sum(1 for idx, _ in rows if int(labels[idx]) >= 0)
            w_recent = sum(1 for m in w_items if m["isRecent"])
            w_prior = w_count - w_recent
            if w_prior > 0:
                w_growth = round(((w_recent - w_prior) / w_prior) * 100.0, 1)
            elif w_recent > 0:
                w_growth = 100.0
            else:
                w_growth = 0.0

            w_lats = [m["latitude"] for m in w_items]
            w_lngs = [m["longitude"] for m in w_items]
            w_clat = float(np.mean(w_lats))
            w_clng = float(np.mean(w_lngs))
            w_spread = round(
                float(np.mean([haversine_meters(w_clat, w_clng, m["latitude"], m["longitude"]) for m in w_items])),
                1,
            )
            w_hotspot_ids = sorted(
                {point_assignments[m["id"]] for m in w_items if point_assignments.get(m["id"]) is not None}
            )
            w_top_cat = Counter(m["categoryName"] for m in w_items).most_common(1)[0][0]
            w_top_dept = Counter(m["departmentName"] for m in w_items).most_common(1)[0][0]

            wards_out.append(
                {
                    "ward": ward_name,
                    "complaintCount": w_count,
                    "unresolvedCount": w_unresolved,
                    "criticalHighCount": w_critical,
                    "clusteredCount": w_clustered,
                    "clusteredPct": round((w_clustered / max(1, w_count)) * 100.0, 1),
                    "hotspotCount": len(w_hotspot_ids),
                    "hotspotIds": w_hotspot_ids,
                    "recentCount": w_recent,
                    "priorCount": w_prior,
                    "growthPct": w_growth,
                    "spatialSpreadMeters": w_spread,
                    "dominantCategory": w_top_cat,
                    "dominantDepartment": w_top_dept,
                    "centroid": {"latitude": round(w_clat, 6), "longitude": round(w_clng, 6)},
                }
            )

        wards_out.sort(key=lambda w: (w["complaintCount"], w["unresolvedCount"]), reverse=True)

        # Temporal Trend Analysis across bucketed spans
        bucket_span_days = 1 if lookback_days <= 14 else max(2, math.ceil(lookback_days / 10))
        num_buckets = max(1, min(14, math.ceil(lookback_days / bucket_span_days)))
        window_start = now_dt - timedelta(days=lookback_days)
        temporal_buckets: list[dict[str, Any]] = []

        for b_idx in range(num_buckets):
            b_start = window_start + timedelta(days=b_idx * bucket_span_days)
            b_end = min(now_dt + timedelta(seconds=1), window_start + timedelta(days=(b_idx + 1) * bucket_span_days))
            b_rows = [
                (idx, valid_items[idx])
                for idx in range(n_total)
                if b_start <= valid_items[idx]["createdAtDt"] < b_end
            ]
            # Include boundary timestamps earlier than window_start in bucket 0 if needed
            if b_idx == 0:
                older = [
                    (idx, valid_items[idx])
                    for idx in range(n_total)
                    if valid_items[idx]["createdAtDt"] < b_start
                ]
                b_rows = older + b_rows

            b_clustered = sum(1 for idx, _ in b_rows if int(labels[idx]) >= 0)
            b_unresolved = sum(1 for _, m in b_rows if m["status"] not in RESOLVED_STATUSES)
            b_crit_high = sum(1 for _, m in b_rows if m["priority"] in CRITICAL_HIGH_PRIORITIES)
            b_active_clusters = len({int(labels[idx]) for idx, _ in b_rows if int(labels[idx]) >= 0})

            start_lbl = b_start.strftime("%b %d")
            end_lbl = (b_end - timedelta(seconds=1)).strftime("%b %d")
            label = start_lbl if bucket_span_days == 1 else f"{start_lbl}–{end_lbl}"
            temporal_buckets.append(
                {
                    "label": label,
                    "startIso": b_start.isoformat(),
                    "endIso": b_end.isoformat(),
                    "totalCount": len(b_rows),
                    "hotspotCount": b_clustered,
                    "unresolvedCount": b_unresolved,
                    "criticalHighCount": b_crit_high,
                    "activeClusters": b_active_clusters,
                }
            )

        avg_density = (
            round(float(np.mean([h["densityPerSqKm"] for h in hotspots])), 1)
            if hotspots
            else 0.0
        )

        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        return {
            "algorithm": "DBSCAN_HAVERSINE",
            "modelVersion": self.version,
            "inferenceMs": elapsed_ms,
            "parameters": {
                "epsMeters": eps_m,
                "minSamples": min_pts,
                "lookbackDays": lookback_days,
                "cutoffIso": cutoff_dt.isoformat(),
            },
            "metrics": {
                "totalGeotagged": n_total,
                "skippedInvalid": skipped_invalid,
                "hotspotCount": len(hotspots),
                "clusteredCount": clustered_count,
                "noiseCount": noise_count,
                "noiseRatioPct": round((noise_count / max(1, n_total)) * 100.0, 1),
                "silhouetteScore": silhouette,
                "daviesBouldinScore": davies_bouldin,
                "averageDensityPerSqKm": avg_density,
                "emergingHotspots": sum(1 for h in hotspots if h["trendDirection"] == "EMERGING"),
                "persistentHotspots": sum(1 for h in hotspots if h["trendDirection"] == "PERSISTENT"),
                "coolingHotspots": sum(1 for h in hotspots if h["trendDirection"] == "COOLING"),
                "qualityNote": quality_note,
            },
            "hotspots": hotspots,
            "wards": wards_out,
            "temporalBuckets": temporal_buckets,
            "pointAssignments": point_assignments,
        }
