"""FastAPI Inference Service for IntelliCivic (Module 1 Triage + Module 2 Duplicate Detection)."""

from __future__ import annotations

import hmac
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.allocation_engine import ALLOCATION_ENGINE_VERSION, ResourceAllocationEngine
from app.duplicate_engine import DUPLICATE_ENGINE_VERSION, LOCAL_MODEL_DIR, SemanticDuplicateEngine
from app.geo_engine import GEO_ENGINE_VERSION, GeoSpatialEngine
from app.investigation_engine import INVESTIGATION_ENGINE_VERSION, InvestigationEngine
from app.predictor import CivicTriageEngine
from app.risk_engine import RISK_ENGINE_VERSION, PredictiveRiskEngine
from app.routing_engine import ROUTING_ENGINE_VERSION, RouteOptimizationEngine
from app.vision_engine import CV_MODEL_NAME, CV_MODEL_VERSION, CivicVisionEngine

REPORT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "evaluation_report.json"
DUP_REPORT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "duplicate_evaluation_report.json"
GEO_REPORT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "geo_evaluation_report.json"
CV_REPORT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "cv_evaluation_report.json"
INV_REPORT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "investigation_evaluation_report.json"
RISK_REPORT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "risk_evaluation_report.json"
ALLOC_REPORT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "allocation_evaluation_report.json"
ROUTING_REPORT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "routing_evaluation_report.json"

engine = CivicTriageEngine()
dup_engine = SemanticDuplicateEngine()
geo_engine = GeoSpatialEngine()
vision_engine = CivicVisionEngine()
inv_engine = InvestigationEngine(dup_engine)
risk_engine = PredictiveRiskEngine()
alloc_engine = ResourceAllocationEngine()
routing_engine = RouteOptimizationEngine()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if not engine.is_loaded and engine.artifact_path.exists():
        engine.load()
    if (LOCAL_MODEL_DIR / "modules.json").exists():
        if dup_engine.ensure_embedder(allow_remote_download=False):
            dup_engine.encode_texts(["warm up municipal pothole road"])
    yield


app = FastAPI(
    title="IntelliCivic ML Engine",
    version="1.0.0",
    description="Lightweight CPU Scikit-learn + Linear SHAP Civic Intelligence Microservice",
    lifespan=lifespan,
)


def verify_internal_secret(authorization: str | None = Header(default=None)) -> None:
    expected = os.environ.get("ML_SERVICE_SECRET", "").strip()
    if not expected:
        return
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing internal ML authorization token.",
        )
    token = authorization[7:].strip()
    if not hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal ML authorization token.",
        )


class AnalyzeRequest(BaseModel):
    title: str = Field(default="", max_length=300)
    description: str = Field(..., min_length=5, max_length=5000)
    language_hint: str | None = Field(default=None, max_length=16)


class DuplicateComplaintPayload(BaseModel):
    id: str | None = Field(default=None, max_length=128)
    ticketId: str | None = Field(default=None, max_length=128)
    title: str = Field(default="", max_length=300)
    description: str = Field(default="", max_length=5000)
    status: str | None = Field(default=None, max_length=64)
    categoryId: str | None = Field(default=None, max_length=128)
    category: str | None = Field(default=None, max_length=160)
    departmentId: str | None = Field(default=None, max_length=128)
    departmentName: str | None = Field(default=None, max_length=160)
    latitude: float | None = Field(default=None)
    longitude: float | None = Field(default=None)
    createdAt: str | None = Field(default=None, max_length=64)


class DuplicateScoreRequest(BaseModel):
    query: DuplicateComplaintPayload
    candidates: list[DuplicateComplaintPayload] = Field(default_factory=list, max_length=250)
    mode: Literal["text_only", "text_category", "text_category_geo", "text_category_geo_time"] = Field(
        default="text_category_geo_time"
    )
    threshold: float = Field(default=0.45, ge=0.0, le=1.0)
    limit: int = Field(default=10, ge=1, le=25)
    maxDistanceMeters: float = Field(default=1000.0, gt=0.0, le=50000.0)
    maxTemporalDays: float = Field(default=45.0, gt=0.0, le=3650.0)


class GeoRecordPayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=128)
    ticketId: str = Field(default="", max_length=128)
    latitude: float
    longitude: float
    ward: str | None = Field(default=None, max_length=160)
    categoryName: str | None = Field(default=None, max_length=160)
    departmentName: str | None = Field(default=None, max_length=160)
    priority: str | None = Field(default="MEDIUM", max_length=32)
    status: str | None = Field(default="SUBMITTED", max_length=32)
    createdAt: str | None = Field(default=None, max_length=64)


class GeoAnalyzeRequest(BaseModel):
    records: list[GeoRecordPayload] = Field(default_factory=list, max_length=2500)
    epsMeters: int = Field(default=450, ge=50, le=10000)
    minSamples: int = Field(default=3, ge=2, le=25)
    lookbackDays: int = Field(default=30, ge=1, le=365)
    referenceNowIso: str | None = Field(default=None, max_length=64)


class VisionAnalyzeRequest(BaseModel):
    imageSource: str = Field(..., min_length=5, max_length=12_000_000)
    confThreshold: float = Field(default=0.28, ge=0.05, le=0.95)
    complaintHint: str | None = Field(default=None, max_length=300)


class VisionBeforeAfterRequest(BaseModel):
    beforeImageSource: str = Field(..., min_length=5, max_length=12_000_000)
    afterImageSource: str = Field(..., min_length=5, max_length=12_000_000)
    confThreshold: float = Field(default=0.28, ge=0.05, le=0.95)


class InvestigationQueryPayload(BaseModel):
    id: str = Field(default="", max_length=128)
    ticketId: str = Field(default="", max_length=128)
    title: str = Field(default="", max_length=300)
    description: str = Field(default="", max_length=5000)
    categoryName: str | None = Field(default=None, max_length=160)
    departmentName: str | None = Field(default=None, max_length=160)
    ward: str | None = Field(default=None, max_length=160)
    priority: str | None = Field(default=None, max_length=32)
    latitude: float | None = Field(default=None)
    longitude: float | None = Field(default=None)
    createdAt: str | None = Field(default=None, max_length=64)
    visionClasses: list[str] = Field(default_factory=list, max_length=16)
    visionBlurry: bool = Field(default=False)
    visionPoorLighting: bool = Field(default=False)
    isInHotspot: bool = Field(default=False)
    hotspotLabel: str | None = Field(default=None, max_length=160)


class InvestigationCandidatePayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=128)
    ticketId: str = Field(default="", max_length=128)
    title: str = Field(default="", max_length=300)
    description: str = Field(default="", max_length=2500)
    status: str = Field(default="SUBMITTED", max_length=32)
    priority: str | None = Field(default=None, max_length=32)
    categoryName: str | None = Field(default=None, max_length=160)
    departmentName: str | None = Field(default=None, max_length=160)
    ward: str | None = Field(default=None, max_length=160)
    latitude: float | None = Field(default=None)
    longitude: float | None = Field(default=None)
    resolutionNotes: str | None = Field(default=None, max_length=2500)
    turnaroundHours: float | None = Field(default=None)
    feedbackRating: int | None = Field(default=None)
    reopenCount: int = Field(default=0)
    createdAt: str | None = Field(default=None, max_length=64)
    resolvedAt: str | None = Field(default=None, max_length=64)


class InvestigationAssistRequest(BaseModel):
    query: InvestigationQueryPayload
    candidates: list[InvestigationCandidatePayload] = Field(default_factory=list, max_length=300)
    maxCases: int = Field(default=6, ge=1, le=12)
    nearbyRadiusMeters: float = Field(default=1500.0, gt=0.0, le=20000.0)


class RiskRecordPayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=128)
    ward: str | None = Field(default=None, max_length=160)
    categoryName: str | None = Field(default=None, max_length=160)
    departmentName: str | None = Field(default=None, max_length=160)
    status: str | None = Field(default="SUBMITTED", max_length=32)
    priority: str | None = Field(default="MEDIUM", max_length=32)
    reopenCount: int = Field(default=0, ge=0)
    latitude: float | None = Field(default=None)
    longitude: float | None = Field(default=None)
    createdAt: str = Field(..., min_length=4, max_length=64)
    resolvedAt: str | None = Field(default=None, max_length=64)


class RiskHotspotPayload(BaseModel):
    label: str | None = Field(default=None, max_length=160)
    centroidLatitude: float
    centroidLongitude: float
    radiusMeters: float = Field(default=400.0, gt=0.0, le=20000.0)


class RiskAnalyzeRequest(BaseModel):
    records: list[RiskRecordPayload] = Field(default_factory=list, max_length=3000)
    hotspots: list[RiskHotspotPayload] = Field(default_factory=list, max_length=50)
    lookbackDays: int = Field(default=90, ge=14, le=365)
    horizonDays: int = Field(default=30, ge=7, le=90)
    referenceNowIso: str | None = Field(default=None, max_length=64)


class AllocationWorkerPayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=128)
    name: str = Field(..., min_length=1, max_length=160)
    role: str = Field(default="FIELD_WORKER", max_length=40)
    departmentId: str | None = Field(default=None, max_length=128)
    isAvailable: bool = Field(default=True)
    currentOpenLoad: int = Field(default=0, ge=0)
    lastLatitude: float | None = Field(default=None)
    lastLongitude: float | None = Field(default=None)
    skills: list[str] = Field(default_factory=list, max_length=16)


class AllocationTaskPayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=128)
    ticketId: str = Field(default="", max_length=128)
    title: str = Field(default="", max_length=300)
    priority: str | None = Field(default="MEDIUM", max_length=32)
    departmentId: str | None = Field(default=None, max_length=128)
    categoryName: str | None = Field(default=None, max_length=160)
    ward: str | None = Field(default=None, max_length=160)
    latitude: float | None = Field(default=None)
    longitude: float | None = Field(default=None)


class AllocationOptimizeRequest(BaseModel):
    workers: list[AllocationWorkerPayload] = Field(default_factory=list, max_length=150)
    tasks: list[AllocationTaskPayload] = Field(default_factory=list, max_length=150)
    maxTasksPerWorker: int = Field(default=6, ge=1, le=25)
    timeLimitSeconds: float = Field(default=1.5, ge=0.2, le=5.0)


class RouteStopPayload(BaseModel):
    id: str = Field(..., min_length=1, max_length=128)
    ticketId: str = Field(default="", max_length=128)
    title: str = Field(default="", max_length=300)
    titleEn: str | None = Field(default=None, max_length=300)
    status: str = Field(default="ASSIGNED", max_length=32)
    priority: str | None = Field(default="MEDIUM", max_length=32)
    address: str | None = Field(default=None, max_length=400)
    latitude: float | None = Field(default=None)
    longitude: float | None = Field(default=None)


class RouteOptimizeRequest(BaseModel):
    stops: list[RouteStopPayload] = Field(default_factory=list, max_length=40)
    startLat: float | None = Field(default=None, ge=-90, le=90)
    startLng: float | None = Field(default=None, ge=-180, le=180)
    mode: Literal["distance", "priority"] = Field(default="distance")
    returnToOrigin: bool = Field(default=False)
    timeLimitSeconds: float = Field(default=0.35, ge=0.15, le=2.0)


