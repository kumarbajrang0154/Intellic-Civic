"""Google OR-Tools TSP / Open-Path Field Worker Route Optimization Engine (Module 8).

Uses `ortools.constraint_solver.pywrapcp.RoutingModel` with PATH_CHEAPEST_ARC +
GUIDED_LOCAL_SEARCH over an explicit Haversine * road-factor distance matrix.

Honesty guarantee:
- Distances and travel times are simulated estimates (Haversine * 1.32 road factor,
  ~22 km/h urban speed). No live traffic API is claimed or used.
"""

from __future__ import annotations

import math
import time
from typing import Any, Literal

from ortools.constraint_solver import pywrapcp, routing_enums_pb2

from app.duplicate_engine import haversine_distance_meters

ROUTING_ENGINE_VERSION = "m8-ortools-routing-v1.0"
ROAD_CIRCUITY_FACTOR = 1.32
AVG_URBAN_SPEED_KMPH = 22.0
GROUPING_RADIUS_METERS = 650.0
ROUTING_DISCLAIMER = (
    "Distances use Haversine straight-line estimates (×1.32 road factor) and simulated "
    "urban travel times (~22 km/h). No live traffic data is included."
)

PRIORITY_EARLY_BONUS: dict[str, int] = {
    "CRITICAL": 3,
    "HIGH": 2,
    "MEDIUM": 1,
    "LOW": 0,
}

PRIORITY_FACTOR: dict[str, float] = {
    "CRITICAL": 0.45,
    "HIGH": 0.72,
    "MEDIUM": 1.0,
    "LOW": 1.25,
}


def _valid_coord(lat: Any, lng: Any) -> bool:
    return (
        isinstance(lat, (int, float))
        and isinstance(lng, (int, float))
        and math.isfinite(lat)
        and math.isfinite(lng)
        and (lat != 0 or lng != 0)
        and -90 <= lat <= 90
        and -180 <= lng <= 180
    )


def _road_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> int:
    return int(round(haversine_distance_meters(lat1, lng1, lat2, lng2) * ROAD_CIRCUITY_FACTOR))


def _leg_minutes(leg_km: float) -> int:
    if leg_km <= 0.0:
        return 0
    return max(1, int(round((leg_km / AVG_URBAN_SPEED_KMPH) * 60.0)))


def _sequence_distance_meters(
    order: list[int],
    dist_matrix: list[list[int]],
    return_to_origin: bool,
) -> int:
    if len(order) < 2:
        return 0
    total = sum(dist_matrix[order[i]][order[i + 1]] for i in range(len(order) - 1))
    if return_to_origin:
        total += dist_matrix[order[-1]][order[0]]
    return total


def _nearest_neighbor_order(
    dist_matrix: list[list[int]],
    stop_priorities: list[str],
    mode: Literal["distance", "priority"],
    has_depot: bool,
) -> list[int]:
    n = len(dist_matrix)
    if n == 0:
        return []
    start = 0
    unvisited = set(range(1, n))
    order = [start]
    curr = start
    while unvisited:
        def score_fn(nxt: int) -> float:
            d = float(dist_matrix[curr][nxt])
            if mode == "priority":
                prio = stop_priorities[nxt] if nxt < len(stop_priorities) else "MEDIUM"
                return d * PRIORITY_FACTOR.get(prio, 1.0)
            return d

        best = min(unvisited, key=score_fn)
        order.append(best)
        unvisited.remove(best)
        curr = best
    # Keep depot index 0 at front for distance parity
    if has_depot and order[0] != 0:
        order.remove(0)
        order.insert(0, 0)
    return order


