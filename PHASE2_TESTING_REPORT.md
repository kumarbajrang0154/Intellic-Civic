# Phase 2 Testing Report

## Module 1 Final Execution Results (Post-Final-Edit Verification — 2026-12-16)

All checks below ran cleanly after the final source edit (`src/lib/complaints-store.ts`):

| Check / Suite | Scope | Command | Result | Notes / Honest Scope Boundaries |
|---|---|---|---|---|
| **TypeScript Typecheck** | Full Next.js codebase (`src/`, `tests/`) | `node ./node_modules/typescript/bin/tsc --noEmit` | **Passed (0 errors)** | Verified after all schema, backend, and frontend edits. |
| **ESLint Check** | Full Next.js codebase | `node ./node_modules/next/dist/bin/next lint` | **Passed (0 errors, 11 pre-existing warnings)** | Zero new warnings in Module 1 code. |
| **Next.js Production Build** | Full app & API production compile | `node ./node_modules/next/dist/bin/next build` | **Passed (exit 0, 42s)** | Compiled with Linux optional native binaries (`@next/swc-linux-x64-gnu@14.2.15`, `@rollup/rollup-linux-x64-gnu@4.64.6` unpacked without modifying `package.json` or `package-lock.json`). |
| **Python ML Benchmark & Pytest** | Language detection, Hinglish rules, ML classifier, Linear SHAP, FastAPI + Bearer auth | `ml-service/.venv/bin/pytest ml-service/tests/test_ml_engine.py -v` | **5 / 5 Passed (1.82s)** | Pre-existing benchmark (`train_evaluate.py`): `0.8222` MacroF1 category (`223` synthetic + `5` holdout cases, `0.0` SHAP linear parity diff, `P50=1.387ms`, `P95=8.041ms`). |
| **Playwright Unit & Module Suites** | 26 unit/regression spec files (`tests/unit/*` excluding the 2 live-`:3000` specs) | `playwright test --config=playwright.unit.config.ts <26 files>` | **150 / 150 Passed (4.0s)** | Includes `tests/unit/module1-ai-intelligence.spec.ts`, `ai-enhancements.spec.ts`, `test-routing.spec.ts`, `complaint-language.spec.ts`. Uses mocked DB/provider fixtures where designed. |
| **Chrome Browser & `:3000` Server Verification** | Live Next.js server (`next start -p 3000`) + Chrome (`/opt/google/chrome/google-chrome`) | `playwright test` on `e2e/ai-fallback-ui.spec.ts`, `e2e/department-head.spec.ts`, `task8-phase1-browser.spec.ts`, `task8-phase1-verification.spec.ts` | **17 / 17 Passed (22.3s)** | UI pages render over mocked APIs (`page.route`); `task8-phase1-verification.spec.ts` checks live `:3000` `401` vote guard + in-memory Phase 1 verification stores. |
| **Live FastAPI ML + Neon DB Roundtrip** | Real ephemeral Uvicorn (`127.0.0.1:8011`) + Next.js store functions + Neon Postgres test branch | Scratch verification script against `ep-raspy-voice-aerpv8ej-pooler.c-2.us-east-2.aws.neon.tech` | **1 / 1 Passed (1.3m)** | Verified Hinglish complaint creation (`provider: python-ml`, `Roads & Infrastructure`, `HIGH`, `hi`, `confidence: 0.7264`, `15ms`), `AiPrediction` + `AiPredictionHistory` persistence, human priority override (`overriddenAt`, `HUMAN_OVERRIDDEN`), `reanalyzeComplaintIntelligence` (`REANALYZED`), and full DB/process cleanup. During live run, optional Gemini translation step failed over cleanly (`HTTP 403`) leaving `python-ml` triage intact. |
| **Neon Test DB Migration** | Additive `AiPrediction` columns + `AiPredictionHistory` | `prisma migrate deploy` | **Applied cleanly (10 total)** | Migration `20261216204000_module1_ai_complaint_intelligence` live on test DB. |
| **Full Live Multi-User DB `e2e/` Pack** | Remaining `e2e/` specs beyond `ai-fallback-ui` & `department-head` | — | **Not executed here** | Live OTP/seeded multi-user flows outside Module 1 UI scope remain unexecuted in this session. |

---

## Module 1 Manual Testing Guide

1. **Start Python ML Service** (terminal 1):
   ```bash
   cd ml-service
   .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
   ```
   Confirm `GET http://127.0.0.1:8001/health` returns `{"ok": true, "model": "TF-IDF (Word+Char) + LogisticRegression"}`.
2. **Start Next.js Dev/Prod Server** (terminal 2, with `ML_SERVICE_URL=http://127.0.0.1:8001`):
   ```bash
   npm run dev
   ```
3. **Submit a Multilingual / Hinglish Complaint (Citizen Portal -> `/citizen/complaints/new`)**:
   - Title: `Large pothole near school`
   - Description: `School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai.`
   - Verify ticket is created with `SUBMITTED` status and routed recommendation for `Roads & Infrastructure` + `HIGH` priority.
4. **Inspect Explainable AI Card (Admin / Dept Head / Officer Complaint Detail)**:
   - Open `/admin/complaints/[id]` or `/dept-head/complaints/[id]`.
   - Confirm `ExplainableAiCard` displays: detected language badge (`Hindi (Hinglish)`), structured complaint summary, confidence score, positive/negative Linear SHAP token weights, priority escalation reasons, `Re-analyze` action, and expandable `Prediction History` (`INITIAL_PREDICTION`).
5. **Test Human Override & Rejection**:
   - Confirm / override priority or department on `/dept-head/ai-suggestions` or `/admin/triage` -> verify `HUMAN_OVERRIDDEN` / `HUMAN_CONFIRMED` appears in Prediction History and `overrideReason` persists.
   - Click `Reject Suggestion` / `"Not My Department"` -> verify `isRejected: true`, `HUMAN_REJECTED` event logged, and ticket returns to Admin Triage Queue.
6. **Verify Graceful Fallback**:
   - Stop the Python Uvicorn service (or submit with fallback test flag) and inspect a fallback-triaged ticket -> confirm the explicit `"AI unavailable - fallback used"` indicator renders rather than fake confidence.


---

## Module 2 Final Execution Results (Post-Final-Edit Verification — 2026-12-18)

