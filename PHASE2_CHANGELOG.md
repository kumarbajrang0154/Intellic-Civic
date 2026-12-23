# Phase 2 Changelog

## [Module 1 — Advanced AI Complaint Intelligence] — 2026-12-16
### Added
- Created CPU-lightweight FastAPI + Scikit-learn ML microservice (`ml-service/`):
  - `ml-service/app/language.py`: Script + Romanized Hinglish/Tanglish detection & canonical civic normalization.
  - `ml-service/app/priority_rules.py`: Deterministic safety/hazard priority rules fused with ML urgency scoring.
  - `ml-service/app/summarizer.py`: Extractive + structured complaint summary generator.
  - `ml-service/app/explainer.py`: Exact Linear SHAP / linear log-odds token feature attribution (`coef * (x - mean)`).
  - `ml-service/app/predictor.py` & `ml-service/app/main.py`: Preloaded `.joblib` inference bundle (`/health`, `/api/v1/triage/analyze`, `/api/v1/model-info`) with optional Bearer token check.
  - `ml-service/data/civic_dataset.py` & `ml-service/train_evaluate.py`: Curated synthetic multilingual dataset, 3-model Category + 2-model Priority benchmark, `shap.LinearExplainer` parity check, and `evaluation_report.json` output.
  - `ml-service/tests/test_ml_engine.py`: Pytest unit & FastAPI endpoint verification.
- Added Next.js service & endpoints:
  - `src/services/ai-intelligence-service.ts`: Unified Python ML adapter + dynamic DB mapping + optional Gemini/Groq translation enrichment + deterministic TS fallback + prediction history helpers.
  - `src/app/api/complaints/[id]/ai-history/route.ts` (`GET`) & `src/app/api/complaints/[id]/reanalyze/route.ts` (`POST`).
- Added UI component & unit tests:
  - `src/components/complaints/explainable-ai-card.tsx` (Summary, Language, Confidence, Linear SHAP token chips, Override status, Re-analyze, & Prediction History timeline).
  - `tests/unit/module1-ai-intelligence.spec.ts`.
- Added additive Prisma migration `prisma/migrations/20261216204000_module1_ai_complaint_intelligence/migration.sql`.

### Fixed & Updated
- Updated `prisma/schema.prisma` (`debian-openssl-3.0.x` binaryTarget, `AiPrediction` metadata/override fields, `AiPredictionEventType` enum, `AiPredictionHistory` model).
- Fixed `src/lib/complaints-store.ts`: `DEFAULT_INCLUDE`/`CREATE_INCLUDE` relation loading, removed fake placeholder fabrication in `formatComplaint()`, serialized full real `AiPrediction` & `AiPredictionHistory` payloads, populated `Complaint.aiRecommendedDepartmentId`, preserved classification confidence during evidence photo checks, tracked human overrides in `verifyAiTriage` & `reassignComplaintDepartment`, and refetched the updated complaint so `verify-triage` / `reassign-department` responses return current `overriddenAt`, `overrideReason`, and `history` fields immediately.
- Fixed `src/app/api/complaints/[id]/reject-suggestion/route.ts` to update `AiPrediction.isRejected = true` + log `HUMAN_REJECTED` history & audit events.
- Fixed `'OFFICER'` -> `'DEPARTMENT_OFFICER'` RBAC bug in `src/app/api/complaints/[id]/translate/route.ts`.
- Added Groq failover to `translateComplaintTextsWithAi` in `src/services/ai-provider.ts` & `src/services/translation-service.ts`; restricted `.gemini-mock.json` check to `NODE_ENV !== 'production'`.
- Upgraded `/admin/triage`, `/admin/ai/logs`, `/admin/ai/performance`, `/admin/ai/classification`, `/dept-head/ai-suggestions`, `/admin/complaints/[id]`, `/dept-head/complaints/[id]`, `/officer/complaints/[id]`, and `/api/admin/ai-health`.
- Extended `src/services/ai-job-service.ts` with `ML_TRIAGE` job execution.
- Updated `.gitignore` and `.env.example` (`ML_SERVICE_URL`, `ML_SERVICE_SECRET`).


