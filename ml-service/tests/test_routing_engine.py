from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from app.routing_engine import ROUTING_DISCLAIMER, RouteOptimizationEngine
from data.routing_dataset import SYNTHETIC_ROUTES


def test_empty_and_single_stop_routes_handle_edge_cases():
    engine = RouteOptimizationEngine()
    empty = engine.optimize([])
    assert empty["ok"] is True
    assert empty["totalDistanceKm"] == 0.0
    assert empty["disclaimer"] == ROUTING_DISCLAIMER

    one = engine.optimize([{"id": "s1", "ticketId": "INC-1", "title": "Only", "latitude": 28.64, "longitude": 77.21}])
    assert one["ok"] is True
    assert len(one["stops"]) == 1
    assert one["stops"][0]["sequence"] == 1


def test_ortools_beats_zigzag_fifo_baseline_on_open_and_round_trip():
    engine = RouteOptimizationEngine()
    sc_open = SYNTHETIC_ROUTES[0]
    res_open = engine.optimize(
        sc_open["stops"],
        start_lat=sc_open["startLat"],
        start_lng=sc_open["startLng"],
        mode="distance",
        return_to_origin=False,
    )
    assert res_open["ok"] is True
    assert res_open["totalDistanceKm"] < res_open["baselineDistanceKm"]
    assert res_open["distanceReductionPct"] > 30.0
    assert len(res_open["stops"]) == len(sc_open["stops"])

    sc_rt = SYNTHETIC_ROUTES[1]
    res_rt = engine.optimize(
        sc_rt["stops"],
        start_lat=sc_rt["startLat"],
        start_lng=sc_rt["startLng"],
        mode="distance",
        return_to_origin=True,
    )
    assert res_rt["totalDistanceKm"] < res_rt["baselineDistanceKm"]
    assert res_rt["returnToOrigin"] is True


def test_clustered_ward_stops_flag_grouped_with_previous():
    engine = RouteOptimizationEngine()
    sc = SYNTHETIC_ROUTES[2]
    res = engine.optimize(sc["stops"], start_lat=sc["startLat"], start_lng=sc["startLng"])
    assert any(s.get("groupedWithPrevious") is True for s in res["stops"])
    assert len(res["distanceMatrixKm"]) == len(sc["stops"]) + 1


def test_fastapi_routing_endpoint():
    sc = SYNTHETIC_ROUTES[0]
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/routing/optimize",
            json={
                "stops": sc["stops"],
                "startLat": sc["startLat"],
                "startLng": sc["startLng"],
                "mode": "distance",
                "returnToOrigin": False,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["solverBackend"] == "python-ortools-routing"
        assert body["disclaimer"] == ROUTING_DISCLAIMER
        assert len(body["stops"]) == len(sc["stops"])
