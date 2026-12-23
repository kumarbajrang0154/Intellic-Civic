from __future__ import annotations

from fastapi.testclient import TestClient

from app.allocation_engine import ResourceAllocationEngine
from app.main import app
from data.allocation_dataset import SYNTHETIC_SCENARIOS


def test_empty_workers_reports_honest_infeasible():
    engine = ResourceAllocationEngine()
    res = engine.optimize([], SYNTHETIC_SCENARIOS[0]["tasks"])
    assert res["ok"] is True
    assert res["feasible"] is False
    assert res["assignedCount"] == 0
    assert res["unassignedCount"] == len(SYNTHETIC_SCENARIOS[0]["tasks"])


def test_cpsat_respects_availability_department_and_balances_skewed_load():
    sc = SYNTHETIC_SCENARIOS[0]
    engine = ResourceAllocationEngine()
    res = engine.optimize(sc["workers"], sc["tasks"], max_tasks_per_worker=6)
    assert res["ok"] is True
    assert res["solverStatus"] in {"OPTIMAL", "FEASIBLE"}
    assert res["feasible"] is True
    assert res["assignedCount"] == len(sc["tasks"])
    # Unavailable worker w4 must never receive a task
    assert all(r["workerId"] != "w4" for r in res["recommendations"])
    # Peak load spread should be better than or equal to naive FIFO baseline
    assert res["optimizedMetrics"]["spread"] <= res["baselineMetrics"]["spread"]


def test_tight_capacity_defends_critical_and_high_tasks_first():
    sc = SYNTHETIC_SCENARIOS[1]
    engine = ResourceAllocationEngine()
    res = engine.optimize(sc["workers"], sc["tasks"], max_tasks_per_worker=3)
    assert res["ok"] is True
    assert res["feasible"] is False
    assert res["assignedCount"] == 3  # Only 1 + 2 open slots left
    assert res["unassignedCount"] == 2
    assigned_priorities = {r["priority"] for r in res["recommendations"]}
    assert "CRITICAL" in assigned_priorities
    assert "HIGH" in assigned_priorities
    assert "MEDIUM" in assigned_priorities
    assert all(u["priority"] == "LOW" for u in res["unassignedTasks"])


def test_fastapi_allocation_endpoint_enforces_multi_department_hard_constraint():
    sc = SYNTHETIC_SCENARIOS[2]
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/allocation/optimize",
            json={
                "workers": sc["workers"],
                "tasks": sc["tasks"],
                "maxTasksPerWorker": sc["maxTasksPerWorker"],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["ok"] is True
        assert body["feasible"] is True
        worker_dept = {w["id"]: w["departmentId"] for w in sc["workers"]}
        for rec in body["recommendations"]:
            assert worker_dept[rec["workerId"]] == rec["departmentId"]