---

## [Module 2 — Intelligent Semantic Duplicate Detection] — 2026-12-18
### Added
- Python Semantic Duplicate & Clustering Engine (`ml-service/`):
  - `ml-service/app/duplicate_engine.py`: Lazy/lifespan-preloaded `SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2")` with local weight caching (`ml-service/artifacts/models/all-MiniLM-L6-v2`), LRU 512 embedding cache, `normalize_civic_text` concept expansion, Gaussian Haversine proximity decay, temporal half-life decay, cross-category/far-location/stale-time gates, and connected-component clustering.
  - `ml-service/app/main.py`: Added `POST /api/v1/duplicates/score` (Bearer `ML_SERVICE_SECRET` protected) and duplicate health telemetry on `/health` & `/api/v1/model-info`.
  - `ml-service/data/duplicate_dataset.py` & `ml-service/train_evaluate_duplicates.py`: 38-pair synthetic multilingual & hard-negative benchmark + 4-stage ablation evaluation generating `ml-service/artifacts/duplicate_evaluation_report.json`.
  - `ml-service/tests/test_duplicate_engine.py`: Pytest unit & FastAPI tests (`all passed`).
- Next.js Unified Semantic Duplicate Services & APIs:
  - `src/services/semantic-duplicate-service.ts`: Python duplicate scorer adapter, Hinglish-aware TS multi-factor fallback, `DuplicateMatch` persistence (`upsert` preserving human review decisions), non-destructive `ComplaintCluster` grouping & review workflow (`LINK_RELATED`, `CONFIRM_DUPLICATE`, `DISMISS`), pre-submit duplicate checking, citizen cluster linking, and cluster queue listing.
  - `src/app/api/admin/complaints/[id]/duplicates/review/route.ts` (`PATCH`) & `src/app/api/admin/duplicates/clusters/route.ts` (`GET`).
- Frontend UI & Tests:
  - `src/components/complaints/duplicate-review-card.tsx` (factor pills, reasons/cautions, cluster card, `Rescan`, `Link to Cluster`, `Mark Duplicate`, `Dismiss`, `'x-handled-inline'` global popup suppression).
  - `src/app/admin/ai/duplicates/page.tsx` (`Duplicate Clusters` workspace under Admin AI sidebar).
  - `tests/unit/module2-duplicate-detection.spec.ts`.
- Additive Prisma schema & migration `prisma/migrations/20261218144500_module2_semantic_duplicate_detection/migration.sql` (`DuplicateReviewStatus`, extended `DuplicateMatch`, `ComplaintCluster`, `Complaint.clusterId`).

### Fixed & Updated
- Exported `normalizeCivicConceptsTs` & extended `checkMlEngineHealth()` in `src/services/ai-intelligence-service.ts`.
- Unified `checkDuplicateComplaints` & added non-destructive `relatedComplaintId` / `linkToClusterId` cluster serialization in `src/lib/complaints-store.ts` & `src/app/api/complaints/route.ts`.
- Extended `validateDuplicateCheckInput` (`categoryId`) in `src/lib/validation.ts` and upgraded `GET/POST /api/admin/complaints/[id]/duplicates/route.ts`.
- Wired `DuplicateReviewCard` onto `/admin/complaints/[id]` & `/dept-head/complaints/[id]`, cluster badge on `/citizen/complaints/[id]`, `Submit & Link` UI on `/citizen/complaints/new`, nav item in `src/components/shared/app-shell.tsx`, and Module 2 health telemetry on `/admin/ai/performance`.
- Upgraded `DUPLICATE_SCAN` background job executor in `src/services/ai-job-service.ts` to persist semantic matches while preserving existing mock-executor hooks.
- Updated `ml-service/requirements.txt` (`torch` CPU wheel + `sentence-transformers`), `ml-service/tests/test_ml_engine.py` (co-loaded RSS assertion bound), and `.gitignore` (`ml-service/artifacts/models/`).