@app.get("/health")
def health_check() -> dict[str, Any]:
    return {
        "ok": engine.is_loaded,
        "service": "intellicivic-ml-engine",
        "model": engine.model_name,
        "version": engine.model_version,
        "duplicateVersion": DUPLICATE_ENGINE_VERSION,
        "duplicateBackend": dup_engine.backend_label,
        "duplicateEmbedderCached": (LOCAL_MODEL_DIR / "modules.json").exists(),
        "duplicateEmbedderLoaded": dup_engine.is_sentence_transformer_loaded,
        "geoVersion": GEO_ENGINE_VERSION,
        "visionVersion": CV_MODEL_VERSION,
        "visionWeightsCached": vision_engine.is_weights_cached,
        "visionModelLoaded": vision_engine.is_model_loaded,
        "investigationVersion": INVESTIGATION_ENGINE_VERSION,
        "riskVersion": RISK_ENGINE_VERSION,
        "allocationVersion": ALLOCATION_ENGINE_VERSION,
        "routingVersion": ROUTING_ENGINE_VERSION,
        "rssMb": engine.get_rss_mb(),
    }


@app.get("/api/v1/model-info", dependencies=[Depends(verify_internal_secret)])
def get_model_info() -> dict[str, Any]:
    report: dict[str, Any] | None = None
    dup_report: dict[str, Any] | None = None
    geo_report: dict[str, Any] | None = None
    cv_report: dict[str, Any] | None = None
    inv_report: dict[str, Any] | None = None
    risk_report: dict[str, Any] | None = None
    alloc_report: dict[str, Any] | None = None
    routing_report: dict[str, Any] | None = None
    if REPORT_PATH.exists():
        try:
            report = json.loads(REPORT_PATH.read_text(encoding="utf-8"))
        except Exception:
            report = None
    if DUP_REPORT_PATH.exists():
        try:
            dup_report = json.loads(DUP_REPORT_PATH.read_text(encoding="utf-8"))
        except Exception:
            dup_report = None
    if GEO_REPORT_PATH.exists():
        try:
            geo_report = json.loads(GEO_REPORT_PATH.read_text(encoding="utf-8"))
        except Exception:
            geo_report = None
    if CV_REPORT_PATH.exists():
        try:
            cv_report = json.loads(CV_REPORT_PATH.read_text(encoding="utf-8"))
        except Exception:
            cv_report = None
    if INV_REPORT_PATH.exists():
        try:
            inv_report = json.loads(INV_REPORT_PATH.read_text(encoding="utf-8"))
        except Exception:
            inv_report = None
    if RISK_REPORT_PATH.exists():
        try:
            risk_report = json.loads(RISK_REPORT_PATH.read_text(encoding="utf-8"))
        except Exception:
            risk_report = None
    if ALLOC_REPORT_PATH.exists():
        try:
            alloc_report = json.loads(ALLOC_REPORT_PATH.read_text(encoding="utf-8"))
        except Exception:
            alloc_report = None
    if ROUTING_REPORT_PATH.exists():
        try:
            routing_report = json.loads(ROUTING_REPORT_PATH.read_text(encoding="utf-8"))
        except Exception:
            routing_report = None

    return {
        "ok": engine.is_loaded,
        "modelName": engine.model_name,
        "modelVersion": engine.model_version,
        "duplicateVersion": DUPLICATE_ENGINE_VERSION,
        "duplicateBackend": dup_engine.backend_label,
        "geoVersion": GEO_ENGINE_VERSION,
        "visionModel": CV_MODEL_NAME,
        "visionVersion": CV_MODEL_VERSION,
        "investigationVersion": INVESTIGATION_ENGINE_VERSION,
        "riskVersion": RISK_ENGINE_VERSION,
        "allocationVersion": ALLOCATION_ENGINE_VERSION,
        "routingVersion": ROUTING_ENGINE_VERSION,
        "rssMb": engine.get_rss_mb(),
        "evaluation": report,
        "duplicateEvaluation": dup_report,
        "geoEvaluation": geo_report,
        "visionEvaluation": cv_report,
        "investigationEvaluation": inv_report,
        "riskEvaluation": risk_report,
        "allocationEvaluation": alloc_report,
        "routingEvaluation": routing_report,
    }


