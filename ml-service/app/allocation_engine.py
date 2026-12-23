"""Constraint-Based Intelligent Resource Allocation Engine using Google OR-Tools CP-SAT (Module 7).

Solves multi-complaint -> multi-worker assignment jointly under hard feasibility
constraints (department matching, worker availability, per-worker capacity caps)
while balancing workloads, prioritizing urgent complaints, minimizing Haversine
travel distance, and grouping nearby complaints onto the same field crew.

Human-in-the-loop guarantee:
- Produces RECOMMENDATIONS ONLY; authorized officers approve final assignments.
- Clearly labels estimated completion hours and distances as heuristic approximations
  (straight-line Haversine * road-factor, zero live traffic data).
"""

from __future__ import annotations

import math
import time
from typing import Any

from ortools.sat.python import cp_model

from app.duplicate_engine import haversine_distance_meters

ALLOCATION_ENGINE_VERSION = "m7-ortools-cpsat-v1.0"
ROAD_CIRCUITY_FACTOR = 1.32
AVG_URBAN_SPEED_KMPH = 22.0
GROUPING_RADIUS_METERS = 650.0

PRIORITY_WEIGHTS: dict[str, int] = {
    "CRITICAL": 4,
    "HIGH": 3,
    "MEDIUM": 2,
    "LOW": 1,
}

BASE_SERVICE_HOURS: dict[str, float] = {
    "CRITICAL": 3.0,
    "HIGH": 2.4,
    "MEDIUM": 1.8,
    "LOW": 1.2,
}

UNASSIGNED_PENALTY: dict[str, int] = {
    "CRITICAL": 12000,
    "HIGH": 6500,
    "MEDIUM": 3000,
    "LOW": 1500,
}


def _has_gps(lat: Any, lng: Any) -> bool:
    return (
        isinstance(lat, (int, float))
        and isinstance(lng, (int, float))
        and math.isfinite(lat)
        and math.isfinite(lng)
        and (lat != 0 or lng != 0)
        and -90 <= lat <= 90
        and -180 <= lng <= 180
    )


def _est_road_km(lat1: Any, lng1: Any, lat2: Any, lng2: Any) -> float | None:
    if not (_has_gps(lat1, lng1) and _has_gps(lat2, lng2)):
        return None
    straight_m = haversine_distance_meters(float(lat1), float(lng1), float(lat2), float(lng2))
    return round((straight_m / 1000.0) * ROAD_CIRCUITY_FACTOR, 2)


def _compute_nearby_groups(tasks: list[dict[str, Any]], radius_m: float = GROUPING_RADIUS_METERS) -> list[list[int]]:
    """Connected components of unassigned tasks within radius_m (same department)."""
    n = len(tasks)
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for i in range(n):
        ti = tasks[i]
        if not _has_gps(ti.get("latitude"), ti.get("longitude")):
            continue
        for j in range(i + 1, n):
            tj = tasks[j]
            if not _has_gps(tj.get("latitude"), tj.get("longitude")):
                continue
            if ti.get("departmentId") and tj.get("departmentId") and ti["departmentId"] != tj["departmentId"]:
                continue
            d = haversine_distance_meters(
                float(ti["latitude"]), float(ti["longitude"]), float(tj["latitude"]), float(tj["longitude"])
            )
            if d <= radius_m:
                union(i, j)

    comps: dict[int, list[int]] = {}
    for i in range(n):
        r = find(i)
        comps.setdefault(r, []).append(i)
    return [members for members in comps.values() if len(members) >= 2]


def _worker_eligible(worker: dict[str, Any], task: dict[str, Any]) -> tuple[bool, str | None]:
    if not worker.get("isAvailable", True):
        return False, "worker unavailable"
    t_dept = task.get("departmentId")
    w_dept = worker.get("departmentId")
    if t_dept and w_dept and t_dept != w_dept:
        return False, "different department"
    if t_dept and not w_dept:
        return False, "worker has no department"
    return True, None


def _skill_matches(worker: dict[str, Any], task: dict[str, Any]) -> bool:
    skills = [str(s).strip().lower() for s in (worker.get("skills") or []) if str(s).strip()]
    if not skills:
        return False
    cat = str(task.get("categoryName") or "").strip().lower()
    if not cat:
        return False
    return any(sk in cat or cat in sk for sk in skills)