---

## [Module 3 — Geo-Spatial Civic Intelligence] — 2026-12-18
### Added
- Python Haversine DBSCAN & Spatio-Temporal Engine (`ml-service/`):
  - `ml-service/app/geo_engine.py`: `GeoSpatialEngine` using `sklearn.cluster.DBSCAN(metric='haversine', algorithm='ball_tree')`, `scipy.spatial.ConvexHull` (+35 m buffered boundary polygons + 12-vertex ring fallback), Haversine Silhouette & tangent-plane Davies-Bouldin cluster quality evaluation, severity-weighted hotspot intensity ranking, half-window trend (`EMERGING`/`PERSISTENT`/`COOLING`), centroid drift telemetry, ward dispersion breakdown, and bucketed temporal trends.
  - `ml-service/app/main.py`: Added Bearer-protected `POST /api/v1/geo/analyze` and `geoVersion` / `geoEvaluation` telemetry on `/health` & `/api/v1/model-info`.
  - `ml-service/data/geo_dataset.py` & `ml-service/train_evaluate_geo.py`: Explicitly synthetic (`IS_SYNTHETIC=True`) 50-record urban spatial benchmark + 6-config hyperparameter sweep (`ml-service/artifacts/geo_evaluation_report.json`).
  - `ml-service/tests/test_geo_engine.py`: Pytest unit & FastAPI endpoint tests (`4` tests covering Haversine math, cluster/trend accuracy, edge cases, and HTTP route).
- Next.js Geospatial Backend Service & Route:
  - `src/services/geo-intelligence-service.ts`: Unified Python ML adapter (`POST /api/v1/geo/analyze`), pure TypeScript `runTsDbscanFallback` (Haversine DBSCAN, monotonic-chain convex hull, Silhouette, ward & temporal aggregators), strict RBAC + `DEPARTMENT_HEAD` scoping, zero-PII complaint projection, and `GeoHotspotSnapshot` + `AuditLog` persistence.
  - `src/app/api/admin/gis/intelligence/route.ts` (`GET` live DBSCAN scan, `POST` persisted snapshot run).
- Frontend Map & Geo Intelligence Workspaces:
  - Upgraded `src/components/complaints-map-inner.tsx` & `src/components/complaints-map.tsx`: Added optional `hotspots`, `selectedHotspotId`, `onSelectHotspot`, `Hotspots` & `All Layers` toggle modes, Convex-Hull `<Polygon>` + centroid `<Circle>` overlays, interactive popups, and `HotspotFocusController`.
  - Created `src/components/admin/geo-intelligence-dashboard.tsx`: DBSCAN hyperparameter & filter bar, cluster quality KPI strip, multi-layer Leaflet map, ranked hotspot cards, SVG spatial-temporal timeline chart, clickable ward problem analysis table, and saved snapshot archive.
  - Created `src/app/admin/analytics/geo/page.tsx` and `src/app/dept-head/geo/page.tsx`.
- Added unit tests `tests/unit/module3-geo-intelligence.spec.ts` (`4` tests).
- Added additive Prisma migration `prisma/migrations/20261218152000_module3_geospatial_intelligence/migration.sql`.

### Fixed & Updated
- Extended `prisma/schema.prisma` (`ComplaintLocation.ward` + index, `GeoHotspotSnapshot` model).
- Updated `src/lib/complaints-store.ts`: Populates normalized `ComplaintLocation.ward` via shared `extractWardLabel()` during `createComplaint()` and serializes `ward` in `formatComplaint()`.
- Updated `src/components/shared/app-shell.tsx`: Added `Geo-Spatial Intelligence` under Admin `INSIGHTS` nav and `Geo Hotspots` under `DEPT_HEAD_NAV`.


---

