"""Documented SYNTHETIC Urban Multi-Stop Route Benchmarks for Module 8 OR-Tools Routing."""

from __future__ import annotations

IS_SYNTHETIC = True
DATASET_NAME = "IntelliCivic Synthetic Multi-Stop Field Routing Benchmark (v1.0)"

SYNTHETIC_ROUTES = [
    {
        "name": "zigzag_8_stops_open",
        "mode": "distance",
        "returnToOrigin": False,
        "startLat": 28.6320,
        "startLng": 77.2165,
        "stops": [
            {"id": "r1-1", "ticketId": "INC-R1-1", "title": "Stop A", "priority": "MEDIUM", "latitude": 28.6750, "longitude": 77.2250},
            {"id": "r1-2", "ticketId": "INC-R1-2", "title": "Stop B", "priority": "HIGH", "latitude": 28.6100, "longitude": 77.1850},
            {"id": "r1-3", "ticketId": "INC-R1-3", "title": "Stop C", "priority": "LOW", "latitude": 28.6680, "longitude": 77.2210},
            {"id": "r1-4", "ticketId": "INC-R1-4", "title": "Stop D", "priority": "CRITICAL", "latitude": 28.6150, "longitude": 77.1900},
            {"id": "r1-5", "ticketId": "INC-R1-5", "title": "Stop E", "priority": "MEDIUM", "latitude": 28.6510, "longitude": 77.1910},
            {"id": "r1-6", "ticketId": "INC-R1-6", "title": "Stop F", "priority": "HIGH", "latitude": 28.6440, "longitude": 77.2120},
            {"id": "r1-7", "ticketId": "INC-R1-7", "title": "Stop G", "priority": "LOW", "latitude": 28.6120, "longitude": 77.2450},
            {"id": "r1-8", "ticketId": "INC-R1-8", "title": "Stop H", "priority": "MEDIUM", "latitude": 28.6495, "longitude": 77.1674},
        ],
    },
    {
        "name": "round_trip_depot_10_stops",
        "mode": "distance",
        "returnToOrigin": True,
        "startLat": 28.6350,
        "startLng": 77.2090,
        "stops": [
            {"id": "r2-1", "ticketId": "INC-R2-1", "title": "S1", "priority": "MEDIUM", "latitude": 28.681, "longitude": 77.232},
            {"id": "r2-2", "ticketId": "INC-R2-2", "title": "S2", "priority": "LOW", "latitude": 28.605, "longitude": 77.175},
            {"id": "r2-3", "ticketId": "INC-R2-3", "title": "S3", "priority": "HIGH", "latitude": 28.678, "longitude": 77.229},
            {"id": "r2-4", "ticketId": "INC-R2-4", "title": "S4", "priority": "MEDIUM", "latitude": 28.618, "longitude": 77.252},
            {"id": "r2-5", "ticketId": "INC-R2-5", "title": "S5", "priority": "CRITICAL", "latitude": 28.645, "longitude": 77.160},
            {"id": "r2-6", "ticketId": "INC-R2-6", "title": "S6", "priority": "MEDIUM", "latitude": 28.608, "longitude": 77.180},
            {"id": "r2-7", "ticketId": "INC-R2-7", "title": "S7", "priority": "LOW", "latitude": 28.660, "longitude": 77.255},
            {"id": "r2-8", "ticketId": "INC-R2-8", "title": "S8", "priority": "HIGH", "latitude": 28.642, "longitude": 77.165},
            {"id": "r2-9", "ticketId": "INC-R2-9", "title": "S9", "priority": "MEDIUM", "latitude": 28.622, "longitude": 77.248},
            {"id": "r2-10", "ticketId": "INC-R2-10", "title": "S10", "priority": "LOW", "latitude": 28.663, "longitude": 77.251},
        ],
    },
    {
        "name": "clustered_ward_corridor_6_stops",
        "mode": "distance",
        "returnToOrigin": False,
        "startLat": 28.6440,
        "startLng": 77.2115,
        "stops": [
            {"id": "r3-1", "ticketId": "INC-R3-1", "title": "C1", "priority": "MEDIUM", "latitude": 28.6620, "longitude": 77.2290},
            {"id": "r3-2", "ticketId": "INC-R3-2", "title": "C2", "priority": "HIGH", "latitude": 28.6443, "longitude": 77.2119},
            {"id": "r3-3", "ticketId": "INC-R3-3", "title": "C3", "priority": "LOW", "latitude": 28.6624, "longitude": 77.2294},
            {"id": "r3-4", "ticketId": "INC-R3-4", "title": "C4", "priority": "CRITICAL", "latitude": 28.6446, "longitude": 77.2121},
            {"id": "r3-5", "ticketId": "INC-R3-5", "title": "C5", "priority": "MEDIUM", "latitude": 28.6530, "longitude": 77.2205},
            {"id": "r3-6", "ticketId": "INC-R3-6", "title": "C6", "priority": "HIGH", "latitude": 28.6534, "longitude": 77.2209},
        ],
    },
    {
        "name": "priority_weighted_7_stops",
        "mode": "priority",
        "returnToOrigin": False,
        "startLat": 28.6300,
        "startLng": 77.2000,
        "stops": [
            {"id": "r4-1", "ticketId": "INC-R4-1", "title": "Low near", "priority": "LOW", "latitude": 28.6330, "longitude": 77.2020},
            {"id": "r4-2", "ticketId": "INC-R4-2", "title": "Crit far", "priority": "CRITICAL", "latitude": 28.6580, "longitude": 77.2150},
            {"id": "r4-3", "ticketId": "INC-R4-3", "title": "Low mid", "priority": "LOW", "latitude": 28.6400, "longitude": 77.1800},
            {"id": "r4-4", "ticketId": "INC-R4-4", "title": "High mid", "priority": "HIGH", "latitude": 28.6550, "longitude": 77.2120},
            {"id": "r4-5", "ticketId": "INC-R4-5", "title": "Med", "priority": "MEDIUM", "latitude": 28.6460, "longitude": 77.2050},
            {"id": "r4-6", "ticketId": "INC-R4-6", "title": "Crit near", "priority": "CRITICAL", "latitude": 28.6380, "longitude": 77.2040},
            {"id": "r4-7", "ticketId": "INC-R4-7", "title": "Low far", "priority": "LOW", "latitude": 28.6100, "longitude": 77.2400},
        ],
    },
]