class RouteOptimizationEngine:
    """Google OR-Tools Guided Local Search TSP / Open-Path Route Optimizer."""

    version = ROUTING_ENGINE_VERSION

    def optimize(
        self,
        stops: list[dict[str, Any]],
        *,
        start_lat: float | None = None,
        start_lng: float | None = None,
        mode: Literal["distance", "priority"] = "distance",
        return_to_origin: bool = False,
        time_limit_seconds: float = 1.0,
    ) -> dict[str, Any]:
        started = time.perf_counter()

        mapped: list[dict[str, Any]] = []
        unmapped: list[dict[str, Any]] = []
        for s in stops:
            if _valid_coord(s.get("latitude"), s.get("longitude")):
                mapped.append(s)
            else:
                unmapped.append(s)

        has_explicit_origin = _valid_coord(start_lat, start_lng)
        if not mapped:
            return {
                "ok": True,
                "modelVersion": self.version,
                "solverBackend": "python-ortools-routing",
                "mode": mode,
                "returnToOrigin": return_to_origin,
                "disclaimer": ROUTING_DISCLAIMER,
                "origin": {"lat": float(start_lat), "lng": float(start_lng)} if has_explicit_origin else None,
                "totalStops": len(unmapped),
                "totalDistanceKm": 0.0,
                "estimatedTotalMinutes": 0,
                "baselineDistanceKm": 0.0,
                "baselineMinutes": 0,
                "nearestNeighborDistanceKm": 0.0,
                "distanceSavedKm": 0.0,
                "distanceReductionPct": 0.0,
                "stops": [],
                "unmappedStops": unmapped,
                "distanceMatrixKm": [],
                "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
            }

        # Build nodes: index 0 is explicit origin if supplied, else first stop
        nodes: list[tuple[float, float]] = []
        node_priorities: list[str] = []
        if has_explicit_origin:
            nodes.append((float(start_lat), float(start_lng)))
            node_priorities.append("DEPOT")
        for s in mapped:
            nodes.append((float(s["latitude"]), float(s["longitude"])))
            node_priorities.append(str(s.get("priority") or "MEDIUM").upper())

        n = len(nodes)
        # Symmetric real Haversine road-factor matrix (meters)
        dist_matrix = [[0] * n for _ in range(n)]
        for i in range(n):
            for j in range(i + 1, n):
                d = _road_meters(nodes[i][0], nodes[i][1], nodes[j][0], nodes[j][1])
                dist_matrix[i][j] = d
                dist_matrix[j][i] = d

        # FIFO baseline (input order) and Nearest-Neighbor heuristic baseline
        fifo_order = list(range(n))
        fifo_m = _sequence_distance_meters(fifo_order, dist_matrix, return_to_origin)
        nn_order = _nearest_neighbor_order(dist_matrix, node_priorities, mode, has_explicit_origin)
        nn_m = _sequence_distance_meters(nn_order, dist_matrix, return_to_origin)

        # Solve via Google OR-Tools RoutingModel
        if n <= 2:
            opt_order = list(range(n))
        else:
            # For open-path (non-round-trip), add dummy zero-cost sink so OR-Tools optimizes exact open TSP path!
            dummy_idx = n if not return_to_origin else None
            total_nodes = n + 1 if dummy_idx is not None else n
            if dummy_idx is not None:
                # Open-path routing: depot 0 -> visit all 1..n-1 -> dummy sink (zero cost back from any stop)
                manager = pywrapcp.RoutingIndexManager(total_nodes, 1, [0], [dummy_idx])
            else:
                manager = pywrapcp.RoutingIndexManager(total_nodes, 1, 0)

            routing = pywrapcp.RoutingModel(manager)

            def cost_callback(from_index: int, to_index: int) -> int:
                fn = manager.IndexToNode(from_index)
                tn = manager.IndexToNode(to_index)
                if dummy_idx is not None and (fn == dummy_idx or tn == dummy_idx):
                    return 0
                raw_d = dist_matrix[fn][tn]
                if mode == "priority":
                    # Encourage visiting high-urgency stops earlier while preserving short legs
                    prio = node_priorities[tn]
                    return max(1, int(round(raw_d * PRIORITY_FACTOR.get(prio, 1.0))))
                return raw_d

            transit_cb_idx = routing.RegisterTransitCallback(cost_callback)
            routing.SetArcCostEvaluatorOfAllVehicles(transit_cb_idx)

            search_params = pywrapcp.DefaultRoutingSearchParameters()
            search_params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
            search_params.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
            limit_ms = max(150, min(2000, int(round(time_limit_seconds * 1000))))
            search_params.time_limit.FromMilliseconds(limit_ms)

            solution = routing.SolveWithParameters(search_params)
            if solution:
                opt_order = []
                idx = routing.Start(0)
                while not routing.IsEnd(idx):
                    node = manager.IndexToNode(idx)
                    if dummy_idx is None or node != dummy_idx:
                        opt_order.append(node)
                    idx = solution.Value(routing.NextVar(idx))
            else:
                opt_order = nn_order

        # Build response stops (skip node 0 only if it was an explicit depot)
        origin_out = {"lat": nodes[0][0], "lng": nodes[0][1]}
        visit_nodes = [nd for nd in opt_order if not (has_explicit_origin and nd == 0)]

        planned_stops: list[dict[str, Any]] = []
        cum_km = 0.0
        total_minutes = 0
        prev_lat, prev_lng = nodes[0][0], nodes[0][1]

        for seq_idx, nd in enumerate(visit_nodes):
            stop_src = mapped[nd - 1] if has_explicit_origin else mapped[nd]
            leg_m = _road_meters(prev_lat, prev_lng, float(stop_src["latitude"]), float(stop_src["longitude"]))
            leg_km = round(leg_m / 1000.0, 2)
            cum_km = round(cum_km + leg_km, 2)
            leg_min = _leg_minutes(leg_km)
            total_minutes += leg_min

            # Detect nearby consecutive cluster grouping (<=650m from previous stop)
            nearby_prev = (
                seq_idx > 0
                and haversine_distance_meters(prev_lat, prev_lng, float(stop_src["latitude"]), float(stop_src["longitude"]))
                <= GROUPING_RADIUS_METERS
            )

            planned_stops.append(
                {
                    **stop_src,
                    "sequence": seq_idx + 1,
                    "legDistanceKm": leg_km,
                    "cumulativeDistanceKm": cum_km,
                    "estimatedTravelMinutes": leg_min,
                    "groupedWithPrevious": nearby_prev,
                }
            )
            prev_lat = float(stop_src["latitude"])
            prev_lng = float(stop_src["longitude"])

        if return_to_origin and planned_stops:
            ret_m = _road_meters(prev_lat, prev_lng, nodes[0][0], nodes[0][1])
            ret_km = round(ret_m / 1000.0, 2)
            cum_km = round(cum_km + ret_km, 2)
            total_minutes += _leg_minutes(ret_km)

        baseline_km = round(fifo_m / 1000.0, 2)
        nn_km = round(nn_m / 1000.0, 2)
        saved_km = round(baseline_km - cum_km, 2)
        reduction_pct = round((saved_km / baseline_km) * 100.0, 1) if baseline_km > 0 else 0.0
        baseline_min = _leg_minutes(baseline_km)

        # Cap exported matrix size cleanly at 12x12 for lightweight JSON
        matrix_km = [[round(val / 1000.0, 2) for val in row[:12]] for row in dist_matrix[:12]]

        return {
            "ok": True,
            "modelVersion": self.version,
            "solverBackend": "python-ortools-routing",
            "mode": mode,
            "returnToOrigin": return_to_origin,
            "disclaimer": ROUTING_DISCLAIMER,
            "origin": origin_out,
            "totalStops": len(planned_stops) + len(unmapped),
            "totalDistanceKm": cum_km,
            "estimatedTotalMinutes": total_minutes,
            "baselineDistanceKm": baseline_km,
            "baselineMinutes": baseline_min,
            "nearestNeighborDistanceKm": nn_km,
            "distanceSavedKm": saved_km,
            "distanceReductionPct": reduction_pct,
            "stops": planned_stops,
            "unmappedStops": unmapped,
            "distanceMatrixKm": matrix_km,
            "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
        }