def _evaluate_plan_metrics(
    workers: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    assignments: dict[int, int],
    max_tasks_per_worker: int,
) -> dict[str, Any]:
    loads = [max(0, int(w.get("currentOpenLoad") or 0)) for w in workers]
    total_dist_km = 0.0
    total_service_hrs = 0.0
    crit_total = sum(1 for t in tasks if str(t.get("priority") or "MEDIUM").upper() == "CRITICAL")
    crit_assigned = 0

    for t_idx, w_idx in assignments.items():
        task = tasks[t_idx]
        worker = workers[w_idx]
        loads[w_idx] += 1
        d_km = _est_road_km(worker.get("lastLatitude"), worker.get("lastLongitude"), task.get("latitude"), task.get("longitude"))
        eff_km = d_km if d_km is not None else 2.0
        total_dist_km += eff_km
        prio = str(task.get("priority") or "MEDIUM").upper()
        total_service_hrs += BASE_SERVICE_HOURS.get(prio, 1.8) + (eff_km / AVG_URBAN_SPEED_KMPH)
        if prio == "CRITICAL":
            crit_assigned += 1

    # Estimate makespan = max worker completion hours (queued open load proxy + newly assigned)
    worker_hours = [max(0, int(w.get("currentOpenLoad") or 0)) * 1.6 for w in workers]
    for t_idx, w_idx in assignments.items():
        task = tasks[t_idx]
        worker = workers[w_idx]
        d_km = _est_road_km(worker.get("lastLatitude"), worker.get("lastLongitude"), task.get("latitude"), task.get("longitude"))
        eff_km = d_km if d_km is not None else 2.0
        prio = str(task.get("priority") or "MEDIUM").upper()
        worker_hours[w_idx] += BASE_SERVICE_HOURS.get(prio, 1.8) + (eff_km / AVG_URBAN_SPEED_KMPH)

    spread = (max(loads) - min(loads)) if loads else 0
    # Count nearby pairs sharing same worker
    groups = _compute_nearby_groups(tasks)
    total_nearby_pairs = 0
    grouped_same_worker = 0
    for members in groups:
        for i in range(len(members)):
            for j in range(i + 1, len(members)):
                a, b = members[i], members[j]
                if a in assignments and b in assignments:
                    total_nearby_pairs += 1
                    if assignments[a] == assignments[b]:
                        grouped_same_worker += 1

    return {
        "assignedCount": len(assignments),
        "unassignedCount": len(tasks) - len(assignments),
        "spread": int(spread),
        "peakLoad": int(max(loads)) if loads else 0,
        "totalDistanceKm": round(total_dist_km, 2),
        "estCompletionHours": round(max(worker_hours), 2) if worker_hours else 0.0,
        "totalWorkHours": round(total_service_hrs, 2),
        "criticalAssignedPct": round((crit_assigned / crit_total) * 100.0, 1) if crit_total > 0 else 100.0,
        "nearbyGroupingPct": round((grouped_same_worker / total_nearby_pairs) * 100.0, 1) if total_nearby_pairs > 0 else 100.0,
        "maxTasksPerWorker": max_tasks_per_worker,
    }


def run_fifo_baseline(
    workers: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    max_tasks_per_worker: int,
) -> dict[int, int]:
    """Simple baseline: assign tasks in arrival order to the first available same-dept worker."""
    loads = [max(0, int(w.get("currentOpenLoad") or 0)) for w in workers]
    assigned: dict[int, int] = {}
    cursor = 0
    num_w = len(workers)
    if num_w == 0:
        return assigned

    for t_idx, task in enumerate(tasks):
        picked: int | None = None
        for offset in range(num_w):
            w_idx = (cursor + offset) % num_w
            ok, _ = _worker_eligible(workers[w_idx], task)
            if ok and loads[w_idx] < max_tasks_per_worker:
                picked = w_idx
                cursor = (w_idx + 1) % num_w
                break
        if picked is not None:
            assigned[t_idx] = picked
            loads[picked] += 1
    return assigned


