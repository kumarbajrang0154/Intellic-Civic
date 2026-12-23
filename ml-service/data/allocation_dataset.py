"""Documented SYNTHETIC Resource Allocation Scenarios for Module 7 OR-Tools Benchmarking."""

from __future__ import annotations

IS_SYNTHETIC = True
DATASET_NAME = "IntelliCivic Synthetic Multi-Crew Dispatch Scenarios (v1.0)"

SYNTHETIC_SCENARIOS = [
    {
        "name": "skewed_load_surge",
        "maxTasksPerWorker": 6,
        "workers": [
            {"id": "w1", "name": "Crew A", "departmentId": "d-drain", "isAvailable": True, "currentOpenLoad": 4, "lastLatitude": 28.644, "lastLongitude": 77.211, "skills": ["drainage", "water"]},
            {"id": "w2", "name": "Crew B", "departmentId": "d-drain", "isAvailable": True, "currentOpenLoad": 1, "lastLatitude": 28.651, "lastLongitude": 77.191, "skills": ["drainage"]},
            {"id": "w3", "name": "Crew C", "departmentId": "d-drain", "isAvailable": True, "currentOpenLoad": 0, "lastLatitude": 28.632, "lastLongitude": 77.217, "skills": ["sanitation"]},
            {"id": "w4", "name": "Crew D (Off)", "departmentId": "d-drain", "isAvailable": False, "currentOpenLoad": 0, "lastLatitude": 28.645, "lastLongitude": 77.212},
        ],
        "tasks": [
            {"id": "t1", "ticketId": "INC-S1-1", "title": "Choked drain near bus stand", "priority": "CRITICAL", "departmentId": "d-drain", "categoryName": "Drainage", "latitude": 28.6442, "longitude": 77.2115},
            {"id": "t2", "ticketId": "INC-S1-2", "title": "Overflowing culvert next lane", "priority": "HIGH", "departmentId": "d-drain", "categoryName": "Drainage", "latitude": 28.6445, "longitude": 77.2119},
            {"id": "t3", "ticketId": "INC-S1-3", "title": "Waterlogging school gate", "priority": "HIGH", "departmentId": "d-drain", "categoryName": "Drainage", "latitude": 28.6318, "longitude": 77.2168},
            {"id": "t4", "ticketId": "INC-S1-4", "title": "Slow sewer manhole", "priority": "MEDIUM", "departmentId": "d-drain", "categoryName": "Drainage", "latitude": 28.6514, "longitude": 77.1908},
            {"id": "t5", "ticketId": "INC-S1-5", "title": "Small gutter grate silt", "priority": "LOW", "departmentId": "d-drain", "categoryName": "Drainage", "latitude": 28.6516, "longitude": 77.1912},
            {"id": "t6", "ticketId": "INC-S1-6", "title": "Blocked park drain", "priority": "MEDIUM", "departmentId": "d-drain", "categoryName": "Drainage", "latitude": 28.6321, "longitude": 77.2172},
        ],
    },
    {
        "name": "tight_capacity_priority_defense",
        "maxTasksPerWorker": 3,
        "workers": [
            {"id": "w1", "name": "Road Crew 1", "departmentId": "d-road", "isAvailable": True, "currentOpenLoad": 2, "lastLatitude": 28.632, "lastLongitude": 77.217, "skills": ["roads"]},
            {"id": "w2", "name": "Road Crew 2", "departmentId": "d-road", "isAvailable": True, "currentOpenLoad": 1, "lastLatitude": 28.650, "lastLongitude": 77.190, "skills": ["roads"]},
        ],
        "tasks": [
            {"id": "t1", "ticketId": "INC-S2-1", "title": "Minor faded lane line", "priority": "LOW", "departmentId": "d-road", "categoryName": "Roads", "latitude": 28.651, "longitude": 77.191},
            {"id": "t2", "ticketId": "INC-S2-2", "title": "Cracked curb stone", "priority": "LOW", "departmentId": "d-road", "categoryName": "Roads", "latitude": 28.652, "longitude": 77.192},
            {"id": "t3", "ticketId": "INC-S2-3", "title": "Moderate asphalt rut", "priority": "MEDIUM", "departmentId": "d-road", "categoryName": "Roads", "latitude": 28.633, "longitude": 77.218},
            {"id": "t4", "ticketId": "INC-S2-4", "title": "Collapsed sinkhole on school road", "priority": "CRITICAL", "departmentId": "d-road", "categoryName": "Roads", "latitude": 28.6322, "longitude": 77.2173},
            {"id": "t5", "ticketId": "INC-S2-5", "title": "Deep pothole junction", "priority": "HIGH", "departmentId": "d-road", "categoryName": "Roads", "latitude": 28.6502, "longitude": 77.1903},
        ],
    },
    {
        "name": "multi_department_cross_ward",
        "maxTasksPerWorker": 5,
        "workers": [
            {"id": "w1", "name": "Drain 1", "departmentId": "d-drain", "isAvailable": True, "currentOpenLoad": 2, "lastLatitude": 28.644, "lastLongitude": 77.211},
            {"id": "w2", "name": "Drain 2", "departmentId": "d-drain", "isAvailable": True, "currentOpenLoad": 0, "lastLatitude": 28.675, "lastLongitude": 77.225},
            {"id": "w3", "name": "Elec 1", "departmentId": "d-elec", "isAvailable": True, "currentOpenLoad": 1, "lastLatitude": 28.649, "lastLongitude": 77.167},
            {"id": "w4", "name": "Elec 2", "departmentId": "d-elec", "isAvailable": True, "currentOpenLoad": 3, "lastLatitude": 28.632, "lastLongitude": 77.218},
        ],
        "tasks": [
            {"id": "t1", "ticketId": "INC-S3-1", "title": "Ward 12 drain block", "priority": "HIGH", "departmentId": "d-drain", "categoryName": "Drainage", "latitude": 28.6442, "longitude": 77.2114},
            {"id": "t2", "ticketId": "INC-S3-2", "title": "Ward 15 pipe burst", "priority": "CRITICAL", "departmentId": "d-drain", "categoryName": "Water Supply", "latitude": 28.6754, "longitude": 77.2248},
            {"id": "t3", "ticketId": "INC-S3-3", "title": "Ward 15 valve leak", "priority": "MEDIUM", "departmentId": "d-drain", "categoryName": "Water Supply", "latitude": 28.6757, "longitude": 77.2251},
            {"id": "t4", "ticketId": "INC-S3-4", "title": "Sparking live wire", "priority": "CRITICAL", "departmentId": "d-elec", "categoryName": "Electricity", "latitude": 28.6494, "longitude": 77.1675},
            {"id": "t5", "ticketId": "INC-S3-5", "title": "Dark park lamp", "priority": "LOW", "departmentId": "d-elec", "categoryName": "Electricity", "latitude": 28.6496, "longitude": 77.1677},
            {"id": "t6", "ticketId": "INC-S3-6", "title": "Flickering LED", "priority": "MEDIUM", "departmentId": "d-elec", "categoryName": "Electricity", "latitude": 28.6324, "longitude": 77.2182},
        ],
    },
    {
        "name": "ward_consolidation_cluster",
        "maxTasksPerWorker": 6,
        "workers": [
            {"id": "w1", "name": "Sanit 1", "departmentId": "d-san", "isAvailable": True, "currentOpenLoad": 0, "lastLatitude": 28.651, "lastLongitude": 77.190},
            {"id": "w2", "name": "Sanit 2", "departmentId": "d-san", "isAvailable": True, "currentOpenLoad": 0, "lastLatitude": 28.610, "lastLongitude": 77.245},
        ],
        "tasks": [
            {"id": "t1", "ticketId": "INC-S4-1", "title": "Bin overflow A", "priority": "HIGH", "departmentId": "d-san", "categoryName": "Sanitation", "latitude": 28.6512, "longitude": 77.1904},
            {"id": "t2", "ticketId": "INC-S4-2", "title": "Bin overflow B", "priority": "HIGH", "departmentId": "d-san", "categoryName": "Sanitation", "latitude": 28.6514, "longitude": 77.1906},
            {"id": "t3", "ticketId": "INC-S4-3", "title": "Far dump A", "priority": "MEDIUM", "departmentId": "d-san", "categoryName": "Sanitation", "latitude": 28.6103, "longitude": 77.2452},
            {"id": "t4", "ticketId": "INC-S4-4", "title": "Far dump B", "priority": "MEDIUM", "departmentId": "d-san", "categoryName": "Sanitation", "latitude": 28.6106, "longitude": 77.2455},
        ],
    },
]