## [Module 4 — AI Computer Vision for Civic Issue Detection] — 2026-12-20
### Added
- Python YOLOv8n + OpenCV Vision Engine (`ml-service/`):
  - `ml-service/data/cv_dataset.py` & `ml-service/train_evaluate_cv.py`: Deterministic domain-randomized YOLO dataset generator (`192` images across `pothole`, `garbage_accumulation`, `infrastructure_damage` + hard-negative scenes) and Ultralytics `YOLOv8n` CPU transfer-learning + IoU >= 0.50 evaluation harness generating `ml-service/artifacts/civic_yolov8n.pt` (`6.16 MB`) & `cv_evaluation_report.json`.
  - `ml-service/app/vision_engine.py`: SSRF-safe image decoder (Base64 `<= 8 MB` & verified public HTTP/HTTPS URLs), OpenCV quality checks (Laplacian sharpness, luminance, contrast, resolution), lazy `YOLOv8n` detector, and OpenCV SSIM + HSV histogram + 99th-percentile patch delta + YOLO hazard-reduction Before/After verification.
  - `ml-service/app/main.py`: Added Bearer-protected `POST /api/v1/vision/analyze` and `POST /api/v1/vision/verify-before-after` plus `visionVersion` / `visionWeightsCached` / `visionEvaluation` telemetry on `/health` & `/api/v1/model-info`.
  - `ml-service/tests/test_vision_engine.py`: Pytest SSRF, OpenCV blur/lighting, YOLOv8n hazard detection, duplicate vs repaired Before/After pair, and HTTP endpoint tests (`4` tests).
- Next.js Vision Intelligence Service & Endpoints:
  - `src/services/vision-intelligence-service.ts`: Unified Python CV client, honest offline `UNVERIFIED_OFFLINE` state (never simulates detections), strict complaint RBAC isolation (`getComplaintVisionAnalyses`, `analyzeAndPersistComplaintImage`), and SHA-256 safe URL preview sanitizer.
  - `src/app/api/vision/analyze/route.ts` (`POST` authenticated citizen/staff photo pre-check) and `src/app/api/complaints/[id]/vision/route.ts` (`GET`/`POST` complaint CV scan history & inspection).
- Frontend Components & Tests:
  - `src/components/complaints/vision-analysis-card.tsx`: Exports `VisionAnalysisCard` (bounding-box overlay, OpenCV sharpness/luminance panel, image-based taxonomy hint, re-inspect action) and `CitizenPhotoVisionAssist` (pre-submit photo clarity warning & one-click category suggestion).
  - Added `tests/unit/module4-vision-intelligence.spec.ts` (`3` tests).
  - Added additive Prisma migration `prisma/migrations/20261220060000_module4_computer_vision/migration.sql`.

### Fixed & Updated
- Fixed pre-existing broken Prisma field queries in `src/services/before-after-verification-service.ts` (`uploadedAt` replacing invalid `createdAt` on `ComplaintImage` & `Evidence`, `departmentOfficerId` replacing `assignedOfficerId` / `officerId`, `'DEPARTMENT_OFFICER'` role handling) and upgraded it to call Python OpenCV+YOLOv8n Before/After verification before falling back to Gemini/heuristic checks; updated `/api/complaints/[id]/verify-before-after/route.ts` staff roles.
- Extended `src/lib/complaints-store.ts` (`createComplaint` persists initial `ImageVisionAnalysis` rows when an image is provided), `src/services/ai-intelligence-service.ts` (`checkMlEngineHealth` vision fields), `src/services/ai-job-service.ts` (`VISION_ANALYZE` background job), and `ml-service/requirements.txt` (`torchvision`, `opencv-python-headless`, `Pillow`, `ultralytics`).
- Wired `VisionAnalysisCard` onto `/admin/complaints/[id]`, `/dept-head/complaints/[id]`, `/officer/complaints/[id]`, and `/citizen/complaints/[id]`; wired `CitizenPhotoVisionAssist` onto `/citizen/complaints/new`; upgraded `BeforeAfterVerifierCard` to display SSIM, Surface Delta %, and BEFORE -> AFTER YOLO hazard counts; surfaced CV cache status on `/admin/ai/performance`.
- Updated `.gitignore` (`ml-service/artifacts/cv_dataset/`, `cv_runs/`, `yolov8n.pt`).