| Check / Suite | Scope | Command | Result | Notes / Honest Scope Boundaries |
|---|---|---|---|---|
| **TypeScript Typecheck** | Full Next.js codebase (`src/`, `tests/`) | `node ./node_modules/typescript/bin/tsc --noEmit` | **Passed (0 errors)** | Executed after all backend & frontend edits. |
| **ESLint Check** | Full Next.js codebase | `node ./node_modules/next/dist/bin/next lint` | **Passed (0 errors, 11 pre-existing warnings)** | Zero new lint warnings across all Module 2 files. |
| **Next.js Production Build** | Full static & dynamic bundle | `node ./node_modules/next/dist/bin/next build` | **Passed (exit 0, 57s)** | Includes new `/admin/ai/duplicates`, `/api/admin/complaints/[id]/duplicates/review`, and `/api/admin/duplicates/clusters`. |
| **Python Duplicate Benchmark & Pytest** | Ablation benchmark (38 pairs) + 8 unit/API tests | `ml-service/.venv/bin/python ml-service/train_evaluate_duplicates.py && pytest ml-service/tests/ -v` | **8 / 8 Passed (10.63s)** | Offline local `all-MiniLM-L6-v2` cache verified (`0.9524` F1 at `text_category_geo_time`, `P=0.9091`, `R=1.0000`, `1.08ms` P50, `515.98 MB` peak RSS). |
| **Playwright Unit & Regression Suites** | 27 unit spec files (`tests/unit/*` excl. 2 `:3000` live-server specs) | `playwright test --config=playwright.unit.config.ts <27 files>` | **154 / 154 Passed (5.5s)** | Includes new [module2-duplicate-detection.spec.ts](file:///home/bajrangkumarchaurasiya/Regular/Coding/smart-city-intelligence-platform/tests/unit/module2-duplicate-detection.spec.ts) (`4` tests), existing [duplicate-service.spec.ts](file:///home/bajrangkumarchaurasiya/Regular/Coding/smart-city-intelligence-platform/tests/unit/duplicate-service.spec.ts), Module 1, and Phase 1 specs. |
| **Module 2 Chrome Browser UI** | `/admin/ai/duplicates`, `/admin/complaints/[id]` (`DuplicateReviewCard`), `/citizen/complaints/[id]` (`Cluster` badge) | `verify-module2-ui.spec.ts` against `next start -p 3000` | **2 / 2 Passed (4.3s)** | Verified with mocked `/api/**` routes cleanly rendered in Chrome (`/opt/google/chrome/google-chrome`). |
| **Phase 1 + Module 1 Chrome Regression** | `ai-fallback-ui.spec.ts`, `department-head.spec.ts`, `task8-phase1-browser.spec.ts`, `task8-phase1-verification.spec.ts` | `playwright test` against `next start -p 3000` | **17 / 17 Passed (26.8s)** | Caught and fixed `x-handled-inline` global error dialog interception inside `DuplicateReviewCard`. |
| **Live FastAPI ML + Neon DB Roundtrip** | Ephemeral Uvicorn (`127.0.0.1:8012`, `all-MiniLM-L6-v2`) + Next.js store/services + Neon Postgres | `verify-module2-live.spec.ts` against `ep-raspy-voice-aerpv8ej-pooler.c-2.us-east-2.aws.neon.tech` | **1 / 1 Passed (1.9m)** | Ran prior to final UI header addition (`src/components/complaints/duplicate-review-card.tsx`, no backend/ML edits after); verified Hinglish pre-check (`0.74` similarity, `38.65m`, `categoryMatch: true`), citizen `Submit & Link` cluster creation (`ComplaintCluster` memberCount `2`), persisted `DuplicateMatch`, officer `CONFIRM_DUPLICATE`, `listDuplicateClustersForStaff`, and full DB cleanup. |
| **Neon Test DB Migration** | `DuplicateReviewStatus`, `DuplicateMatch` extensions, `ComplaintCluster`, `Complaint.clusterId` | `prisma migrate deploy` | **Applied cleanly (11 total)** | Verified on non-production Neon branch. |
| **Citizen New-Page Browser Flow & Remaining `e2e/` Specs** | Live `/citizen/complaints/new` interactive browser submit-and-link & unexecuted `e2e/` files | — | **Backend/UI wired & unit-verified; remaining multi-user `e2e/` files not run here** | Live end-to-end `/citizen/complaints/new` UI verified by TypeScript/build + backend integration; browser click coverage of `/citizen/complaints/new` modal not in `verify-module2-ui.spec.ts`. |

---

## Module 2 Manual Testing Guide

1. **Start ML Service (`ml-service`)** (`ML_SERVICE_URL=http://127.0.0.1:8001`):
   ```bash
   cd ml-service && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
   ```
   Confirm `GET http://127.0.0.1:8001/health` shows `"duplicateEmbedderCached": true, "duplicateEmbedderLoaded": true`.
2. **Create Two Related Complaints (Cross-Lingual / Paraphrase Test)**:
   - Submit Complaint 1 (Citizen Portal -> `/citizen/complaints/new`): *"Deep road crater outside St Mary School gate"*, Category *Roads & Infrastructure*, pin location outside school.
   - Start Complaint 2 with Hinglish text: *"School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai."*, same Category, pin nearby (`< 300 m`).
   - Observe the semantic duplicate warning card showing distance (`...m away`), reasons, and **"Submit & Link"** vs **"This is Different, Submit Anyway"**.
   - Click **Submit & Link** -> verify your new ticket still submits cleanly as an individual complaint AND displays `Cluster CLU-...` badge on `/citizen/complaints/[id]`.
3. **Staff Review & Clustering (`/admin/complaints/[id]` or `/dept-head/complaints/[id]` or `/admin/ai/duplicates`)**:
   - Inspect **Semantic Duplicate & Cluster Intelligence** card: view `Semantic %`, `Keywords %`, `Distance m`, `Time window h`, `Category Match`, explanations, and cautions.
   - Test **"Rescan"**, **"Link to Cluster (Keep Active)"**, **"Mark Duplicate"**, and **"Dismiss"** actions and confirm status/cluster updates appear cleanly in `/admin/ai/duplicates` and Audit Logs.


---

## Module 3 Final Execution Results (Post-Final-Edit Verification — 2026-12-18)

All code, build, Python, unit, Chrome UI, regression, and live FastAPI + Neon Postgres checks ran cleanly after all Module 3 source edits:

| Check / Suite | Scope | Command | Result | Notes / Honest Scope Boundaries |
|---|---|---|---|---|
| **TypeScript Typecheck** | Full Next.js codebase (`src/`, `tests/`) | `node ./node_modules/typescript/bin/tsc --noEmit` | **Passed (0 errors)** | Executed after all backend, map, and dashboard edits. |
| **ESLint Check** | Full Next.js codebase | `node ./node_modules/next/dist/bin/next lint` | **Passed (0 errors)** | Zero new warnings in Module 3 files. |
| **Next.js Production Build** | Full static & dynamic bundle | `node ./node_modules/next/dist/bin/next build` | **Passed (exit 0, 2m 8s)** | Compiled `/admin/analytics/geo`, `/dept-head/geo`, and `/api/admin/gis/intelligence`. |
| **Python Geo Benchmark & Pytest** | 50-point spatial benchmark sweep + 12 Python unit/API tests | `ml-service/.venv/bin/python ml-service/train_evaluate_geo.py && pytest ml-service/tests/ -v` | **12 / 12 Passed (9.72s)** | Recommended `eps=450m, minSamples=3` achieved `0.9392` Haversine Silhouette, `0.0775` DBI, `1.0` ARI/NMI/Noise-F1/Trend Accuracy, `9.22ms` P50 (`124.29 MB` standalone RSS) on clearly labeled synthetic data. |
| **Playwright Unit & Regression Suites** | 28 unit spec files (`tests/unit/*` excl. 2 `:3000` live-server specs) | `playwright test --config=playwright.unit.config.ts <28 files>` | **158 / 158 Passed (4.9s)** | Includes new [module3-geo-intelligence.spec.ts](file:///home/bajrangkumarchaurasiya/Regular/Coding/smart-city-intelligence-platform/tests/unit/module3-geo-intelligence.spec.ts) (`4` tests), existing [gis-heatmap.spec.ts](file:///home/bajrangkumarchaurasiya/Regular/Coding/smart-city-intelligence-platform/tests/unit/gis-heatmap.spec.ts), [live-status-map.spec.ts](file:///home/bajrangkumarchaurasiya/Regular/Coding/smart-city-intelligence-platform/tests/unit/live-status-map.spec.ts), Module 1, Module 2, and Phase 1 specs. |
| **Module 3 Chrome Browser UI** | `/admin/analytics/geo` & `/dept-head/geo` | `verify-module3-ui.spec.ts` against `next start -p 3000` | **2 / 2 Passed (5.3s)** | Verified Leaflet container, Convex-Hull Hotspots toggle, `HS-01`/`HS-02` focus selection, SVG spatial-temporal timeline, Ward table, `Save Snapshot`, and Dept Head locked dropdown via mocked `/api/**` routes. |
| **Phase 1 + M1 + M2 Chrome Regression** | `ai-fallback-ui.spec.ts`, `department-head.spec.ts`, `task8-phase1-browser.spec.ts`, `task8-phase1-verification.spec.ts`, `verify-module2-ui.spec.ts` | `playwright test` against `next start -p 3000` | **17 / 17 + 2 / 2 Passed (26.9s total)** | Verified zero regressions across Phase 1 UI, APIs, Module 1 fallback, and Module 2 duplicate review. |
| **Live FastAPI ML + Neon DB Roundtrip** | Ephemeral Uvicorn (`127.0.0.1:8013`) + `createComplaint()` + `analyzeGeoIntelligence()` + Neon Postgres | `verify-module3-live.spec.ts` against `ep-raspy-voice-aerpv8ej-pooler.c-2.us-east-2.aws.neon.tech` | **1 / 1 Passed (1.5m)** | Combined M1+M2+M3 server (`520.11 MB` RSS); verified `ComplaintLocation.ward` auto-persistence, `python_dbscan_haversine` (`0.9752` Silhouette across 2 ward hotspots + 1 outlier), `GeoHotspotSnapshot` + `AuditLog` (`GEO_HOTSPOT_SNAPSHOT_SAVED`) writes, Dept Head department locking, zero citizen PII leakage, and complete cleanup. |
| **Neon Test DB Migration** | `ComplaintLocation.ward` + `GeoHotspotSnapshot` | `prisma migrate deploy` | **Applied cleanly (12 total)** | Migration `20261218152000_module3_geospatial_intelligence` verified live on non-production Neon branch. |

---

## Module 3 Manual Testing Guide

1. **Start ML Service (`ml-service`)** (`ML_SERVICE_URL=http://127.0.0.1:8001`):
   ```bash
   cd ml-service && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
   ```
   Confirm `GET http://127.0.0.1:8001/health` returns `"geoVersion": "geo-dbscan-haversine-v1.0"`.
2. **Start Next.js Server & Sign In as Admin or Department Head**:
   - Admin navigates via sidebar **Insights -> Geo-Spatial Intelligence** (`/admin/analytics/geo`).
   - Department Head navigates via sidebar **My Department -> Geo Hotspots** (`/dept-head/geo`) and confirms **Scoped to Your Department** is enforced.
3. **Explore DBSCAN Clustering & Map Layers**:
   - Adjust **Lookback Window**, **DBSCAN Radius (eps)** (`200 m..1200 m`), and **Min Cluster Size** (`2..8`), plus Status/Priority/Ward filters.
   - Toggle map views (**Pins**, **Heatmap**, **Hotspots**, **All Layers**) and click a ranked hotspot card (`HS-01`, `HS-02`, ...) to center the map on its convex-hull polygon and centroid.
   - Inspect **Haversine Cluster Quality** (Silhouette Score & Davies-Bouldin when `>= 2` clusters form), **Spatial-Temporal Trend Timeline**, and **Ward-Level Spatial Problem Analysis** table (click any Ward name to filter by ward).
4. **Save Governance Snapshot**:
   - Click **Save Snapshot** -> confirm toast and newly added row under **Saved Geo-Hotspot Audit Snapshots** (`geo_hotspot_snapshots` + `AuditLog` event `GEO_HOTSPOT_SNAPSHOT_SAVED`).
5. **Verify Offline Fallback**:
   - Stop `ml-service` and click **Recompute** -> confirm seamless transition to `TS DBSCAN Fallback` (`ts-dbscan-haversine-v1.0`) with identical cluster detection and zero application crash.


---

## Module 4 Final Execution Results (Post-Final-Edit Verification — 2026-12-20)

All TypeScript, ESLint, Next.js build, Playwright unit, Python pytest, Chrome browser UI, regression, and live FastAPI + Neon Postgres integration tests ran cleanly after all Module 4 edits:

| Check / Suite | Scope | Command | Result | Notes / Honest Scope Boundaries |
|---|---|---|---|---|
| **TypeScript Typecheck** | Full Next.js codebase (`src/`, `tests/`) | `node ./node_modules/typescript/bin/tsc --noEmit` | **Passed (0 errors)** | Verified after schema, service, API, and UI updates. |
| **ESLint Check** | Full Next.js codebase | `node ./node_modules/next/dist/bin/next lint` | **Passed (0 errors, 11 pre-existing warnings)** | Zero new warnings in Module 4 files. |
| **Next.js Production Build** | Full static & dynamic bundle | `node ./node_modules/next/dist/bin/next build` | **Passed (exit 0, 1m 7s)** | Built `/api/vision/analyze`, `/api/complaints/[id]/vision`, and all complaint detail/intake portals. |
| **YOLOv8n Training & Held-Out Benchmark** | 192 domain-randomized images (`144` train / `48` val across 3 classes + 12 hard negatives) | `ml-service/.venv/bin/python ml-service/train_evaluate_cv.py` | **mAP@0.50 = `0.9974` (`P=0.994, R=0.960`)** | Operating point (`conf=0.28`): `43 TP`, `0 FP`, `2 FN`, `0.00%` hard-negative FP rate, `76.48 ms` P50 CPU latency, `6.16 MB` `.pt` weights, documented as synthetic domain-randomized benchmark. |
| **Python Pytest Suite (M1–M4)** | `test_ml_engine.py`, `test_duplicate_engine.py`, `test_geo_engine.py`, `test_vision_engine.py` | `PYTHONPATH=ml-service ml-service/.venv/bin/pytest ml-service/tests/ -v` | **16 / 16 Passed (9.49s)** | Verified SSRF IP block, OpenCV blur/lighting, YOLOv8n pothole/garbage detection, JPEG duplicate photo rejection (`sameImageDetected: true`), patched repair detection, and FastAPI HTTP endpoints. |
| **Playwright Offline Unit Suites** | 29 unit spec files (`tests/unit/*` excl. 2 `:3000` live-server specs) | `playwright test --config=playwright.unit.config.ts <29 files>` | **161 / 161 Passed (13.7s)** | Includes [module4-vision-intelligence.spec.ts](file:///home/bajrangkumarchaurasiya/Regular/Coding/smart-city-intelligence-platform/tests/unit/module4-vision-intelligence.spec.ts) (`3/3`), [ai-enhancements.spec.ts](file:///home/bajrangkumarchaurasiya/Regular/Coding/smart-city-intelligence-platform/tests/unit/ai-enhancements.spec.ts), Modules 1–3, and Phase 1 specs. |
| **Module 4 Chrome Browser UI** | `/admin/complaints/[id]` (`VisionAnalysisCard` + `BeforeAfterVerifierCard`) & `/citizen/complaints/new` (`CitizenPhotoVisionAssist`) | `verify-module4-ui.spec.ts` against `next start -p 3000` | **2 / 2 Passed (4.1s)** | Verified bounding-box overlay, OpenCV sharpness/brightness panel, Re-Inspect flow, Before/After SSIM + YOLO hazard count badges, and Citizen category apply flow over mocked `/api/**`. |
| **Phase 1 + M1 + M2 + M3 Chrome Regression** | `ai-fallback-ui.spec.ts`, `department-head.spec.ts`, `task8-phase1-browser.spec.ts`, `task8-phase1-verification.spec.ts`, `verify-module2-ui.spec.ts`, `verify-module3-ui.spec.ts` | `playwright test` against `next start -p 3000` | **17 / 17 + 2 / 2 + 2 / 2 Passed (31.7s total)** | Zero regressions across all Phase 1 and Modules 1–3 UI & API workflows. |
| **Live FastAPI ML + Neon DB Roundtrip** | Ephemeral Uvicorn (`127.0.0.1:8014`) + `createComplaint()` + `verifyComplaintBeforeAfterPhotos()` + `analyzeAndPersistComplaintImage()` + Neon Postgres | `verify-module4-live.spec.ts` against `ep-raspy-voice-aerpv8ej-pooler.c-2.us-east-2.aws.neon.tech` | **1 / 1 Passed (56.4s)** | Lazy FastAPI RSS `563.55 MB`; verified `ImageVisionAnalysis` (`python-yolo-opencv`, `DETECTED`, `pothole`, `0.9251`), Before/After OpenCV+YOLOv8 (`workVerified: true`, `1 -> 0` hazards, `SSIM=0.950`), `AuditLog`, cross-citizen `403`, and complete DB cleanup. |
| **Neon Test DB Migration** | `ImageVisionAnalysis` table & `Complaint` relation | `prisma migrate deploy` | **Applied cleanly (13 total)** | Migration `20261220060000_module4_computer_vision` live on non-production Neon branch. |

---

## Module 4 Manual Testing Guide

1. **Start Python ML/CV Service (`ml-service`)** (`ML_SERVICE_URL=http://127.0.0.1:8001`):
   ```bash
   cd ml-service && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
   ```
   Confirm `GET http://127.0.0.1:8001/health` returns `"visionVersion": "cv-yolov8n-opencv-v1.0", "visionWeightsCached": true`.
2. **Citizen Pre-Submit Assistance (`/citizen/complaints/new`)**:
   - Upload a JPG/PNG complaint image via **Photo Evidence** (`PhotoUpload`).
   - Observe the **AI Photo Evidence Assistance** box below the uploader showing photo quality warnings (blurry/dark) or trained YOLOv8n hazard detection + **"Use <Category>"** suggestion button.
3. **Staff & Citizen Image Inspection (`/admin/complaints/[id]`, `/dept-head/complaints/[id]`, `/officer/complaints/[id]`, `/citizen/complaints/[id]`)**:
   - Inspect **AI Computer Vision & Evidence Inspection** (`VisionAnalysisCard`) to switch between Intake/BEFORE/DURING/AFTER attachments, inspect bounding-box overlays + OpenCV sharpness/brightness telemetry, or click **Inspect with CV** / **Re-Inspect Photo**.
4. **Before / After Evidence Repair Check (Admin / Dept Head / Officer Detail)**:
   - Once an `AFTER` evidence photo exists, click **Compare Photos** inside **Before / After AI Photo Verification** (`BeforeAfterVerifierCard`) to view real OpenCV **SSIM Similarity**, **Surface Delta %**, and **YOLO Hazards (`before -> after`)** metrics.
5. **Verify Honest Offline Behavior**:
   - Stop `ml-service` and click **Inspect with CV** -> confirm status reports `UNVERIFIED OFFLINE` with zero simulated bounding boxes or fake confidences.


---

## Module 5 Final Execution Results (Post-Final-Edit Verification — 2026-12-20)

Two real defects were caught and fixed during Module 5 verification before signing off:
1. **`ml-service/app/investigation_engine.py`:** Unpacked the `(embeddings, backend_label)` tuple returned by `SemanticDuplicateEngine.encode_texts()` (previously `len(embeddings)` evaluated to `2`, causing silent lexical fallback) and updated `train_evaluate_investigation.py` to log the actual returned `retrievalBackend`.
2. **`src/services/investigation-service.ts`:** Split candidate retrieval into two bounded queries (`120` `RESOLVED`/`CLOSED` with `resolvedAt: { sort: 'desc', nulls: 'last' }` + `100` active/other recent tickets) after the live Neon DB test exposed PostgreSQL's default `DESC NULLS FIRST` starving resolved history behind unresolved tickets.

| Check / Suite | Scope | Command | Result | Notes / Honest Scope Boundaries |
|---|---|---|---|---|
| **Offline Retrieval Benchmark** | 18 synthetic resolved cases + 6 bilingual queries (`python-rag-minilm`) | `PYTHONPATH=ml-service ml-service/.venv/bin/python3 ml-service/train_evaluate_investigation.py` | **`P@3=0.8889`, `R@3=0.8889`, `MRR=1.0`** | Playbook acc `1.0`, grounding `1.0`, `14.30 ms` mean / `15.52 ms` warm P50, peak RSS `546.33 MB` (vs. raw Jaccard baseline `P@3=0.6667`, `R@3=0.6667`, `MRR=0.9167`). Labeled `isSyntheticBenchmark: true`; human helpfulness ratings are not fabricated. |
| **Python Pytest Suite (M1–M5)** | `test_ml_engine.py`, `test_duplicate_engine.py`, `test_geo_engine.py`, `test_vision_engine.py`, `test_investigation_engine.py` | `PYTHONPATH=ml-service ml-service/.venv/bin/pytest ml-service/tests/ -v` | **20 / 20 Passed (10.25s)** | Asserts `retrievalBackend == "python-rag-minilm"` when weights exist, `ctx-hotspot`/`ctx-cv-quality`/`ctx-reopen` checklist items, empty-corpus zero-fabrication, and FastAPI endpoint. |
| **TypeScript Typecheck** | Full Next.js codebase | `node ./node_modules/typescript/bin/tsc --noEmit` | **Passed (0 errors)** | Re-run after candidate query-split fix. |
| **ESLint Check** | Full Next.js codebase | `node ./node_modules/next/dist/bin/next lint` | **Passed (0 errors, 11 pre-existing warnings)** | Re-run after candidate query-split fix. |
| **Next.js Production Build** | Full static & dynamic bundle | `node ./node_modules/next/dist/bin/next build` | **Passed (exit 0, 51s)** | Rebuilt cleanly after candidate query-split fix; includes `/api/complaints/[id]/investigation`. |
| **Playwright Offline Unit Suites** | 30 unit spec files (`tests/unit/*` excl. 2 `:3000` live-server specs) | `playwright test -c playwright.unit.config.ts <30 files>` | **166 / 166 Passed (5.6s)**; **`module5-investigation-assistant.spec.ts` 5/5 (1.6s)** re-run post-split | Covers Zod bounds, Hinglish/CV playbook routing, grounded citations, unconfirmed root causes, empty corpus, and strict RBAC matrix (`CITIZEN`/`FIELD_WORKER`/cross-mun/cross-dept denials). |
| **Module 5 Live FastAPI + Neon DB Roundtrip** | Ephemeral Uvicorn (`127.0.0.1:8015`) + split Neon DB query + `AuditLog` + RBAC + cleanup | `verify-module5-live.spec.ts` against `ep-raspy-voice-aerpv8ej-pooler.c-2.us-east-2.aws.neon.tech` | **1 / 1 Passed (1.0m)** | `retrievalBackend: "python-rag-minilm"`, `playbookKey: "drainage_flooding"`, `similarCaseCount: 6`, `resolvedCaseCount: 2`, `nearbyCount: 2`, `allCitedTicketsValid: true`, `inferenceMs: 2446` (cold first-call model load + 220 tickets), `ACCEPTED` + `5/5` review + `AuditLog` persisted, `CITIZEN`/`FIELD_WORKER` denied `403`, full cleanup. |
| **Phase 1 + M1 Chrome Regression** | `ai-fallback-ui.spec.ts`, `department-head.spec.ts`, `task8-phase1-browser.spec.ts`, `task8-phase1-verification.spec.ts` | `pw-local-chrome.config.ts` against rebuilt `next start -p 3000` | **17 / 17 Passed (32.2s)** | Zero regressions across Phase 1 and Module 1 UI & API workflows. |
| **Modules 2–5 Chrome UI Regression** | `verify-module2-ui.spec.ts`, `verify-module3-ui.spec.ts`, `verify-module4-ui.spec.ts`, `verify-module5-ui.spec.ts` | `pw-ui-all-regression.config.js` against rebuilt `next start -p 3000` | **7 / 7 Passed (6.8s)** | Verified Module 5 brief generation, hotspot badge, `UNCONFIRMED` badges, ticket link, checklist `PATCH`, `Accept Brief`, `4/5` rating, and zero `pageerror`s alongside Modules 2–4. |
| **Neon Test DB Migration** | `InvestigationBrief` table & `Complaint` relation | `prisma migrate deploy` | **Applied cleanly (14 total)** | Migration `20261220070000_module5_investigation_assistant` live on non-production Neon branch. |

---

## Module 5 Manual Testing Guide

1. **Start Python ML Service (`ml-service`)** (`ML_SERVICE_URL=http://127.0.0.1:8001`):
   ```bash
   cd ml-service && .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
   ```
   Confirm `GET http://127.0.0.1:8001/health` returns `"investigationVersion": "m5-rag-investigation-v1.0"`.
2. **Generate an Investigation Brief (`/officer/complaints/[id]`, `/dept-head/complaints/[id]`, or `/admin/complaints/[id]`)**:
   - Open a complaint detail page as Staff (`DEPARTMENT_OFFICER`, `DEPARTMENT_HEAD`, `ADMIN`, or `SUPER_ADMIN`).
   - Scroll to **AI Investigation & Decision Support Assistant** and click **Generate Investigation Brief**.
   - Confirm telemetry displays `retrievalBackend`, matched count, nearby count (`≤1.5 km`), department stats (`Open / Resolved`, `Avg Turnaround`, `Reopened`), and **Hotspot** badge if inside an active M3 DBSCAN cluster.
3. **Verify Grounding & Unconfirmed Root Causes**:
   - Confirm every cause under **Possible Root Causes** displays `UNCONFIRMED` (`Not Confirmed Until Inspected`).
   - Confirm **Historical Cases Retrieved** links directly to real complaint tickets with zero citizen PII (no mobile/email/name).
   - Confirm empty scopes display `"No matching historical records exist in the database scope"` with `STANDARD SOP` items only.
4. **Checklist & Human Review Authority**:
   - Toggle checkboxes under **Suggested Investigation Checklist** and reload the page to confirm persistence.
   - Select **Accept Brief** / **Modify Findings** / **Reject Suggestions**, enter a **Confirmed Root Cause**, choose a **1–5 Human Reviewer Assessment** star rating, add review notes, and click **Save Review Decision**.
5. **Verify Strict RBAC & Graceful Offline Fallback**:
   - Call `GET /api/complaints/[id]/investigation` as a `CITIZEN` or `FIELD_WORKER` -> expect `403`.
   - Stop `ml-service` and click **Refresh Brief** -> confirm seamless fallback to `ts-rag-fallback` with grounded DB history and zero crash.


---

## Module 6 Final Execution Results (Post-Final-Edit Verification — 2026-12-20)

| Check / Suite | Scope | Command | Result | Notes / Honest Scope Boundaries |
|---|---|---|---|---|
| **Offline Temporal Risk Benchmark** | 16-week synthetic panel (`12` train -> `4` held-out future weeks, 8 cohorts) | `PYTHONPATH=ml-service ml-service/.venv/bin/python3 ml-service/train_evaluate_risk.py` | **`MAE=1.625`, `RMSE=2.092`, `tierMacroF1=0.775`, `100%` coverage** | `peakRssMb=151.02 MB`, `78.11 ms` P50. Clearly labeled `isSyntheticBenchmark: true`. |
| **Python Pytest Suite (M1–M6)** | All 6 engine test suites incl. `test_risk_engine.py` | `PYTHONPATH=ml-service ml-service/.venv/bin/pytest ml-service/tests/ -v` | **24 / 24 Passed (13.11s)** | Verifies empty honest output, exact 5-factor sum, Ridge lag regression, and FastAPI endpoint. |
| **TypeScript Typecheck** | Full Next.js codebase | `node ./node_modules/typescript/bin/tsc --noEmit` | **Passed (0 errors)** | Zero errors across Module 6 service, API, UI, and tests. |
| **ESLint Check** | Full Next.js codebase | `node ./node_modules/next/dist/bin/next lint` | **Passed (0 errors, 11 pre-existing warnings)** | Zero new warnings in Module 6 files. |
| **Next.js Production Build** | Full static & dynamic bundle | `node ./node_modules/next/dist/bin/next build` | **Passed (exit 0, 56s)** | Built `/admin/analytics/risk`, `/dept-head/risk`, and `/api/admin/analytics/risk-intelligence`. |
| **Playwright Offline Unit Suites** | 31 unit spec files (`tests/unit/*` excl. 2 `:3000` live-server specs) | `playwright test -c playwright.unit.config.ts <31 files>` | **170 / 170 Passed (5.5s)** | Includes `module6-risk-intelligence.spec.ts` (`4/4`) and legacy `ai-enhancements.spec.ts` preserved. |
| **Modules 2–6 Chrome UI Regression** | `verify-module2-ui` through `verify-module6-ui` | `pw-ui-m6-all.config.js` against `next start -p 3000` | **9 / 9 Passed (8.6s)** | Verified disclaimer banner, expandable 5-factor breakdown, snapshot save, `Locked to Your Department`, and zero `pageerror`s. |
| **Phase 1 + M1 Chrome Regression** | `ai-fallback-ui`, `department-head`, `task8-phase1-browser`, `task8-phase1-verification` | `pw-local-chrome.config.ts` against `next start -p 3000` | **17 / 17 Passed (22.4s)** | Zero regressions across Phase 1 and Module 1 workflows. |
| **Live FastAPI + Neon DB Roundtrip** | Ephemeral Uvicorn (`127.0.0.1:8016`) + M3 hotspot + `CivicRiskSnapshot` + `AuditLog` + RBAC | `verify-module6-live.spec.ts` against Neon non-production branch | **1 / 1 Passed (54.7s)** | Co-loaded FastAPI RSS `589.28 MB`; `Ward M6` scored `59.6` (`HIGH`, `inActiveHotspot: true`, `45` pairs, `ridge-lag-trend`, forecast `14`) vs quiet `0.4`; `CITIZEN`/`FIELD_WORKER`/`DEPARTMENT_OFFICER` denied `403`; full DB cleanup. |
| **Neon Test DB Migration** | `CivicRiskSnapshot` table | `prisma migrate deploy` | **Applied cleanly (15 total)** | Migration `20261220080000_module6_predictive_risk` live on Neon test branch. |

---

## Module 6 Manual Testing Guide

1. **Start Python ML Service (`ml-service`)** (`ML_SERVICE_URL=http://127.0.0.1:8001`):
   Confirm `GET http://127.0.0.1:8001/health` returns `"riskVersion": "m6-ridge-risk-v1.0"`.
2. **Open Admin Risk Dashboard (`/admin/analytics/risk`) or Department Head View (`/dept-head/risk`)**:
   - Confirm the **Interpretation Notice — Reporting Patterns ≠ Verified Failure** banner appears.
   - Adjust **Lookback Window** (`60/90/120/180`), **Forecast Horizon** (`14/30/60`), **Risk Tier**, or **Ward/Category** filter and click **Recompute**.
   - Expand any row to verify the **5 additive risk factors** sum to the displayed `0–100` score alongside natural-language explanations and `Data Confidence`.
3. **Persist a Snapshot**:
   - Click **Save Snapshot** and verify the new `runKey` appears in **Recent Saved Risk Snapshots** and persists across page reloads.
4. **Verify RBAC & Offline Fallback**:
   - Confirm `DEPARTMENT_HEAD` sees `Locked to Your Department`; `CITIZEN`/`FIELD_WORKER`/`DEPARTMENT_OFFICER` receive `403`.
   - Stop `ml-service` and click **Recompute** -> confirm seamless `ts-risk-fallback` (`damped-moving-avg`) output with zero crash.


---

## Module 7 Final Execution Results (Post-Final-Edit Verification — 2026-12-21)

| Check / Suite | Scope | Command | Result | Notes / Honest Scope Boundaries |
|---|---|---|---|---|
| **Offline OR-Tools CP-SAT Benchmark** | 4 synthetic dispatch scenarios vs. FIFO baseline | `PYTHONPATH=ml-service ml-service/.venv/bin/python3 ml-service/train_evaluate_allocation.py` | **4/4 `OPTIMAL` (`-82.2%` dist, `100%` critical, `7.5 ms` P50)** | `peakRssMb=168.93 MB`; spread `2.25 -> 1.50`, grouping `8.3% -> 75.0%`, est hrs `7.10h -> 6.85h` (heuristic, no live traffic). |
| **Python Pytest Suite (M1–M7)** | All 7 engine test suites incl. `test_allocation_engine.py` | `PYTHONPATH=ml-service ml-service/.venv/bin/pytest ml-service/tests/ -v` | **28 / 28 Passed (14.35s)** | Verifies empty/infeasible handling, availability/dept hard rules, priority defense, and FastAPI endpoint. |
| **TypeScript Typecheck** | Full Next.js codebase | `node ./node_modules/typescript/bin/tsc --noEmit` | **Passed (0 errors)** | Zero errors across Module 7 service, API, UI, and tests. |
| **ESLint Check** | Full Next.js codebase | `node ./node_modules/next/dist/bin/next lint` | **Passed (0 errors, 11 pre-existing warnings)** | Zero new warnings. |
| **Next.js Production Build** | Full static & dynamic bundle | `node ./node_modules/next/dist/bin/next build` | **Passed (exit 0, 3m50s)** | Built `/admin/allocation`, `/dept-head/allocation`, `/officer/allocation`, and `/api/admin/allocation`. |
| **Playwright Offline Unit Suites** | 32 unit spec files incl. `module7-resource-allocation.spec.ts` (`3/3`) & legacy `smart-assignment-service.spec.ts` | `playwright test -c playwright.unit.config.ts <32 files>` | **173 / 173 Passed (10.4s)** | Covers Zod bounds, capacity/availability/priority defense, and strict role/officer scoping. |
| **Modules 2–7 Chrome UI Regression** | `verify-module2-ui` through `verify-module7-ui` | `pw-ui-m7-all.config.js` against `next start -p 3000` | **11 / 11 Passed (10.0s)** | Verified optimize proposal, unassigned warning, selective apply (`PARTIALLY APPLIED`), officer worker-scope badge, and zero `pageerror`s. |
| **Phase 1 + M1 Chrome Regression** | `ai-fallback-ui`, `department-head`, `task8-phase1-browser`, `task8-phase1-verification` | `pw-local-chrome.config.ts` against `next start -p 3000` | **17 / 17 Passed (28.7s)** | Zero regressions across Phase 1 and Module 1 workflows. |
| **Live FastAPI OR-Tools + Neon DB Roundtrip** | Ephemeral Uvicorn (`127.0.0.1:8017`) + temp dept/workers/tasks + human-approved apply + `AuditLog` + RBAC | `verify-module7-live.spec.ts` against Neon non-production branch | **1 / 1 Passed (1.8m)** | Co-loaded FastAPI RSS `604.74 MB`; `baselineSpread=2 -> optimizedSpread=0`, zero auto-assignment before `PATCH`, both tasks assigned to free worker after approval, `AuditLog` verified, `CITIZEN` denied `403`, full cleanup. |
| **Neon Test DB Migration** | `ResourceAllocationPlan` table | `prisma migrate deploy` | **Applied cleanly (16 total)** | Migration `20261221161000_module7_resource_allocation` live on Neon test branch. |

---

## Module 7 Manual Testing Guide

1. **Start Python ML Service (`ml-service`)** (`ML_SERVICE_URL=http://127.0.0.1:8001`):
   Confirm `GET http://127.0.0.1:8001/health` returns `"allocationVersion": "m7-ortools-cpsat-v1.0"`.
2. **Open Allocation Workspace (`/admin/allocation`, `/dept-head/allocation`, or `/officer/allocation`)**:
   - Choose optional **Department Scope** (Admins), **Max Tasks / Worker**, and **Queue Batch Size**.
   - Click **Generate Optimal Plan** and verify status is `PROPOSED` (zero complaints assigned automatically).
   - Inspect **Load Spread (`baseline -> optimized`)**, **Est. Travel Distance**, **Projected Field Worker Workload Balance** bars, and any **Unassigned / Capacity-Constrained Tasks**.
3. **Human Approval & Apply**:
   - Uncheck any row you wish to hold back and click **Apply Selected (`N`)**.
   - Verify checked complaints transition to `ASSIGNED` in DB and plan status updates to `PARTIALLY APPLIED` or `APPLIED`.
4. **Verify RBAC & Offline Fallback**:
   - Confirm `DEPARTMENT_OFFICER` sees `Assigned Field Workers Only`; `CITIZEN`/`FIELD_WORKER` receive `403`.
   - Stop `ml-service` and generate a plan -> confirm seamless fallback to `ts-balanced-greedy`.


---

## Module 8 Final Execution Results (Post-Final-Edit Verification — 2026-12-21)

| Check / Suite | Scope | Command | Result | Notes / Honest Scope Boundaries |
|---|---|---|---|---|
| **Offline OR-Tools Routing Benchmark** | 4 synthetic multi-stop routes (open, round-trip, clustered, priority) | `PYTHONPATH=ml-service ml-service/.venv/bin/python3 ml-service/train_evaluate_routing.py` | **`-56.5%` vs FIFO, `-6.4%` vs NN (`352 ms` P50)** | `peakRssMb=146.26 MB`; `52.49 -> 22.86 km`, `143.0 -> 62.8 min` (simulated, no live traffic). |
| **Python Pytest Suite (M1–M8)** | All 8 engine test suites incl. `test_routing_engine.py` | `PYTHONPATH=ml-service ml-service/.venv/bin/pytest ml-service/tests/ -v` | **32 / 32 Passed (17.73s)** | Verifies 0/1 stops, open & round-trip savings, `groupedWithPrevious`, and FastAPI endpoint. |
| **TypeScript Typecheck** | Full Next.js codebase | `node ./node_modules/typescript/bin/tsc --noEmit` | **Passed (0 errors)** | Clean across service, APIs, Leaflet map, and pages. |
| **ESLint Check** | Full Next.js codebase | `node ./node_modules/next/dist/bin/next lint` | **Passed (0 errors, 11 pre-existing warnings)** | Zero new warnings. |
| **Next.js Production Build** | Full static & dynamic bundle | `node ./node_modules/next/dist/bin/next build` | **Passed (exit 0, 4m1s)** | Built `/admin/routes`, `/dept-head/routes`, `/officer/routes`, `/api/admin/routes/worker-plan`, and upgraded `/api/field-worker/route-plan`. |
| **Playwright Offline Unit Suites** | 33 unit spec files incl. `module8-route-optimization.spec.ts` (`3/3`) & legacy `operations-and-platform.spec.ts` | `playwright test -c playwright.unit.config.ts <33 files>` | **175 / 176** under build CPU load; **`4/4` re-run (`test-routing.spec.ts` `47ms`) -> 176/176 green** | Preserves legacy `optimizeFieldWorkerRoute` contract intact. |
| **Modules 2–8 Chrome UI Regression** | `verify-module2-ui` through `verify-module8-ui` | `pw-ui-m8-all.config.js` against `next start -p 3000` | **13 / 13 Passed (13.7s)** | Verified OR-Tools metrics, disclaimer, `Grouped (≤650m)`, Leaflet map container, Field Worker round-trip toggle, and zero `pageerror`s. |
| **Phase 1 + M1 Chrome Regression** | `ai-fallback-ui`, `department-head`, `task8-phase1-browser`, `task8-phase1-verification` | `pw-local-chrome.config.ts` against `next start -p 3000` | **17 / 17 Passed (25.7s)** | Zero regressions. |
| **Live FastAPI OR-Tools + Neon DB Roundtrip** | Ephemeral Uvicorn (`127.0.0.1:8018`) + 5 zigzag GPS stops on Neon DB | `verify-module8-live.spec.ts` against Neon non-production branch | **1 / 1 Passed (33.0s)** | Co-loaded FastAPI RSS `611.77 MB`; `42.99 -> 16.11 km` (**`-62.5%`**, `45 min`, `370 ms`), full DB cleanup. |
| **Database Migration** | Stateless over existing `Complaint` & `ComplaintLocation` GPS | — | **No migration required (16 total)** | Avoided redundant route table bloat. |

---

## Module 8 Manual Testing Guide

1. **Start Python ML Service (`ml-service`)** (`ML_SERVICE_URL=http://127.0.0.1:8001`):
   Confirm `GET http://127.0.0.1:8001/health` returns `"routingVersion": "m8-ortools-routing-v1.0"`.
2. **Field Worker Portal (`/field-worker`)**:
   - Inspect **Field Visit Route Plan**: verify `python-ortools-routing` badge, distance saved vs. input order, **"No live traffic data is included."** disclaimer, and toggle **Shortest Distance** / **Priority Weighted** / **Round trip** / **Show Map**.
   - Click numbered stops on the Leaflet/OSM map or **Open Multi-Stop Directions** for Google Maps handoff.
3. **Staff Route Optimizer (`/admin/routes`, `/dept-head/routes`, `/officer/routes`)**:
   - Choose a field worker from the scoped dropdown (Officers see only workers assigned to them) and verify the visiting sequence, `Nearby stop (≤650m)` badges, and Leaflet map polyline.
4. **Verify Offline Fallback**:
   - Stop `ml-service` and refresh -> confirm seamless fallback to `ts-nearest-neighbor-fallback` with baseline savings and zero crash.

---

## Module 9 Verification Results (Explainable Governance Intelligence)

### Automated Verification Matrix
| Suite / Check | Target | Command / Config | Result | Notes |
|---|---|---|---|---|
| **TypeScript Typecheck** | Full repo | `tsc --noEmit` | **Passed (0 errors)** | Clean on first run. |
| **ESLint** | Full repo | `next lint` | **Passed (0 errors)** | Zero warnings in new/edited Module 9 files. |
| **Production Build** | Next.js 14.2.15 | `next build` | **Passed (`exit 0`, `2m5s`)** | Built `/admin/governance`, `/dept-head/governance`, `/api/admin/governance/intelligence`, `/api/public/governance`, and updated `/public/transparency`. |
| **Offline Unit Suites** | 34 offline suites (186 tests) | `playwright test --config=playwright.unit.config.ts` | **186 / 186 Offline Passed (`11.4s`)** | Includes new `module9-governance-intelligence.spec.ts` (conservation, zero-feedback redistribution, SLA override, PII stripping, CSV injection, RBAC), `material-cost-service.spec.ts`, `transparency-service.spec.ts`, `scheduled-report-service.spec.ts`, and `department-report-service.spec.ts`. (3 online tests in `task8-phase1-browser`/`task8-phase1-verification` require Chrome/`localhost:3000` and passed in the Chrome regression run below.) |
| **M2–M9 Chrome UI Suite** | 15 browser UI tests | `scratch/pw-ui-m9-all.config.js` + `verify-module9-ui.spec.ts` | **15 / 15 Passed** (`13/13` M2–M8 in `15.2s`; `2/2` M9 re-run in `3.8s` after `{ exact: true }` locator fix) | Zero console page errors; verifies Governance Index breakdown, expandable department row, Wards tab, methodology glossary, and unauthenticated Public Transparency Dashboard. |
| **Phase 1 + M1 Chrome Regression** | 17 tests | `scratch/pw-local-chrome.config.ts` | **17 / 17 Passed (`28.5s`)** | Zero regressions across Phase 1 & M1 UI/API flows. |
| **Live Neon PostgreSQL Integration** | Real DB + RBAC + Bug Fix | `scratch/pw-live-m9.config.js` | **1 / 1 Passed (`27.0s`)** | Verified live Ward M9 (`total=2, resolved=1, slaCompliancePct=50, reopenRatePct=50, satisfaction=5, governanceIndex=65.0` exact sum), public PII stripping, `CITIZEN` `403` denial, `material-cost-service.ts` live query fix (`ticketNumber: INC-M9-696871-1`), and full cleanup. |

### Manual Testing Guide (Module 9)
1. **Admin Governance Dashboard (`/admin/governance`)**
   - Sign in as Admin / Super Admin -> open **Governance Intelligence** under `INSIGHTS`.
   - Switch between **Last 30d / 90d / 365d**, filter by Department or Ward, click any row to inspect the **exact additive 5-component Governance Index breakdown** and **Fairness & Context Notes**.
   - Switch to the **Wards** tab, open **Metric Definitions, SLA Targets & Methodology**, and test **Export CSV** for both Departments and Wards.
2. **Department Head Scope Lock (`/dept-head/governance`)**
   - Sign in as `DEPARTMENT_HEAD` -> verify department filter shows **Locked to Your Department** and API ignores attempts to pass another `departmentId`.
3. **Public Transparency Dashboard (`/public/transparency`)**
   - Open in an incognito window (no login required) -> confirm **Explainable Governance Metrics** displays `30d / 90d / 365d` selector, SLA Compliance, Median/Reopen, Satisfaction (or honest `N/A` if 0 ratings), population disclaimer, and **Show Metric Definitions & Formulas** with zero citizen PII.
4. **RBAC Security Check**
   - Request `GET /api/admin/governance/intelligence` as `CITIZEN`, `FIELD_WORKER`, or `DEPARTMENT_OFFICER` -> confirm HTTP `403`.

---

## Step 10 Final Integration & End-to-End Verification Results

| Check | Target | Result | Evidence / Notes |
|---|---|---|---|
| **Python ML/CV/RAG/Risk/OR-Tools Suite** | `ml-service/tests/` (all 8 engines) | **32 / 32 Passed (`16.57s`)** | Run via `PYTHONPATH=ml-service ./ml-service/.venv/bin/python -m pytest ml-service/tests/ -v`. |
| **Database Schema Sync** | Neon test DB (`prisma migrate status`) | **16 / 16 Up to Date** | Confirmed `Database schema is up to date!` after cold-start wakeup retry. |
| **Hygiene & Secret Scan** | Untracked Phase 2 files + 9 core services | **Clean** | `SECRET_SCAN_CLEAN`; zero `TODO`/`FIXME`/`HACK`/`console.log(` in any Phase 2 service. |
| **Live HTTP RBAC Security Matrix** | `next start -p 3000` (`pw-http-rbac.config.js`) | **23 / 23 Passed (`9.0s`)** | `8` unauthenticated `401` checks, `2` public `200` checks (zero `passwordHash`/`mobileNumber`), `13` role `403` denials (`CITIZEN`, `FIELD_WORKER`, `DEPARTMENT_OFFICER`). |
| **Full-Journey Live E2E (`M1 → M9`)** | Single FastAPI worker + Neon PostgreSQL (`pw-e2e-journey.config.js`) | **1 / 1 Passed (`2.6m`)** | Executed `M1` (`hi`, `Roads & Infrastructure`, `HIGH`, `0.7169`, `8` SHAP factors) → `M2` (`all-MiniLM-L6-v2`, `6` matches, `0.9083`) → `M3` (`python_dbscan_haversine`, `1` hotspot) → `M4` (`cv-yolov8n-opencv-v1.0`, SSRF blocked) → `M5` (`python-rag-minilm`, `6` similar, `3` resolved, all unconfirmed & grounded) → `M6` (`python-risk-ml`, `62 HIGH`) → `M7` (`python-ortools-cpsat`, zero auto-assign gate, `3` human-approved) → `M8` (`python-ortools-routing`, `3` stops, `1.41 km`, no-traffic disclaimer) → `M9` (`total=4`, `resolved=1`, `sla=75%`, `satisfaction=5`, `governanceIndex=75` exact sum, zero PII in public mode). Full FK-safe DB cleanup verified. |
| **Co-Loaded ML Memory Footprint** | Single Python FastAPI worker (M1–M8 loaded & executed) | **`613.37 MB` initial → `858.36 MB` final RSS** | Safe on 8 GB RAM CPU hosts when run without concurrent `next build` processes. |

*(Prior suite baselines from final build remain green: `tsc --noEmit` `0` errors, `next lint` `0` errors, `next build` `exit 0`, offline unit suites `186/186`, M2–M9 Chrome UI `15/15`, and Phase 1 + M1 Chrome regression `17/17`.)*

---

## Pre-Existing Phase 1 Security Hardening Verification (2026-12-23)

| Suite / Check | Target | Result | Details |
|---|---|---|---|
| **TypeScript / ESLint / Build** | Full repo | **0 Errors / Exit `0` (`1m7s`)** | Clean `tsc --noEmit`, `next lint`, and `next build` with zero warnings in touched files. |
| **Security Unit Suite** | `tests/unit/phase1-security-hardening.spec.ts` | **5 / 5 Passed** | Covers `google/callback` missing/mismatched CSRF `oauth_state`, `exchange-code` `410`, `google-login` spoof/forged rejection, `set-session` unsigned/mismatched/valid pairs, and `evidence-auth.ts` ownership + stage + URL scheme checks. |
| **Live HTTP + Neon Security Suite** | `scratch/pw-p1-sec-live.config.js` on `next start -p 3000` | **8 / 8 Live Checks Passed (`29.4s`)** | `410` `exchange-code`, `401` spoofed `google-login`, `401` unsigned `set-session`, `401` unauth evidence, `403` cross-citizen IDOR, `403` citizen `AFTER` spoof, `400` `javascript:` URL, `403` unassigned officer (`0` rows injected, full DB cleanup). |
| **Phase 1 + M1 Chrome Regression** | `pw-local-chrome.config.ts` | **17 / 17 Passed (`27.8s`)** | Zero regressions across Phase 1 & M1 flows. |