@app.post("/api/v1/triage/analyze", dependencies=[Depends(verify_internal_secret)])
def analyze_complaint(payload: AnalyzeRequest) -> dict[str, Any]:
    if not engine.is_loaded:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Trained ML artifact not found on disk.",
        )
    return engine.predict(
        title=payload.title,
        description=payload.description,
        language_hint=payload.language_hint,
    )


@app.post("/api/v1/duplicates/score", dependencies=[Depends(verify_internal_secret)])
def score_duplicates(payload: DuplicateScoreRequest) -> dict[str, Any]:
    return dup_engine.score_query_against_candidates(
        query=payload.query.model_dump(),
        candidates=[c.model_dump() for c in payload.candidates],
        mode=payload.mode,
        threshold=payload.threshold,
        limit=payload.limit,
        max_distance_meters=payload.maxDistanceMeters,
        max_temporal_days=payload.maxTemporalDays,
    )


@app.post("/api/v1/geo/analyze", dependencies=[Depends(verify_internal_secret)])
def analyze_geospatial(payload: GeoAnalyzeRequest) -> dict[str, Any]:
    return geo_engine.analyze(
        records=[r.model_dump() for r in payload.records],
        eps_meters=payload.epsMeters,
        min_samples=payload.minSamples,
        lookback_days=payload.lookbackDays,
        reference_now_iso=payload.referenceNowIso,
    )


@app.post("/api/v1/vision/analyze", dependencies=[Depends(verify_internal_secret)])
def analyze_vision_image(payload: VisionAnalyzeRequest) -> dict[str, Any]:
    return vision_engine.analyze_image(
        image_input=payload.imageSource,
        conf_threshold=payload.confThreshold,
        complaint_hint=payload.complaintHint,
    )


@app.post("/api/v1/vision/verify-before-after", dependencies=[Depends(verify_internal_secret)])
def verify_vision_before_after(payload: VisionBeforeAfterRequest) -> dict[str, Any]:
    return vision_engine.verify_before_after(
        before_image=payload.beforeImageSource,
        after_image=payload.afterImageSource,
        conf_threshold=payload.confThreshold,
    )


@app.post("/api/v1/investigation/assist", dependencies=[Depends(verify_internal_secret)])
def assist_investigation(payload: InvestigationAssistRequest) -> dict[str, Any]:
    return inv_engine.assist(
        query=payload.query.model_dump(),
        candidates=[c.model_dump() for c in payload.candidates],
        max_cases=payload.maxCases,
        nearby_radius_meters=payload.nearbyRadiusMeters,
    )


@app.post("/api/v1/risk/analyze", dependencies=[Depends(verify_internal_secret)])
def analyze_predictive_risk(payload: RiskAnalyzeRequest) -> dict[str, Any]:
    return risk_engine.analyze(
        records=[r.model_dump() for r in payload.records],
        hotspots=[h.model_dump() for h in payload.hotspots],
        lookback_days=payload.lookbackDays,
        horizon_days=payload.horizonDays,
        reference_now_iso=payload.referenceNowIso,
    )


@app.post("/api/v1/allocation/optimize", dependencies=[Depends(verify_internal_secret)])
def optimize_resource_allocation(payload: AllocationOptimizeRequest) -> dict[str, Any]:
    return alloc_engine.optimize(
        workers=[w.model_dump() for w in payload.workers],
        tasks=[t.model_dump() for t in payload.tasks],
        max_tasks_per_worker=payload.maxTasksPerWorker,
        time_limit_seconds=payload.timeLimitSeconds,
    )


@app.post("/api/v1/routing/optimize", dependencies=[Depends(verify_internal_secret)])
def optimize_field_route(payload: RouteOptimizeRequest) -> dict[str, Any]:
    return routing_engine.optimize(
        stops=[s.model_dump() for s in payload.stops],
        start_lat=payload.startLat,
        start_lng=payload.startLng,
        mode=payload.mode,
        return_to_origin=payload.returnToOrigin,
        time_limit_seconds=payload.timeLimitSeconds,
    )