---

## [Module 5 — AI Investigation & Decision Support Assistant] — 2026-12-20
### Added
- Python Grounded RAG Investigation Engine (`ml-service/`):
  - `ml-service/app/investigation_engine.py`: `InvestigationEngine` (`m5-rag-investigation-v1.0`) reusing M2's `all-MiniLM-L6-v2` embedder (`0 MB` extra model RAM) and M1's `normalize_civic_text`, 7 civic playbooks, multi-signal ranking (`0.72 * semantic + categoryBoost + geoBoost + qualityAdj`), dynamic context checklist (`ctx-hotspot`, `ctx-cv-quality`, `ctx-cv-verify`, `ctx-nearby`, `ctx-reopen`), citation grounding validator, and explicit `confirmed: false` (`POSSIBLE (UNCONFIRMED)`) root causes.
  - `ml-service/app/main.py`: Added Bearer-protected `POST /api/v1/investigation/assist` plus `investigationVersion` / `investigationEvaluation` on `/health` & `/api/v1/model-info`.
  - `ml-service/data/investigation_dataset.py` & `ml-service/train_evaluate_investigation.py`: Synthetic 18-case / 6-query benchmark generating `ml-service/artifacts/investigation_evaluation_report.json`.
  - `ml-service/tests/test_investigation_engine.py`: Pytest unit & FastAPI endpoint tests (`4` tests).
- Next.js Investigation Service, API & UI:
  - `src/services/investigation-service.ts`: Zod validation schemas, `detectInvestigationPlaybookTs`, `runTsInvestigationFallback` (zero-fabrication pure TS fallback), `authorizeStaffInvestigationAccess` (exported RBAC helper), split anonymized Neon DB candidate retrieval, live department stats, M3 hotspot & M4 CV context fusion, `InvestigationBrief` persistence, and `AuditLog` tracking.
  - `src/app/api/complaints/[id]/investigation/route.ts` (`GET`, `POST`, `PATCH`).
  - `src/components/complaints/investigation-assistant-card.tsx` wired onto `/admin/complaints/[id]`, `/dept-head/complaints/[id]`, and `/officer/complaints/[id]`.
  - `tests/unit/module5-investigation-assistant.spec.ts` (`5` tests).
- Additive Prisma schema & migration `prisma/migrations/20261220070000_module5_investigation_assistant/migration.sql` (`InvestigationBrief` model + `Complaint.investigationBriefs` relation).

### Fixed
- Fixed tuple-unpacking bug in `ml-service/app/investigation_engine.py` where `dup_engine.encode_texts()` returned `(embeddings, backend_label)` (previously fell back silently to lexical Jaccard), and updated `train_evaluate_investigation.py` to record actual `res["retrievalBackend"]`.
- Fixed PostgreSQL `ORDER BY resolvedAt DESC NULLS FIRST` starvation in `src/services/investigation-service.ts` by querying resolved history (`120` `RESOLVED`/`CLOSED` with `nulls: 'last'`) separately from active/other recent tickets (`100`).


---

## [Module 6 — Predictive Civic Risk Intelligence] — 2026-12-20
### Added
- Python Predictive Civic Risk Engine (`ml-service/`, zero new dependencies):
  - `ml-service/app/risk_engine.py`: `PredictiveRiskEngine` (`m6-ridge-risk-v1.0`) using `pandas` weekly resampling, `Pipeline([StandardScaler(), Ridge(alpha=1.5)])` lag-trend forecasting with Poisson variance-floor intervals, Haversine `<=350m` recurring location pair/density detection, M3 hotspot overlap enrichment, 5 exact additive explainable risk factors summing to `0–100`, data confidence tags (`HIGH`/`MEDIUM`/`LOW_DATA`), and explicit reporting-vs-failure disclaimer.
  - `ml-service/app/main.py`: Added Bearer-protected `POST /api/v1/risk/analyze` plus `riskVersion` / `riskEvaluation` on `/health` & `/api/v1/model-info`.
  - `ml-service/data/risk_dataset.py` & `ml-service/train_evaluate_risk.py`: 16-week synthetic temporal holdout benchmark generating `ml-service/artifacts/risk_evaluation_report.json`.
  - `ml-service/tests/test_risk_engine.py`: Pytest tests (`4` tests).
