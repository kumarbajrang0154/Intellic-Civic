"""Explainable Predictive Civic Risk & Time-Series Intelligence Engine (Module 6).

Uses pandas, numpy, and scikit-learn (Ridge lag-feature regression) on CPU with
zero paid APIs and zero new dependencies.

Transparency guarantees:
- Always distinguishes complaint frequency / reporting surges from verified
  physical infrastructure failure.
- Reports explicit data confidence (`HIGH`, `MEDIUM`, `LOW_DATA`).
- Decomposes every 0-100 riskScore into 5 exact additive explainable factors.
"""

from __future__ import annotations

import math
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from app.duplicate_engine import haversine_distance_meters

RISK_ENGINE_VERSION = "m6-ridge-risk-v1.0"
RISK_DISCLAIMER = (
    "Complaint frequency, backlog pressure, and trend scores measure reporting "
    "patterns only; they do NOT directly prove physical infrastructure failure "
    "without field inspection."
)

CLOSED_STATUSES = {"RESOLVED", "CLOSED", "REJECTED", "DUPLICATE"}
RECURRING_RADIUS_METERS = 350.0


def _parse_iso(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return None
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def classify_risk_level(score: float) -> str:
    if score >= 72.0:
        return "CRITICAL"
    if score >= 52.0:
        return "HIGH"
    if score >= 32.0:
        return "ELEVATED"
    return "LOW"


def forecast_weekly_series(
    weekly_counts: list[int],
    horizon_days: int = 30,
) -> dict[str, Any]:
    """Forecast next-horizon complaint count from weekly buckets using Ridge lag regression."""
    horizon_weeks = max(1.0, float(horizon_days) / 7.0)
    arr = np.asarray(weekly_counts, dtype=float)
    n_weeks = len(arr)
    total = float(arr.sum()) if n_weeks > 0 else 0.0

    if n_weeks < 3 or total < 2.0:
        base_rate = float(arr.mean()) if n_weeks > 0 else 0.0
        est = max(0, int(round(base_rate * horizon_weeks)))
        spread = max(1, int(round(math.sqrt(max(est, 1)))))
        return {
            "modelUsed": "sparse-baseline",
            "forecastWeeklyRate": round(base_rate, 3),
            "forecastNextHorizon": est,
            "forecastLower": max(0, est - spread),
            "forecastUpper": est + spread,
            "predictedWeeks": [round(base_rate, 2) for _ in range(max(1, int(math.ceil(horizon_weeks))))],
            "residualStd": round(float(np.std(arr)) if n_weeks > 1 else 0.5, 3),
        }

    # Build supervised lag dataset: [lag1, lag2, rolling3_mean, time_idx] -> y
    X_rows: list[list[float]] = []
    y_rows: list[float] = []
    for t in range(3, n_weeks):
        lag1 = arr[t - 1]
        lag2 = arr[t - 2]
        roll3 = float(np.mean(arr[t - 3 : t]))
        X_rows.append([lag1, lag2, roll3, float(t) / float(max(n_weeks, 1))])
        y_rows.append(arr[t])

    steps_ahead = max(1, int(math.ceil(horizon_weeks)))

    if n_weeks >= 6 and len(X_rows) >= 4 and float(np.std(arr)) > 1e-6:
        X = np.asarray(X_rows, dtype=float)
        y = np.asarray(y_rows, dtype=float)
        model = Pipeline([
            ("scaler", StandardScaler()),
            ("ridge", Ridge(alpha=1.5)),
        ])
        model.fit(X, y)
        preds_in = np.clip(model.predict(X), 0.0, None)
        # Apply small-sample degrees-of-freedom inflation so prediction intervals stay honest
        raw_rmse = float(np.sqrt(np.mean((y - preds_in) ** 2)))
        poisson_floor = math.sqrt(max(float(np.mean(arr[-min(4, n_weeks) :])), 0.5))
        residual_std = max(raw_rmse * 1.3, poisson_floor * 0.85)

        # Iterative multi-step weekly forecast with soft non-explosive clamping
        history = list(arr)
        max_cap = max(float(arr.max()) * 2.2, float(arr.mean()) * 2.8, 3.0)
        pred_weeks: list[float] = []
        for s in range(steps_ahead):
            t_idx = n_weeks + s
            lag1 = history[-1]
            lag2 = history[-2]
            roll3 = float(np.mean(history[-3:]))
            raw_pred = float(model.predict([[lag1, lag2, roll3, float(t_idx) / float(max(n_weeks, 1))]])[0])
            # Blend 80% scaled Ridge + 20% rolling mean for CPU stability
            blended = 0.80 * max(0.0, raw_pred) + 0.20 * roll3
            clamped = min(max_cap, max(0.0, blended))
            pred_weeks.append(round(clamped, 3))
            history.append(clamped)
        model_used = "ridge-lag-trend"
    else:
        recent_slice = arr[-min(4, n_weeks) :]
        roll_mean = float(np.mean(recent_slice))
        prior_slice = arr[: max(1, n_weeks - len(recent_slice))]
        prior_mean = float(np.mean(prior_slice))
        slope = (roll_mean - prior_mean) * 0.3
        pred_weeks = [round(max(0.0, roll_mean + slope * (0.5 ** i)), 3) for i in range(steps_ahead)]
        residual_std = float(np.std(arr)) if n_weeks > 1 else 0.5
        model_used = "damped-moving-avg"

    # Fractional sum for exact horizon_days (e.g., 30d = 4.2857 weeks)
    full_weeks = int(math.floor(horizon_weeks))
    frac = horizon_weeks - full_weeks
    projected_exact = sum(pred_weeks[:full_weeks])
    if frac > 0 and len(pred_weeks) > full_weeks:
        projected_exact += pred_weeks[full_weeks] * frac
    est = max(0, int(round(projected_exact)))

    band = max(1.0, 1.28 * max(residual_std, 0.35) * math.sqrt(horizon_weeks))
    lower = max(0, int(math.floor(projected_exact - band)))
    upper = max(est, int(math.ceil(projected_exact + band)))

    return {
        "modelUsed": model_used,
        "forecastWeeklyRate": round(projected_exact / horizon_weeks, 3),
        "forecastNextHorizon": est,
        "forecastLower": lower,
        "forecastUpper": upper,
        "predictedWeeks": pred_weeks,
        "residualStd": round(residual_std, 3),
    }


def _compute_spatial_recurrence(
    coords: list[tuple[float, float]],
    radius_m: float = RECURRING_RADIUS_METERS,
) -> tuple[int, float]:
    """Return (recurring_pairs_count, fraction_of_points_with_repeat_neighbor)."""
    sample = coords[:150]
    n = len(sample)
    if n < 2:
        return 0, 0.0
    pairs = 0
    has_neighbor = [False] * n
    for i in range(n):
        lat1, lon1 = sample[i]
        for j in range(i + 1, n):
            lat2, lon2 = sample[j]
            if haversine_distance_meters(lat1, lon1, lat2, lon2) <= radius_m:
                pairs += 1
                has_neighbor[i] = True
                has_neighbor[j] = True
    ratio = sum(1 for flag in has_neighbor if flag) / float(n)
    return pairs, ratio


def _compute_cohort_risk(
    *,
    total: int,
    max_cohort_total: int,
    recent_count: int,
    prior_count: int,
    unresolved_count: int,
    reopened_count: int,
    critical_high_count: int,
    recurring_pairs: int,
    recurring_point_ratio: float,
    in_active_hotspot: bool,
    hotspot_label: str | None,
    n_weeks: int,
) -> dict[str, Any]:
    """Compute exact additive 0..100 riskScore across 5 explainable factors."""
    # 1. Historical Complaint Frequency (0..22), relative power-scaled against top cohort
    freq_ratio = min(1.0, total / float(max(max_cohort_total, 12)))
    freq_score = round(22.0 * (freq_ratio ** 0.9), 1)

    # 2. Recent Complaint Growth Momentum (0..24)
    baseline = max(prior_count, 1)
    growth_pct = round(((recent_count - prior_count) / baseline) * 100.0, 1)
    if recent_count == 0:
        growth_score = 0.0
    elif prior_count == 0:
        growth_score = round(min(24.0, 6.0 + recent_count * 4.5), 1)
    else:
        ratio = (recent_count - prior_count) / baseline
        growth_score = round(min(24.0, max(0.0, (ratio + 0.35) / 1.6) * 24.0), 1)

    # 3. Unresolved Backlog Pressure (0..22)
    open_ratio = unresolved_count / max(total, 1)
    backlog_score = round(min(22.0, min(12.0, unresolved_count * 0.65) + min(10.0, open_ratio * 10.0)), 1)

    # 4. Severity & Reopened Recurrence (0..18)
    sev_ratio = critical_high_count / max(total, 1)
    severity_score = round(min(18.0, min(11.0, sev_ratio * 11.0) + min(7.0, reopened_count * 1.4)), 1)

    # 5. Recurring Spatial-Temporal Pattern (0..14), normalized by cluster density to avoid n^2 saturation
    spatial_density_pts = min(10.0, (recurring_point_ratio ** 1.3) * 10.0) if recurring_pairs > 0 else 0.0
    spatial_score = round(min(14.0, spatial_density_pts + (4.0 if in_active_hotspot else 0.0)), 1)

    total_score = round(min(100.0, max(0.0, freq_score + growth_score + backlog_score + severity_score + spatial_score)), 1)
    risk_level = classify_risk_level(total_score)

    if total >= 8 and n_weeks >= 6:
        confidence = "HIGH"
    elif total >= 4:
        confidence = "MEDIUM"
    else:
        confidence = "LOW_DATA"

    if growth_pct >= 50.0 and recent_count >= 2:
        trend = "SURGING"
    elif growth_pct >= 15.0 and recent_count >= 2:
        trend = "RISING"
    elif growth_pct <= -20.0:
        trend = "DECLINING"
    else:
        trend = "STABLE"

    reasons: list[str] = []
    if trend in {"SURGING", "RISING"}:
        reasons.append(f"Increasing complaint frequency ({growth_pct:+.0f}% vs prior window: {prior_count} -> {recent_count}).")
    elif trend == "DECLINING":
        reasons.append(f"Recent reporting volume eased ({growth_pct:.0f}% vs prior window: {prior_count} -> {recent_count}).")
    if unresolved_count >= 2:
        reasons.append(f"{unresolved_count} unresolved complaint(s) remain open in backlog ({int(round(open_ratio * 100))}% open).")
    elif unresolved_count == 1:
        reasons.append("1 unresolved complaint currently open.")
    if recurring_pairs >= 1:
        reasons.append(f"{recurring_pairs} recurring complaint pair(s) within {int(RECURRING_RADIUS_METERS)}m indicate repeated local reporting.")
    if reopened_count >= 1:
        reasons.append(f"{reopened_count} previously reopened ticket(s) suggest possible incomplete repairs.")
    if critical_high_count >= 2:
        reasons.append(f"{critical_high_count} complaint(s) flagged CRITICAL or HIGH severity.")
    if in_active_hotspot:
        reasons.append(f"Overlaps active M3 DBSCAN hotspot ({hotspot_label or 'Clustered Zone'}).")
    if not reasons:
        reasons.append("Steady low-volume reporting pattern within normal baseline range.")

    factor_breakdown = [
        {"key": "frequency", "label": "Historical Frequency", "score": freq_score, "maxScore": 22.0, "detail": f"{total} total ticket(s)"},
        {"key": "growth", "label": "Recent Growth Momentum", "score": growth_score, "maxScore": 24.0, "detail": f"{prior_count} -> {recent_count} ({growth_pct:+.0f}%)"},
        {"key": "backlog", "label": "Unresolved Backlog", "score": backlog_score, "maxScore": 22.0, "detail": f"{unresolved_count} open ({int(round(open_ratio * 100))}%)"},
        {"key": "severity", "label": "Severity & Reopens", "score": severity_score, "maxScore": 18.0, "detail": f"{critical_high_count} high/crit, {reopened_count} reopened"},
        {"key": "spatial", "label": "Recurring Locations", "score": spatial_score, "maxScore": 14.0, "detail": f"{recurring_pairs} pair(s) ≤350m" + (" + hotspot" if in_active_hotspot else "")},
    ]

    return {
        "riskScore": total_score,
        "riskLevel": risk_level,
        "growthRatePct": growth_pct,
        "dominantTrend": trend,
        "confidenceLabel": confidence,
        "reasons": reasons,
        "factorBreakdown": factor_breakdown,
    }


class PredictiveRiskEngine:
    """CPU-friendly Predictive Civic Risk & Weekly Time-Series Forecasting Engine."""

    version = RISK_ENGINE_VERSION

    def analyze(
        self,
        records: list[dict[str, Any]],
        *,
        hotspots: list[dict[str, Any]] | None = None,
        lookback_days: int = 90,
        horizon_days: int = 30,
        reference_now_iso: str | None = None,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        ref_now = _parse_iso(reference_now_iso) or datetime.now(timezone.utc)
        lookback_days = max(14, min(365, int(lookback_days)))
        horizon_days = max(7, min(90, int(horizon_days)))

        window_start = ref_now - timedelta(days=lookback_days)
        compare_days = min(30, max(7, lookback_days // 2))
        recent_start = ref_now - timedelta(days=compare_days)
        prior_start = recent_start - timedelta(days=compare_days)

        n_weeks = max(2, int(math.ceil(lookback_days / 7.0)))
        week_starts = [
            ref_now - timedelta(days=7 * (n_weeks - i))
            for i in range(n_weeks)
        ]

        parsed_rows: list[dict[str, Any]] = []
        for rec in records:
            dt = _parse_iso(rec.get("createdAt"))
            if dt is None or dt < window_start or dt > ref_now + timedelta(days=1):
                continue
            ward = str(rec.get("ward") or "Unspecified").strip() or "Unspecified"
            category = str(rec.get("categoryName") or "Uncategorized").strip() or "Uncategorized"
            dept = str(rec.get("departmentName") or "General Triage").strip() or "General Triage"
            status = str(rec.get("status") or "SUBMITTED").upper()
            priority = str(rec.get("priority") or "MEDIUM").upper()
            reopen_count = max(0, int(rec.get("reopenCount") or 0))
            lat = rec.get("latitude")
            lng = rec.get("longitude")
            has_coords = (
                isinstance(lat, (int, float))
                and isinstance(lng, (int, float))
                and (lat != 0 or lng != 0)
            )
            days_ago = max(0.0, (ref_now - dt).total_seconds() / 86400.0)
            week_idx = n_weeks - 1 - int(min(n_weeks - 1, days_ago // 7.0))

            parsed_rows.append(
                {
                    "ward": ward,
                    "category": category,
                    "department": dept,
                    "status": status,
                    "priority": priority,
                    "is_open": status not in CLOSED_STATUSES,
                    "is_crit_high": priority in {"CRITICAL", "HIGH"},
                    "reopen_count": reopen_count,
                    "is_recent": dt >= recent_start,
                    "is_prior": prior_start <= dt < recent_start,
                    "week_idx": week_idx,
                    "lat": float(lat) if has_coords else None,
                    "lng": float(lng) if has_coords else None,
                }
            )

        if not parsed_rows:
            return {
                "ok": True,
                "modelVersion": self.version,
                "provider": "python-risk-ml",
                "disclaimer": RISK_DISCLAIMER,
                "lookbackDays": lookback_days,
                "horizonDays": horizon_days,
                "compareWindowDays": compare_days,
                "totalAnalyzed": 0,
                "cohortCount": 0,
                "criticalCount": 0,
                "highCount": 0,
                "elevatedCount": 0,
                "lowCount": 0,
                "recurringLocationCohorts": 0,
                "wardRisks": [],
                "categorySummary": [],
                "cityWeeklySeries": [
                    {"weekLabel": (ws + timedelta(days=7)).strftime("%Y-%m-%d"), "count": 0}
                    for ws in week_starts
                ],
                "cityForecast": forecast_weekly_series([0] * n_weeks, horizon_days=horizon_days),
                "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
            }

        df = pd.DataFrame(parsed_rows)
        grouped = list(df.groupby(["ward", "category"], sort=False))
        max_cohort_total = max(len(g) for _, g in grouped)
        hotspot_list = hotspots or []

        ward_risks: list[dict[str, Any]] = []
        for (ward, category), g in grouped:
            total = int(len(g))
            recent_cnt = int(g["is_recent"].sum())
            prior_cnt = int(g["is_prior"].sum())
            unresolved_cnt = int(g["is_open"].sum())
            reopened_cnt = int((g["reopen_count"] > 0).sum())
            crit_high_cnt = int(g["is_crit_high"].sum())
            dept_name = str(g["department"].mode().iloc[0]) if not g["department"].mode().empty else "General Triage"

            coords_df = g.dropna(subset=["lat", "lng"])
            coords = list(zip(coords_df["lat"].astype(float), coords_df["lng"].astype(float)))
            recurring_pairs, recurring_ratio = _compute_spatial_recurrence(coords)

            in_active_hotspot = False
            hotspot_label: str | None = None
            if coords and hotspot_list:
                c_lat = float(coords_df["lat"].mean())
                c_lng = float(coords_df["lng"].mean())
                for hs in hotspot_list:
                    hs_lat = hs.get("centroidLatitude")
                    hs_lng = hs.get("centroidLongitude")
                    hs_rad = max(float(hs.get("radiusMeters") or 300.0), 300.0)
                    if isinstance(hs_lat, (int, float)) and isinstance(hs_lng, (int, float)):
                        if haversine_distance_meters(c_lat, c_lng, float(hs_lat), float(hs_lng)) <= hs_rad:
                            in_active_hotspot = True
                            hotspot_label = str(hs.get("label") or "").strip() or None
                            break

            weekly_counts = [int((g["week_idx"] == i).sum()) for i in range(n_weeks)]
            fc = forecast_weekly_series(weekly_counts, horizon_days=horizon_days)
            risk_meta = _compute_cohort_risk(
                total=total,
                max_cohort_total=max_cohort_total,
                recent_count=recent_cnt,
                prior_count=prior_cnt,
                unresolved_count=unresolved_cnt,
                reopened_count=reopened_cnt,
                critical_high_count=crit_high_cnt,
                recurring_pairs=recurring_pairs,
                recurring_point_ratio=recurring_ratio,
                in_active_hotspot=in_active_hotspot,
                hotspot_label=hotspot_label,
                n_weeks=n_weeks,
            )

            weekly_series = [
                {"weekLabel": (week_starts[i] + timedelta(days=7)).strftime("%Y-%m-%d"), "count": weekly_counts[i]}
                for i in range(n_weeks)
            ]

            ward_risks.append(
                {
                    "ward": str(ward),
                    "category": str(category),
                    "departmentName": dept_name,
                    "riskScore": risk_meta["riskScore"],
                    "riskLevel": risk_meta["riskLevel"],
                    "dominantTrend": risk_meta["dominantTrend"],
                    "confidenceLabel": risk_meta["confidenceLabel"],
                    "totalComplaints": total,
                    "recentWindowCount": recent_cnt,
                    "priorWindowCount": prior_cnt,
                    "growthRatePct": risk_meta["growthRatePct"],
                    "unresolvedCount": unresolved_cnt,
                    "reopenedCount": reopened_cnt,
                    "criticalHighCount": crit_high_cnt,
                    "recurringProximityPairs": recurring_pairs,
                    "inActiveHotspot": in_active_hotspot,
                    "hotspotLabel": hotspot_label,
                    "forecastNextHorizon": fc["forecastNextHorizon"],
                    "forecastLower": fc["forecastLower"],
                    "forecastUpper": fc["forecastUpper"],
                    "forecastModel": fc["modelUsed"],
                    "reasons": risk_meta["reasons"],
                    "factorBreakdown": risk_meta["factorBreakdown"],
                    "weeklySeries": weekly_series,
                }
            )

        ward_risks.sort(
            key=lambda x: (x["riskScore"], x["forecastNextHorizon"], x["totalComplaints"]),
            reverse=True,
        )

        # Category roll-up
        category_summary: list[dict[str, Any]] = []
        for cat, cg in df.groupby("category", sort=False):
            c_rec = int(cg["is_recent"].sum())
            c_pri = int(cg["is_prior"].sum())
            c_weekly = [int((cg["week_idx"] == i).sum()) for i in range(n_weeks)]
            c_fc = forecast_weekly_series(c_weekly, horizon_days=horizon_days)
            c_growth = round(((c_rec - c_pri) / max(c_pri, 1)) * 100.0, 1)
            category_summary.append(
                {
                    "category": str(cat),
                    "total": int(len(cg)),
                    "unresolved": int(cg["is_open"].sum()),
                    "growthRatePct": c_growth,
                    "projectedNextHorizon": c_fc["forecastNextHorizon"],
                    "forecastLower": c_fc["forecastLower"],
                    "forecastUpper": c_fc["forecastUpper"],
                }
            )
        category_summary.sort(key=lambda x: (x["projectedNextHorizon"], x["total"]), reverse=True)

        city_weekly_counts = [int((df["week_idx"] == i).sum()) for i in range(n_weeks)]
        city_fc = forecast_weekly_series(city_weekly_counts, horizon_days=horizon_days)
        city_weekly_series = [
            {"weekLabel": (week_starts[i] + timedelta(days=7)).strftime("%Y-%m-%d"), "count": city_weekly_counts[i]}
            for i in range(n_weeks)
        ]

        return {
            "ok": True,
            "modelVersion": self.version,
            "provider": "python-risk-ml",
            "disclaimer": RISK_DISCLAIMER,
            "lookbackDays": lookback_days,
            "horizonDays": horizon_days,
            "compareWindowDays": compare_days,
            "totalAnalyzed": len(parsed_rows),
            "cohortCount": len(ward_risks),
            "criticalCount": sum(1 for w in ward_risks if w["riskLevel"] == "CRITICAL"),
            "highCount": sum(1 for w in ward_risks if w["riskLevel"] == "HIGH"),
            "elevatedCount": sum(1 for w in ward_risks if w["riskLevel"] == "ELEVATED"),
            "lowCount": sum(1 for w in ward_risks if w["riskLevel"] == "LOW"),
            "recurringLocationCohorts": sum(1 for w in ward_risks if w["recurringProximityPairs"] > 0),
            "wardRisks": ward_risks,
            "categorySummary": category_summary[:10],
            "cityWeeklySeries": city_weekly_series,
            "cityForecast": city_fc,
            "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
        }
