# Phase 2 System Architecture

## 1. Architectural Strategy (8 GB RAM & Zero-Paid-API Constraints)
IntelliCivic preserves the **monolithic Next.js 14.2.15 App Router + Neon PostgreSQL + Prisma 5.22.0** application as the system of record, authentication boundary, RBAC layer, and UI portal host. Legacy `_deprecated/api/` and `_deprecated/ai-service/` remain retired.

On a host with **`7.0 GiB` total RAM (`~3.0 GiB` available under dev tooling)** and zero mandatory paid API keys:
- **CPU-Friendly FastAPI ML Service (`ml-service/`):** Runs `scikit-learn` TF-IDF (`word (1,2)` + `char_wb (3,5)`) + `LogisticRegression` classification, deterministic priority/hazard signal rules, structured summarization, Hinglish/Hindi/Tamil language detection + canonical normalization, and exact Linear SHAP token attributions in **`213.5 MB` RSS** and **`~1–18 ms`** CPU latency (`722.28 KB` serialized `.joblib` bundle).
- **Resilient Graceful Degradation:** [ai-intelligence-service.ts](file:///home/bajrangkumarchaurasiya/Regular/Coding/smart-city-intelligence-platform/src/services/ai-intelligence-service.ts) calls `ml-service/` (`ML_SERVICE_URL`), enriches non-English tickets via optional Gemini -> Groq translation failover (`ai-provider.ts`), falls back cleanly to LLM routing or a deterministic TypeScript Hinglish/hazard analyzer if `ml-service/` is offline, and preserves the explicit `mockAiProvider === 'fallback'` hook.

---

## 2. Module 1 Runtime Data Flow

```text
Citizen Complaint Submission / Staff Re-Analysis Request
        │
        ▼
Next.js API (/api/complaints | /api/complaints/[id]/reanalyze)
        │
        ├─► Python FastAPI ML Service (`ml-service/`, Bearer ML_SERVICE_SECRET)
        │     ├─ Language Detector (Unicode scripts + Hinglish/Tanglish markers)
        │     ├─ Category & Dept Classifier (Word+Char TF-IDF + LogisticRegression)
        │     ├─ Priority Predictor (ML probabilities + Hazard Signal Rules)
        │     ├─ Linear SHAP Attribution (coef * (x - mean_x), max_abs_diff = 0.0)
        │     └─ Extractive + Signal-Aware Complaint Summary
        │
        ├─► Optional LLM Failover (Gemini 3.1 Flash Lite -> Groq Qwen 3.8 27B)
        │     └─ English translation (`titleEn` / `descriptionEn`) & `/translate`
        │
        └─► Neon PostgreSQL via Prisma (`Complaint`, `AiPrediction`, `AiPredictionHistory`, `AuditLog`)
              ├─ Real serialized fields via `formatComplaint()` (zero synthetic mocks)
              └─ Human confirmation, override, or rejection persisted in `AiPredictionHistory`
```


---

## 3. Module 2 Runtime Data Flow (Semantic Duplicate Detection & Clustering)

```text
Citizen Pre-Submit (/api/complaints/check-duplicate) OR Staff Duplicate Scan (/api/admin/complaints/[id]/duplicates)
        │
        ▼
Next.js Semantic Duplicate Service (`src/services/semantic-duplicate-service.ts`)
        │
        ├─► Python FastAPI ML Service (`/api/v1/duplicates/score`, Bearer ML_SERVICE_SECRET)
        │     ├─ Sentence-Transformer (`all-MiniLM-L6-v2` local cache, LRU 512) + `normalize_civic_text`
        │     ├─ Category Match (`categoryId` primary, category name secondary) & Dept Match
        │     ├─ Haversine Geo Proximity (`<= 1000m` Gaussian kernel, hard gate > radius)
        │     ├─ Temporal Half-Life Decay (14-day half-life, stale > 45d decay gate)
        │     └─ Connected-Component Incident Cluster Centroids & Explainable Reasons/Cautions
        │
        ├─► TypeScript Graceful Fallback (`scoreCandidatesWithTsFallback`)
        │     └─ Hinglish/Tanglish canonical expansion + overlap/Dice + Category + Geo + Time gates
        │
        └─► Neon PostgreSQL via Prisma (`DuplicateMatch`, `ComplaintCluster`, `AuditLog`)
              ├─ Preserves individual citizen complaints (`LINK_RELATED` / `Submit & Link`)
              └─ Officer/Head/Admin Review (`CONFIRMED_DUPLICATE`, `LINKED_RELATED`, `DISMISSED`)
```


---

## 4. Module 3 Runtime Data Flow (Geo-Spatial Civic Intelligence)

```text
Admin (/admin/analytics/geo) or Dept Head (/dept-head/geo) Dashboard
        │  [GET live scan | POST snapshot persist]
        ▼
Next.js API (/api/admin/gis/intelligence — RBAC + Dept Head Locking + Zero Citizen PII)
        │
        ├─► Python FastAPI ML Service (/api/v1/geo/analyze, Bearer ML_SERVICE_SECRET)
        │     ├─ Scikit-learn DBSCAN (metric='haversine', algorithm='ball_tree')
        │     ├─ SciPy ConvexHull Buffered Polygons + Tangent-Plane Area Density
        │     ├─ Cluster Quality (Haversine Silhouette & Davies-Bouldin Index)
        │     ├─ Spatial-Temporal Drift (Recent vs Prior half-window growth & centroid shift)
        │     └─ Ward-Level Problem Breakdown + Multi-Bucket Temporal Series
        │
        ├─► TypeScript Graceful Fallback (runTsDbscanFallback)
        │     └─ Pure-TS Haversine DBSCAN, Monotonic-Chain Convex Hull, Silhouette, & Ward Aggregator
        │
        └─► Neon PostgreSQL via Prisma (`ComplaintLocation.ward`, `GeoHotspotSnapshot`, `AuditLog`)
              └─ Interactive Multi-Layer Leaflet Map (Pins, Density Heatmap, Convex-Hull Hotspots, All Layers)
```


---

## 5. Module 4 Runtime Data Flow (AI Computer Vision & Evidence Assistance)

```text
Citizen Pre-Submit (/api/vision/analyze) OR Staff/Citizen Detail (/api/complaints/[id]/vision | /verify-before-after)
        │
        ▼
Next.js Vision Service (`src/services/vision-intelligence-service.ts` & `before-after-verification-service.ts`)
        │
        ├─► Python FastAPI CV Service (/api/v1/vision/analyze | /api/v1/vision/verify-before-after)
        │     ├─ SSRF-Guarded Image Decoder (Base64 data URIs <=8 MB & public HTTPS/HTTP only)
        │     ├─ Lazy-Loaded Transfer-Learned YOLOv8n (`civic_yolov8n.pt`, 6.16 MB, imgsz=256)
        │     │     └─ Strictly 3 Classes: `pothole`, `garbage_accumulation`, `infrastructure_damage`
        │     ├─ OpenCV Quality Diagnostics (Laplacian Sharpness, Luminance, Resolution, Hints)
        │     └─ OpenCV+YOLO Before/After Repair Engine (SSIM, HSV Hist Corr, p99 Diff, Hazard Reduction)
        │
        ├─► Honest Offline Degraded State (`ts-fallback-unverified` -> status `UNVERIFIED_OFFLINE`)
        │     └─ Zero fabricated detections; falls back to Gemini/heuristic only on before/after URLs
        │
        └─► Neon PostgreSQL via Prisma (`ImageVisionAnalysis`, `AiPrediction`, `AuditLog`)
              └─ UI Bounding-Box Overlays + OpenCV Quality + Repair Verification Badges
```


---

## 6. Module 5 Runtime Data Flow (AI Investigation & Decision Support Assistant)

```text
Staff Complaint Detail (/admin/complaints/[id] | /dept-head/complaints/[id] | /officer/complaints/[id])
        │  [GET latest brief | POST generate | PATCH checklist & officer review]
        ▼
Next.js API (/api/complaints/[id]/investigation — Strict Staff RBAC, Zero Citizen/Field-Worker Access)
        │
        ├─► Split Anonymized Neon DB Context Queries (Zero Citizen PII)
        │     ├─ Up to 120 RESOLVED/CLOSED cases (`resolvedAt DESC NULLS LAST`)
        │     ├─ Up to 100 active/other recent tickets (nearby coordination)
        │     ├─ Live Department workload aggregate (`open`, `resolved`, `reopened`, `avgTurnaroundHours`)
        │     ├─ M3 `GeoHotspotSnapshot` proximity match (`<= max(radiusMeters, 300m)`)
        │     └─ M4 `ImageVisionAnalysis` context (`visionClasses`, `isBlurry`, `isPoorLighting`)
        │
        ├─► Python FastAPI RAG Engine (/api/v1/investigation/assist, Bearer ML_SERVICE_SECRET)
        │     ├─ Reuses M2 `all-MiniLM-L6-v2` embeddings (0 MB extra model RAM) + M1 `normalize_civic_text`
        │     ├─ Multi-signal ranker: `0.72 * semantic + categoryBoost(0.16) + geoBoost(0.14) + qualityAdj(+0.08/+0.04/-0.06)`
        │     ├─ 7 domain playbooks + dynamic context checklist (`ctx-hotspot`, `ctx-cv-quality`, `ctx-cv-verify`, `ctx-nearby`, `ctx-reopen`)
        │     └─ Citation grounding verifier (`allCitedTicketsValid`) & explicit `confirmed: false` (`POSSIBLE (UNCONFIRMED)`)
        │
        ├─► Pure TypeScript Fallback (`runTsInvestigationFallback`)
        │     └─ Mirrors playbooks, multi-signal retrieval, checklist rules, and zero-fabrication guarantees
        │
        └─► Neon PostgreSQL via Prisma (`InvestigationBrief`, `AuditLog`)
              └─ Officer retains final confirmed root cause, review decision (`ACCEPTED`/`MODIFIED`/`REJECTED`), and 1–5 helpfulness rating
```


---

## 7. Module 6 Runtime Data Flow (Predictive Civic Risk Intelligence)

```text
Admin (/admin/analytics/risk) or Dept Head (/dept-head/risk) Dashboard
        │  [GET live risk & forecast | POST save snapshot]
        ▼
Next.js API (/api/admin/analytics/risk-intelligence — Strict RBAC + Dept Head Locking)
        │
        ├─► Anonymized Neon DB Queries (Zero Citizen PII)
        │     ├─ Up to 2,500 complaints (`ward`, `lat/lng`, `priority`, `status`, `reopenCount`, `createdAt`)
        │     └─ Latest M3 `GeoHotspotSnapshot` records (hotspot overlap enrichment)
        │
        ├─► Python FastAPI Predictive Risk Engine (/api/v1/risk/analyze, Bearer ML_SERVICE_SECRET)
        │     ├─ `pandas` weekly resampling + `Pipeline([StandardScaler(), Ridge(alpha=1.5)])` lag-trend regression
        │     ├─ Poisson variance floor prediction intervals (`[forecastLower, forecastUpper]`)
        │     ├─ Haversine `<= 350m` recurring location pair + cluster-density ratio
        │     └─ 5 exact additive explainable risk factors summing to 0–100 + explicit reporting-vs-failure disclaimer
        │
        ├─► Pure TypeScript Fallback (`runTsRiskFallback`)
        │     └─ Mirrors identical 5-factor formula, Haversine recurrence, damped moving-avg forecast, and disclaimer
        │
        └─► Neon PostgreSQL via Prisma (`CivicRiskSnapshot`, `AuditLog`)
              └─ Legacy `/api/admin/analytics/predictive` preserved cleanly for existing consumers
```


---

## 8. Module 7 Runtime Data Flow (Intelligent Resource Allocation)

```text
Admin (/admin/allocation) | Dept Head (/dept-head/allocation) | Officer (/officer/allocation)
        │  [GET pool & history | POST optimize proposal | PATCH human-approved apply/discard]
        ▼
Next.js API (/api/admin/allocation — RBAC + Dept Lock + Officer Worker Scoping)
        │
        ├─► Real Worker & Queue Queries (`User` role=FIELD_WORKER, open loads, last GPS, unassigned tickets)
        │
        ├─► Python FastAPI OR-Tools CP-SAT Engine (/api/v1/allocation/optimize, Bearer ML_SERVICE_SECRET)
        │     ├─ Hard constraints: department matching, availability, per-worker capacity cap
        │     ├─ Multi-objective minimization: priority-weighted unassigned penalty, makespan/spread,
        │     │     linearized quadratic load balance, Haversine road-factor distance, nearby <=650m grouping
        │     └─ Side-by-side FIFO baseline comparison + explicit infeasible/unassigned list
        │
        ├─► Pure TypeScript Fallback (`runTsAllocationFallback` — `ts-balanced-greedy`)
        │     └─ Priority-first balanced greedy with group affinity and identical feasibility checks
        │
        └─► Human Approval Gate (`ResourceAllocationPlan`, `AuditLog`)
              └─ Applies checked items ONLY via existing `assignFieldWorkerToComplaint()` (`status -> ASSIGNED`)
```


---

## 9. Module 8 Runtime Data Flow (Field Worker Route Optimization)

```text
Field Worker (/field-worker RoutePlanPanel) | Admin (/admin/routes) | Dept Head (/dept-head/routes) | Officer (/officer/routes)
        │  [GET /api/field-worker/route-plan OR /api/admin/routes/worker-plan (strict RBAC + officer-worker scope)]
        ▼
Next.js Route Service (`src/services/route-planning-service.ts` — legacy `optimizeFieldWorkerRoute` preserved)
        │
        ├─► Live GPS Complaints (`ASSIGNED` / `IN_PROGRESS`, separates unmapped no-GPS stops)
        │
        ├─► Python FastAPI OR-Tools Routing Engine (/api/v1/routing/optimize, Bearer ML_SERVICE_SECRET)
        │     ├─ Symmetric Haversine × 1.32 road-factor integer distance matrix (open-path dummy sink OR round-trip depot)
        │     ├─ `PATH_CHEAPEST_ARC` + `GUIDED_LOCAL_SEARCH` (350 ms cap, single CPU thread)
        │     ├─ Modes: `distance` (shortest path) & `priority` (urgency-weighted leg costs)
        │     └─ Side-by-side FIFO Input & Nearest-Neighbor baselines + nearby <=650m consecutive badges
        │
        ├─► Pure TypeScript Fallback (`enrichFallbackRoute` — `ts-nearest-neighbor-fallback`)
        │     └─ Nearest-neighbor + road factor + FIFO baseline + Google Maps directions URL
        │
        └─► Interactive Leaflet/OSM `RouteMap` (`route-map-inner.tsx` + `route-map.tsx`, ssr: false)
              └─ Numbered markers (1..N), path polyline, optional dashed return leg, "No live traffic data" disclaimer
```


---

## 10. Module 9 Runtime Data Flow (Explainable Governance Intelligence)

```text
Admin (/admin/governance) | Dept Head (/dept-head/governance) | Public (/public/transparency)
        │  [GET /api/admin/governance/intelligence (RBAC + Dept Lock, JSON/CSV) OR GET /api/public/governance (Zero PII)]
        ▼
Next.js Governance Service (`src/services/governance-intelligence-service.ts` — Zero Python Model Needed)
        │  Reuses: `resolveReportDateRange` + `escapeCsvCell`, `DEFAULT_SLA_HOURS`, `extractWardLabel`
        │
        ├─► PostgreSQL / Prisma Queries (`Complaint`, `Department`, `FieldWorker`, `SlaRule`, `Feedback`)
        │     ├─ Staff mode: active worker counts + read-only latest M3 `GeoHotspotSnapshot` & M6 `CivicRiskSnapshot` counts
        │     └─ Public mode: zero citizen PII, street segments stripped, `Dept Z \d+` synthetic departments excluded
        │
        ├─► Pure Auditable Calculator (`computeGovernanceIntelligence` — `m9-explainable-governance-v1.0`)
        │     ├─ Exact additive status/SLA conservation across departments, wards, and global totals
        │     ├─ Mean, Median, and P90 resolution hours + active `SlaRule`-backed breach tracking
        │     ├─ Honest `null` citizen satisfaction & proportional weight redistribution when `feedbackCount === 0`
        │     ├─ Complexity-weighted load (`CRITICAL=4..LOW=1`), worker density, and missing-population disclaimer
        │     └─ Exact additive Governance Index (`0–100`): Resolution(25) + SLA(25) + Reopen(20) + Satisfaction(20) + Turnaround(10)
        │
        └─► Preserved Legacy Contracts (100% Backward Compatible)
              ├─ `department-report-service.ts` & `/api/admin/reports/department-performance`
              ├─ `transparency-service.ts` & `/api/public/transparency`
              └─ Fixed `material-cost-service.ts` (`ticketId` + `deriveDepartmentCode`)
```