- Next.js Service, API & Dashboards:
  - `src/services/risk-intelligence-service.ts`: Zod schemas, pure TypeScript `runTsRiskFallback` mirroring the 5-factor formula, `resolveRiskScope` RBAC helper, zero-PII Prisma fetch + M3 hotspot fusion, `CivicRiskSnapshot` persistence, and `AuditLog` tracking.
  - `src/app/api/admin/analytics/risk-intelligence/route.ts` (`GET`/`POST`).
  - `src/components/admin/risk-intelligence-dashboard.tsx`, `src/app/admin/analytics/risk/page.tsx`, and `src/app/dept-head/risk/page.tsx`.
  - `tests/unit/module6-risk-intelligence.spec.ts` (`4` tests).
- Additive Prisma schema & migration `prisma/migrations/20261220080000_module6_predictive_risk/migration.sql` (`CivicRiskSnapshot`).

### Updated
- `src/components/shared/app-shell.tsx`: Added `Predictive Risk` nav items for Admin and Department Head plus page title mapping.
- `src/components/admin/predictive-analytics-card.tsx`: Added navigation link to `/admin/analytics/risk` while preserving existing `/api/admin/analytics/predictive` contract intact.


---

## [Module 7 — Intelligent Resource Allocation] — 2026-12-21
### Added
- Installed `ortools>=9.11.0` (`ortools-9.15.6755`, CPU-only, reusable for Module 8 routing) in `ml-service/.venv` and updated `ml-service/requirements.txt`.
- Python Google OR-Tools CP-SAT Allocation Engine (`ml-service/`):
  - `ml-service/app/allocation_engine.py`: `ResourceAllocationEngine` (`m7-ortools-cpsat-v1.0`) solving joint multi-task dispatch under strict department, availability, and capacity constraints with priority defense, makespan/spread + linearized quadratic load balance, Haversine distance, nearby `<=650m` task grouping, FIFO baseline comparison, and explicit infeasible/unassigned reporting.
  - `ml-service/app/main.py`: Added Bearer-protected `POST /api/v1/allocation/optimize` plus `allocationVersion` / `allocationEvaluation` on `/health` & `/api/v1/model-info`.
  - `ml-service/data/allocation_dataset.py` & `ml-service/train_evaluate_allocation.py`: 4 synthetic dispatch scenarios generating `ml-service/artifacts/allocation_evaluation_report.json`.
  - `ml-service/tests/test_allocation_engine.py`: Pytest tests (`4` tests).
- Next.js Service, API & UI:
  - `src/services/resource-allocation-service.ts`: Zod schemas, pure TypeScript `runTsAllocationFallback` (`ts-balanced-greedy`), `resolveAllocationScope`, `ResourceAllocationPlan` persistence, `AuditLog` tracking, and human-approved `applyAllocationPlanDecision` delegating to existing `assignFieldWorkerToComplaint()`.
  - `src/app/api/admin/allocation/route.ts` (`GET`/`POST`/`PATCH`).
  - `src/components/admin/resource-allocation-dashboard.tsx`, `src/app/admin/allocation/page.tsx`, `src/app/dept-head/allocation/page.tsx`, and `src/app/officer/allocation/page.tsx`.
  - `tests/unit/module7-resource-allocation.spec.ts` (`3` tests).
- Additive Prisma schema & migration `prisma/migrations/20261221161000_module7_resource_allocation/migration.sql` (`ResourceAllocationPlan`).

### Updated
- `src/components/shared/app-shell.tsx`: Added `Resource Allocation` navigation items for Admin, Department Head, and Officer portals plus page title mapping. Existing `smart-assignment-service.ts`, `/api/admin/complaints/[id]/assignment-suggestions`, and `/api/complaints/[id]/assign` remain preserved untouched.