class ResourceAllocationEngine:
    """Google OR-Tools CP-SAT Multi-Task Field Resource Allocation Optimizer."""

    version = ALLOCATION_ENGINE_VERSION

    def optimize(
        self,
        workers: list[dict[str, Any]],
        tasks: list[dict[str, Any]],
        *,
        max_tasks_per_worker: int = 6,
        time_limit_seconds: float = 1.5,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        max_tasks_per_worker = max(1, min(25, int(max_tasks_per_worker)))

        if not tasks or not workers:
            return {
                "ok": True,
                "modelVersion": self.version,
                "solverBackend": "python-ortools-cpsat",
                "solverStatus": "NO_INPUT",
                "feasible": len(tasks) == 0,
                "workerCount": len(workers),
                "taskCount": len(tasks),
                "assignedCount": 0,
                "unassignedCount": len(tasks),
                "maxTasksPerWorker": max_tasks_per_worker,
                "baselineMetrics": _evaluate_plan_metrics(workers, tasks, {}, max_tasks_per_worker),
                "optimizedMetrics": _evaluate_plan_metrics(workers, tasks, {}, max_tasks_per_worker),
                "recommendations": [],
                "workerSummary": [
                    {
                        "workerId": str(w.get("id") or ""),
                        "workerName": str(w.get("name") or ""),
                        "role": str(w.get("role") or "FIELD_WORKER"),
                        "departmentId": w.get("departmentId"),
                        "isAvailable": bool(w.get("isAvailable", True)),
                        "existingLoad": max(0, int(w.get("currentOpenLoad") or 0)),
                        "addedTasks": 0,
                        "projectedLoad": max(0, int(w.get("currentOpenLoad") or 0)),
                        "capacity": max_tasks_per_worker,
                        "utilizationPct": round(
                            (max(0, int(w.get("currentOpenLoad") or 0)) / max_tasks_per_worker) * 100.0, 1
                        ),
                    }
                    for w in workers
                ],
                "unassignedTasks": [
                    {
                        "complaintId": str(t.get("id") or ""),
                        "ticketId": str(t.get("ticketId") or ""),
                        "priority": str(t.get("priority") or "MEDIUM").upper(),
                        "categoryName": t.get("categoryName"),
                        "reason": "No available field workers in scope.",
                    }
                    for t in tasks
                ],
                "constraintsSummary": {
                    "departmentStrict": True,
                    "availabilityStrict": True,
                    "capacityPerWorker": max_tasks_per_worker,
                    "nearbyGroupingRadiusM": GROUPING_RADIUS_METERS,
                    "liveTrafficData": False,
                },
                "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
            }

        num_w = len(workers)
        num_t = len(tasks)
        base_loads = [max(0, int(w.get("currentOpenLoad") or 0)) for w in workers]
        avail_slots = [max(0, max_tasks_per_worker - base_loads[i]) for i in range(num_w)]

        # Pre-compute nearby task groups for joint crew consolidation
        nearby_groups = _compute_nearby_groups(tasks)
        group_id_for_task: dict[int, str] = {}
        nearby_pairs: list[tuple[int, int]] = []
        for g_idx, members in enumerate(nearby_groups):
            gid = f"GRP-{g_idx + 1:02d}"
            for m in members:
                group_id_for_task[m] = gid
            # Limit pairs per component for bounded solver size
            for i in range(len(members)):
                for j in range(i + 1, min(len(members), i + 4)):
                    nearby_pairs.append((members[i], members[j]))

        model = cp_model.CpModel()
        x: dict[tuple[int, int], cp_model.IntVar] = {}
        unassigned_vars: list[cp_model.IntVar] = []
        eligible_workers_for_task: list[list[int]] = [[] for _ in range(num_t)]

        for t_idx, task in enumerate(tasks):
            for w_idx, worker in enumerate(workers):
                ok, _ = _worker_eligible(worker, task)
                if ok and avail_slots[w_idx] > 0:
                    x[(t_idx, w_idx)] = model.NewBoolVar(f"x_{t_idx}_{w_idx}")
                    eligible_workers_for_task[t_idx].append(w_idx)

            u_var = model.NewBoolVar(f"u_{t_idx}")
            unassigned_vars.append(u_var)
            model.Add(sum(x[(t_idx, w_idx)] for w_idx in eligible_workers_for_task[t_idx]) + u_var == 1)

        # Worker load variables & convex load-balancing penalties
        load_vars: list[cp_model.IntVar] = []
        peak_load = model.NewIntVar(0, max(max_tasks_per_worker, max(base_loads) + 1), "peak_load")
        min_load = model.NewIntVar(0, max(max_tasks_per_worker, max(base_loads) + 1), "min_load")
        avail_worker_indices: list[int] = []

        objective_terms: list[Any] = []

        # 1. Unassigned penalty (weighted strongly by priority)
        for t_idx, task in enumerate(tasks):
            prio = str(task.get("priority") or "MEDIUM").upper()
            objective_terms.append(unassigned_vars[t_idx] * UNASSIGNED_PENALTY.get(prio, 3000))

        # 2. Capacity constraints + load balancing (makespan + spread + marginal quadratic cost)
        for w_idx, worker in enumerate(workers):
            assigned_to_w = [x[(t_idx, w_idx)] for t_idx in range(num_t) if (t_idx, w_idx) in x]
            model.Add(sum(assigned_to_w) <= avail_slots[w_idx])

            lv = model.NewIntVar(base_loads[w_idx], max(base_loads[w_idx], max_tasks_per_worker), f"load_{w_idx}")
            model.Add(lv == base_loads[w_idx] + sum(assigned_to_w))
            load_vars.append(lv)

            if worker.get("isAvailable", True):
                avail_worker_indices.append(w_idx)
                model.Add(peak_load >= lv)
                model.Add(min_load <= lv)

                # Linearized squared-load penalty (sum of excess threshold booleans weighted 2k+1)
                for k in range(base_loads[w_idx] + 1, max_tasks_per_worker + 1):
                    yk = model.NewBoolVar(f"yl_{w_idx}_{k}")
                    model.Add(lv >= k).OnlyEnforceIf(yk)
                    model.Add(lv <= k - 1).OnlyEnforceIf(yk.Not())
                    objective_terms.append(yk * (28 * k))

        if avail_worker_indices:
            spread_var = model.NewIntVar(0, max(max_tasks_per_worker, max(base_loads) + 1), "spread")
            model.Add(spread_var == peak_load - min_load)
            objective_terms.append(peak_load * 160)
            objective_terms.append(spread_var * 240)

        # 3. Distance cost & optional skill match bonus
        for (t_idx, w_idx), var in x.items():
            task = tasks[t_idx]
            worker = workers[w_idx]
            d_km = _est_road_km(
                worker.get("lastLatitude"),
                worker.get("lastLongitude"),
                task.get("latitude"),
                task.get("longitude"),
            )
            eff_km = d_km if d_km is not None else 2.5
            # Cap extreme outliers smoothly while still rewarding close crews
            dist_cost = int(round(min(eff_km, 25.0) * 32.0))
            skill_bonus = -90 if _skill_matches(worker, task) else 0
            objective_terms.append(var * (dist_cost + skill_bonus))

        # 4. Soft nearby-task consolidation bonus: reward assigning nearby pairs to SAME worker
        for a, b in nearby_pairs[:80]:
            shared_workers = [w for w in eligible_workers_for_task[a] if w in eligible_workers_for_task[b]]
            for w_idx in shared_workers:
                both = model.NewBoolVar(f"pair_{a}_{b}_{w_idx}")
                model.AddBoolAnd([x[(a, w_idx)], x[(b, w_idx)]]).OnlyEnforceIf(both)
                model.AddBoolOr([x[(a, w_idx)].Not(), x[(b, w_idx)].Not()]).OnlyEnforceIf(both.Not())
                objective_terms.append(both * -140)

        model.Minimize(sum(objective_terms))

        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = max(0.2, min(5.0, float(time_limit_seconds)))
        solver.parameters.num_search_workers = 1
        solver.parameters.random_seed = 42
        status = solver.Solve(model)
        status_name = solver.StatusName(status)

        opt_assignments: dict[int, int] = {}
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            for (t_idx, w_idx), var in x.items():
                if solver.Value(var) == 1:
                    opt_assignments[t_idx] = w_idx

        baseline_assignments = run_fifo_baseline(workers, tasks, max_tasks_per_worker)
        baseline_metrics = _evaluate_plan_metrics(workers, tasks, baseline_assignments, max_tasks_per_worker)
        optimized_metrics = _evaluate_plan_metrics(workers, tasks, opt_assignments, max_tasks_per_worker)

        added_counts = [0] * num_w
        recommendations: list[dict[str, Any]] = []
        unassigned_out: list[dict[str, Any]] = []

        for t_idx, task in enumerate(tasks):
            prio = str(task.get("priority") or "MEDIUM").upper()
            if t_idx in opt_assignments:
                w_idx = opt_assignments[t_idx]
                worker = workers[w_idx]
                added_counts[w_idx] += 1
                curr_load = base_loads[w_idx]
                proj_load = curr_load + added_counts[w_idx]
                d_km = _est_road_km(
                    worker.get("lastLatitude"),
                    worker.get("lastLongitude"),
                    task.get("latitude"),
                    task.get("longitude"),
                )
                eff_km = d_km if d_km is not None else 2.0
                est_hrs = round(BASE_SERVICE_HOURS.get(prio, 1.8) + eff_km / AVG_URBAN_SPEED_KMPH, 2)
                gid = group_id_for_task.get(t_idx)

                reasons: list[str] = [f"Balanced workload ({curr_load} -> {proj_load} of {max_tasks_per_worker} max)."]
                if d_km is not None:
                    reasons.append(f"Estimated {d_km:.2f} km from worker's latest active task.")
                else:
                    reasons.append("No active GPS anchor for worker (neutral travel cost).")
                if gid:
                    reasons.append(f"Part of nearby task cluster {gid} (≤{int(GROUPING_RADIUS_METERS)}m).")
                if _skill_matches(worker, task):
                    reasons.append("Matches worker specialization/skill tag.")

                recommendations.append(
                    {
                        "complaintId": str(task.get("id") or ""),
                        "ticketId": str(task.get("ticketId") or ""),
                        "title": str(task.get("title") or ""),
                        "priority": prio,
                        "priorityWeight": PRIORITY_WEIGHTS.get(prio, 2),
                        "categoryName": task.get("categoryName"),
                        "departmentId": task.get("departmentId"),
                        "ward": task.get("ward"),
                        "workerId": str(worker.get("id") or ""),
                        "workerName": str(worker.get("name") or ""),
                        "workerRole": str(worker.get("role") or "FIELD_WORKER"),
                        "currentLoad": curr_load,
                        "projectedLoad": proj_load,
                        "distanceKm": d_km,
                        "estimatedHours": est_hrs,
                        "clusterGroupId": gid,
                        "reasons": reasons,
                        "applied": False,
                        "appliedAt": None,
                    }
                )
            else:
                if not eligible_workers_for_task[t_idx]:
                    reason = "No available same-department worker with remaining capacity."
                else:
                    reason = "Capacity exhausted across eligible department workers (lower priority deferred)."
                unassigned_out.append(
                    {
                        "complaintId": str(task.get("id") or ""),
                        "ticketId": str(task.get("ticketId") or ""),
                        "priority": prio,
                        "categoryName": task.get("categoryName"),
                        "reason": reason,
                    }
                )

        recommendations.sort(key=lambda r: (-r["priorityWeight"], r["workerName"], r["ticketId"]))

        worker_summary = [
            {
                "workerId": str(w.get("id") or ""),
                "workerName": str(w.get("name") or ""),
                "role": str(w.get("role") or "FIELD_WORKER"),
                "departmentId": w.get("departmentId"),
                "isAvailable": bool(w.get("isAvailable", True)),
                "existingLoad": base_loads[i],
                "addedTasks": added_counts[i],
                "projectedLoad": base_loads[i] + added_counts[i],
                "capacity": max_tasks_per_worker,
                "utilizationPct": round(((base_loads[i] + added_counts[i]) / max_tasks_per_worker) * 100.0, 1),
            }
            for i, w in enumerate(workers)
        ]

        return {
            "ok": True,
            "modelVersion": self.version,
            "solverBackend": "python-ortools-cpsat",
            "solverStatus": status_name,
            "feasible": len(unassigned_out) == 0,
            "workerCount": num_w,
            "taskCount": num_t,
            "assignedCount": len(recommendations),
            "unassignedCount": len(unassigned_out),
            "maxTasksPerWorker": max_tasks_per_worker,
            "baselineMetrics": baseline_metrics,
            "optimizedMetrics": optimized_metrics,
            "recommendations": recommendations,
            "workerSummary": worker_summary,
            "unassignedTasks": unassigned_out,
            "constraintsSummary": {
                "departmentStrict": True,
                "availabilityStrict": True,
                "capacityPerWorker": max_tasks_per_worker,
                "nearbyGroupingRadiusM": GROUPING_RADIUS_METERS,
                "liveTrafficData": False,
            },
            "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
        }