---

## [Module 8 — Field Worker Route Optimization] — 2026-12-21
### Added
- Python Google OR-Tools Routing Engine (`ml-service/`, zero new dependencies — reuses `ortools-9.15.6755`):
  - `ml-service/app/routing_engine.py`: `RouteOptimizationEngine` (`m8-ortools-routing-v1.0`) building symmetric Haversine × `1.32` distance matrices and running `PATH_CHEAPEST_ARC` + `GUIDED_LOCAL_SEARCH` (350 ms cap) for both open-path (dummy zero-cost sink) and round-trip depot routes across `distance` and `priority` modes, with FIFO/NN baseline comparisons and `≤650m` consecutive grouping flags.
  - `ml-service/app/main.py`: Added Bearer-protected `POST /api/v1/routing/optimize` plus `routingVersion` / `routingEvaluation` on `/health` & `/api/v1/model-info`.
  - `ml-service/data/routing_dataset.py` & `ml-service/train_evaluate_routing.py`: 4 synthetic multi-stop routes generating `ml-service/artifacts/routing_evaluation_report.json`.
  - `ml-service/tests/test_routing_engine.py`: Pytest tests (`4` tests).
- Next.js Service, API & Leaflet/OSM Route UI:
  - `src/app/api/admin/routes/worker-plan/route.ts` (`GET`, strict RBAC + officer-worker scoping).
  - `src/components/field-worker/route-map-inner.tsx` & `src/components/field-worker/route-map.tsx` (SSR-safe Leaflet/OSM numbered markers, route polyline, dashed return leg, popups, auto-fit bounds).
  - `src/components/admin/staff-route-planner.tsx`, `src/app/admin/routes/page.tsx`, `src/app/dept-head/routes/page.tsx`, and `src/app/officer/routes/page.tsx`.
  - `tests/unit/module8-route-optimization.spec.ts` (`3` tests).

### Updated
- `src/services/route-planning-service.ts`: Added `staffRouteQuerySchema`, `enrichFallbackRoute`, `optimizeRouteWithOrTools`, and `getOptimizedRoutePlanForWorker` while preserving legacy `optimizeFieldWorkerRoute` and `getFieldWorkerPlannedRoute` untouched.
- `src/app/api/field-worker/route-plan/route.ts`: Switched to `getOptimizedRoutePlanForWorker` with `returnToOrigin` support.
- `src/components/field-worker/route-plan-panel.tsx`: Added solver badge, savings vs. FIFO baseline, `Round trip` toggle, `Grouped nearby` badges, disclaimer, and toggleable `RouteMap`.
- `src/components/shared/app-shell.tsx`: Added `Route Optimization` navigation links for Admin, Department Head, and Officer portals plus page title mapping.


---

## [Module 9 — Explainable Governance Intelligence] — 2026-12-23
### Added
- `src/services/governance-intelligence-service.ts`: Deterministic governance calculator (`m9-explainable-governance-v1.0`) computing department & ward scorecards (`resolutionRatePct`, `avg`/`median`/`p90` resolution hours, live `SlaRule`-backed SLA compliance, reopen rate, honest zero-feedback satisfaction exclusion, complexity-weighted load, worker density, explicit missing-population disclaimer, additive `0–100` Governance Index, M3/M6 read-only context overlay, CSV export with `escapeCsvCell` formula-injection safety, and strict RBAC).
- `src/app/api/admin/governance/intelligence/route.ts` (`GET`, JSON/CSV, `SUPER_ADMIN | ADMIN | DEPARTMENT_HEAD`, `Cache-Control: no-store`).
- `src/app/api/public/governance/route.ts` (`GET`, unauthenticated zero-PII aggregate excluding `Dept Z \d+` test departments, `Cache-Control: public, s-maxage=60, stale-while-revalidate=120`).
- `src/components/admin/governance-intelligence-dashboard.tsx`: Accessible inline SVG/CSS charts (zero new npm dependencies), Department/Ward tabs, expandable additive Governance Index breakdown, Fairness & Context Notes, Methodology Glossary, and CSV exports.
- `src/app/admin/governance/page.tsx` and `src/app/dept-head/governance/page.tsx`.
- `tests/unit/module9-governance-intelligence.spec.ts` (`6` tests).

### Fixed & Updated
- Fixed pre-existing Prisma runtime bugs in `src/services/material-cost-service.ts`: replaced invalid `complaint.ticketNumber` select with `complaint.ticketId` (mapped back to `ticketNumber` in DTO) and removed invalid `department.code` from Prisma select while keeping `departmentCode` backward-compatible via `deriveDepartmentCode()`. Updated matching mock field in `tests/unit/material-cost-service.spec.ts`.
- Enhanced `src/app/public/transparency/page.tsx` with an Explainable Governance Metrics panel (`30d / 90d / 365d` selector, SLA, Median/Reopen, Satisfaction, Fairness Notes, Metric Definitions Glossary) while leaving `src/services/transparency-service.ts` untouched for 100% backward compatibility.
- Added `Governance Intelligence` links to `src/components/shared/app-shell.tsx` (Admin `INSIGHTS`, Dept Head `MY DEPARTMENT`, and `getPageTitle`) and `src/app/admin/reports/page.tsx`.


---

## [Step 10 — Final Integration & End-to-End Testing] — 2026-12-23
### Verified
- Executed full live **UNDERSTAND → DETECT → ANALYZE → PREDICT → OPTIMIZE → RESOLVE → MEASURE** E2E journey across Modules 1–9 on one co-loaded FastAPI worker + Neon PostgreSQL test branch (`1/1` passed in `2.6m`, full FK-safe cleanup, final co-loaded RSS `858.36 MB`).
- Verified `pytest` (`32/32`, `16.57s`), `prisma migrate status` (`16/16` migrations up to date), live HTTP RBAC security matrix (`23/23` checks: `8` unauth `401`, `2` public `200`, `13` role `403`), secret scan clean, and zero leftover `TODO`/`FIXME`/`HACK`/`console.log(` across all 9 Phase 2 services.
- Note: Modules 7–9 + Step 10 documentation updates remain local uncommitted (awaiting push approval); Modules 1–6 are pushed on `origin/main` at `1f58900`.


---

## [Security Hardening — Pre-Existing Phase 1 Auth & Evidence Routes] — 2026-12-23
*(Note: Modules 7–9 + Step 10 docs were pushed to `origin/main` at `59013ef`; this security patch is currently local uncommitted.)*
### Security Fixed
- `src/app/api/auth/google-login/route.ts`: Replaced unverified raw body `email`/`email_verified` trust with cryptographic Google ID token verification (`jose` `createRemoteJWKSet` against Google JWKS, `issuer` & `audience` checks, `email_verified === true`), added `auth` rate limiting, and removed internal error string leakage.
- `src/app/api/auth/exchange-code/route.ts`: Permanently disabled legacy unverified `code_<email>` minting (`410 Gone`).
- `src/app/api/auth/set-session/route.ts`: Added `auth` rate limiting, explicit rejection of `.signature`/`.sig` unsigned tokens, cryptographic verification of both `accessToken` and `refreshToken` (`sub` match + `type === 'refresh'` + expiry check), and cookie `maxAge` clamped strictly to token `exp`.
- `src/lib/evidence-auth.ts` & `src/app/api/complaints/[id]/evidence/route.ts`: Enforced DB-verified authentication, Zod schema & safe URL validation (`https:`, local `/`, `data:image/*`), citizen ownership (`BEFORE` stage only), staff role/scope checks (supporting legitimate assigned officer uploads cleanly), and real uploader attribution via `src/lib/complaints-store.ts`.
- `src/app/api/auth/google/callback/route.ts`: Changed OAuth CSRF guard to fail closed when `oauth_state` cookie or `state` query parameter is missing or mismatched (and clears `oauth_state` on failure redirect).
- Added `tests/unit/phase1-security-hardening.spec.ts` (`5/5` passed).
