# Phase 2 Database Changes Log

All database modifications follow `docs/migrations.md`: additive, forward-only PostgreSQL migrations executed via `DIRECT_URL` with zero destructive drops or resets.

---

## Module 1 Changes — Applied (`20261216204000_module1_ai_complaint_intelligence`)
Executed against Neon branch `ep-raspy-voice-aerpv8ej.c-2.us-east-2.aws.neon.tech` (`npx prisma migrate deploy`: 10 migrations applied).

1. **`generator client` (`prisma/schema.prisma`):**
   - Added `"debian-openssl-3.0.x"` to `binaryTargets` (`["native", "rhel-openssl-1.0.x", "rhel-openssl-3.0.x", "debian-openssl-3.0.x"]`) and regenerated Prisma Client `v5.22.0`.
2. **New Enum `AiPredictionEventType`:**
   - `INITIAL_PREDICTION`, `REANALYZED`, `HUMAN_CONFIRMED`, `HUMAN_OVERRIDDEN`, `HUMAN_REJECTED`
3. **`AiPrediction` Additive Columns (`ai_predictions`):**
   - `suggestedSummary` (`TEXT NULL`)
   - `detectedLanguage` (`TEXT NULL`)
   - `modelVersion` (`TEXT NULL`)
   - `explanationJson` (`JSONB NULL`)
   - `overriddenByUserId` (`TEXT NULL`, FK `users.id ON DELETE SET NULL`)
   - `overriddenAt` (`TIMESTAMP(3) NULL`)
   - `overrideReason` (`TEXT NULL`)
   - `inferenceMs` (`INTEGER NULL`)
4. **New Table `AiPredictionHistory` (`ai_prediction_histories`):**
   - Append-only audit trail storing `id`, `complaintId`, `eventType`, `modelName`, `modelVersion`, `provider`, `suggestedCategoryId`, `suggestedDepartmentId`, `suggestedPriority`, `confidenceScore`, `detectedLanguage`, `summary`, `explanationJson`, `actorUserId`, `notes`, `inferenceMs`, `createdAt`.
   - Indexes: `(complaintId, createdAt)` and `(eventType)`.
   - Foreign keys: `complaintId -> complaints.id (ON DELETE CASCADE)`, `actorUserId -> users.id (ON DELETE SET NULL)`.
5. **Existing Schema Columns Newly Populated:**
   - `Complaint.aiRecommendedDepartmentId` now written during creation & re-analysis.
   - `AiPrediction.isRejected` now persisted (`true` on `/api/complaints/[id]/reject-suggestion`, `false` on `/verify-triage` or `/assign` allocation).


---

## Module 2 Changes — Applied (`20261218144500_module2_semantic_duplicate_detection`)
Executed against Neon branch `ep-raspy-voice-aerpv8ej.c-2.us-east-2.aws.neon.tech` (`11` migrations applied, `0` pre-existing rows overwritten in `duplicate_matches`).

1. **New Enum `DuplicateReviewStatus`:**
   - `PENDING_REVIEW`, `CONFIRMED_DUPLICATE`, `LINKED_RELATED`, `DISMISSED`
2. **`DuplicateMatch` Additive Columns (`duplicate_matches`, Reused Existing Model):**
   - `semanticScore` (`DOUBLE PRECISION NULL`)
   - `lexicalScore` (`DOUBLE PRECISION NULL`)
   - `categoryMatch` (`BOOLEAN NOT NULL DEFAULT false`)
   - `geoScore` (`DOUBLE PRECISION NULL`)
   - `geoDistanceMeters` (`DOUBLE PRECISION NULL`)
   - `temporalScore` (`DOUBLE PRECISION NULL`)
   - `modelVersion` (`TEXT NULL`)
   - `reviewStatus` (`DuplicateReviewStatus NOT NULL DEFAULT 'PENDING_REVIEW'`)
   - `reviewedByUserId` (`TEXT NULL`, FK `users.id ON DELETE SET NULL`)
   - `reviewedAt` (`TIMESTAMP(3) NULL`)
   - `reviewNotes` (`TEXT NULL`)
   - `explanationJson` (`JSONB NULL`)
   - `updatedAt` (`TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP`)
   - Unique index on `(complaintId, matchedComplaintId)` + lookup indexes on `(complaintId, similarityScore)`, `(matchedComplaintId)`, `(reviewStatus)`.
3. **New Table `ComplaintCluster` (`complaint_clusters`):**
   - Preserves individual citizen complaints while grouping related issues under `id`, `clusterCode` (`UNIQUE`), `title`, `primaryComplaintId` (`UNIQUE` FK -> `complaints.id ON DELETE SET NULL`), `categoryId`, `departmentId`, `municipalityId`, `centroidLatitude`, `centroidLongitude`, `isActive`, `createdByUserId`, `createdAt`, `updatedAt`.
4. **`Complaint` (`complaints`) Additive Column:**
   - `clusterId` (`TEXT NULL`, FK -> `complaint_clusters.id ON DELETE SET NULL`, indexed).


---

## Module 3 Changes — Applied (`20261218152000_module3_geospatial_intelligence`)
Executed against Neon branch `ep-raspy-voice-aerpv8ej.c-2.us-east-2.aws.neon.tech` (`12` migrations applied, zero destructive operations).

1. **`ComplaintLocation` (`complaint_locations`) Additive Column & Index:**
   - `ward` (`VARCHAR(120) NULL`) storing normalized ward/zone label (`extractWardLabel()`) during complaint creation, indexed (`@@index([ward])`). Existing rows stay safely `NULL` with dynamic runtime fallback.
2. **New Table `GeoHotspotSnapshot` (`geo_hotspot_snapshots`):**
   - Persists DBSCAN spatial clustering snapshots on staff request (`POST /api/admin/gis/intelligence`) with columns `id`, `runKey`, `municipalityId`, `departmentId`, `ward`, `clusterRank`, `label`, `epsMeters`, `minSamples`, `lookbackDays`, `centroidLatitude`, `centroidLongitude`, `radiusMeters`, `areaSqKm`, `complaintCount`, `densityPerSqKm`, `criticalHighCount`, `unresolvedCount`, `dominantCategory`, `dominantDepartment`, `intensityScore`, `trendDirection`, `growthPct`, `centroidDriftMeters`, `silhouetteScore`, `daviesBouldinScore`, `algorithm`, `hullPolygonJson`, `reasonsJson`, `complaintIdsJson`, `computedByUserId`, and `computedAt`.
   - Indexes: `(runKey, clusterRank)`, `(departmentId, computedAt)`, `(municipalityId, computedAt)`, `(ward, computedAt)`.


---

## Module 4 Changes — Applied (`20261220060000_module4_computer_vision`)
Executed against Neon branch `ep-raspy-voice-aerpv8ej.c-2.us-east-2.aws.neon.tech` (`13` migrations applied, zero destructive operations).

1. **New Table `ImageVisionAnalysis` (`image_vision_analyses`) & `Complaint.imageVisionAnalyses` Relation:**
   - Stores persisted YOLOv8n + OpenCV analysis results per complaint image or evidence item: `id`, `complaintId` (FK `complaints.id ON DELETE CASCADE`), `evidenceId`, `imageSourceType` (`INTAKE_IMAGE`, `EVIDENCE_BEFORE`, `EVIDENCE_DURING`, `EVIDENCE_AFTER`), `imageUrlHash` (SHA-256), `imageUrlPreview` (safe hash-abbreviated preview never duplicating raw base64 payloads), `modelName`, `modelVersion`, `provider` (`python-yolo-opencv` | `ts-fallback-unverified`), `status`, `predictedClass`, `suggestedCategory`, `suggestedDepartment`, `detectionCount`, `topConfidence`, `imageWidth`, `imageHeight`, `sharpnessScore`, `brightnessScore`, `isBlurry`, `isPoorLighting`, `detectionsJson`, `qualityNotesJson`, `inferenceMs`, `analyzedByUserId`, `analyzedAt`, and `updatedAt`.
   - Indexes: `(complaintId, analyzedAt)`, `(predictedClass)`, `(evidenceId)`.
2. **Pre-Existing `BeforeAfterVerification` Prisma Query Bug Fixed (`src/services/before-after-verification-service.ts`):**
   - Corrected broken Prisma field names (`uploadedAt` replacing invalid `createdAt` on `ComplaintImage` and `Evidence`; `assignment.departmentOfficerId` replacing invalid `assignedOfficerId` / `officerId`; `'DEPARTMENT_OFFICER'` role check alongside unit-test mock fallback).


---

## Module 5 Changes — Applied (`20261220070000_module5_investigation_assistant`)
Executed against Neon branch `ep-raspy-voice-aerpv8ej.c-2.us-east-2.aws.neon.tech` (`14` migrations applied, zero destructive operations).

1. **New Table `InvestigationBrief` (`investigation_briefs`) & `Complaint.investigationBriefs` Relation:**
   - Stores grounded investigation briefs, officer checklist progress, and human review decisions: `id`, `complaintId` (FK `complaints.id ON DELETE CASCADE`), `modelVersion`, `retrievalBackend` (`python-rag-minilm` | `python-rag-lexical` | `ts-rag-fallback`), `synthesisProvider` (`grounded-template`), `playbookKey`, `similarCaseCount`, `resolvedCaseCount`, `nearbyCount`, `inActiveHotspot`, `hotspotLabel`, `retrievedCasesJson`, `nearbyComplaintsJson`, `possibleCausesJson`, `checklistJson`, `recommendationsJson`, `departmentContextJson`, `reviewStatus` (`PENDING_REVIEW` | `ACCEPTED` | `MODIFIED` | `REJECTED`), `confirmedRootCause`, `reviewerNotes`, `helpfulnessRating` (`1..5`), `reviewedByUserId`, `reviewedAt`, `generatedByUserId`, `inferenceMs`, `createdAt`, and `updatedAt`.
   - Indexes: `(complaintId, createdAt)`, `(playbookKey)`, `(reviewStatus)`.
2. **PostgreSQL Candidate Retrieval Fix (`src/services/investigation-service.ts`):**
   - Split retrieval into two bounded Prisma queries (`120` `RESOLVED`/`CLOSED` with `resolvedAt: { sort: 'desc', nulls: 'last' }` + `100` active/other recent complaints) so PostgreSQL's default `DESC NULLS FIRST` ordering never starves resolved historical cases behind unresolved tickets.


---

## Module 6 Changes — Applied (`20261220080000_module6_predictive_risk`)
Executed against Neon branch `ep-raspy-voice-aerpv8ej.c-2.us-east-2.aws.neon.tech` (`15` migrations applied, zero destructive operations).

1. **New Table `CivicRiskSnapshot` (`civic_risk_snapshots`):**
   - Persists point-in-time explainable ward-category civic risk assessments and time-series forecast intervals: `id`, `runKey`, `municipalityId`, `departmentId`, `ward`, `category`, `departmentName`, `modelVersion`, `provider` (`python-risk-ml` | `ts-risk-fallback`), `riskScore`, `riskLevel` (`CRITICAL` | `HIGH` | `ELEVATED` | `LOW`), `lookbackDays`, `horizonDays`, `totalComplaints`, `recentWindowCount`, `priorWindowCount`, `growthRatePct`, `unresolvedCount`, `reopenedCount`, `criticalHighCount`, `recurringProximityPairs`, `inActiveHotspot`, `forecastNextHorizon`, `forecastLower`, `forecastUpper`, `dominantTrend`, `confidenceLabel` (`HIGH` | `MEDIUM` | `LOW_DATA`), `reasonsJson`, `factorBreakdownJson`, `weeklySeriesJson`, `disclaimer`, `computedByUserId`, and `computedAt`.
   - Indexes: `(runKey, riskScore)`, `(municipalityId, computedAt)`, `(departmentId, computedAt)`, `(ward, category, computedAt)`.
2. **Legacy Compatibility Preserved:**
   - Existing `src/services/predictive-analytics-service.ts` and `/api/admin/analytics/predictive` remain untouched and backward-compatible.


---

## Module 7 Changes — Applied (`20261221161000_module7_resource_allocation`)
Executed against Neon branch `ep-raspy-voice-aerpv8ej.c-2.us-east-2.aws.neon.tech` (`16` migrations applied, zero destructive operations).

1. **New Table `ResourceAllocationPlan` (`resource_allocation_plans`):**
   - Stores proposed and approved constraint-optimized dispatch plans without auto-assigning citizen complaints: `id`, `planKey` (`UNIQUE`), `municipalityId`, `departmentId`, `solverBackend` (`python-ortools-cpsat` | `ts-balanced-greedy`), `modelVersion`, `status` (`PROPOSED` | `PARTIALLY_APPLIED` | `APPLIED` | `DISCARDED`), `feasible`, `workerCount`, `taskCount`, `assignedCount`, `unassignedCount`, `maxTasksPerWorker`, `baselineSpread`, `optimizedSpread`, `baselineTotalDistKm`, `optimizedTotalDistKm`, `baselineEstHours`, `optimizedEstHours`, `recommendationsJson`, `workerSummaryJson`, `unassignedTasksJson`, `constraintsJson`, `inferenceMs`, `createdByUserId`, `approvedByUserId`, `approvedAt`, `createdAt`, and `updatedAt`.
   - Indexes: `(municipalityId, createdAt)`, `(departmentId, createdAt)`, `(status)`.
2. **Legacy Compatibility Preserved:**
   - Existing `src/services/smart-assignment-service.ts`, `/api/admin/complaints/[id]/assignment-suggestions`, and `/api/complaints/[id]/assign` remain untouched.


---

## Module 8 Changes — No Database Migration Required
- **Stateless Live Optimization:** Module 8 computes Google OR-Tools TSP / open-path VRP routes directly from live `Complaint` (`assignedFieldWorkerId`, `priority`, `status`) and `ComplaintLocation` (`latitude`, `longitude`, `address`) records without introducing redundant route snapshot tables (`16` total migrations remain applied on Neon test branch).

---

## Module 9 — Explainable Governance Intelligence (No Database Migration Required)
- **Read-Only PostgreSQL Aggregation:** Module 9 aggregates directly over existing `Complaint`, `Department`, `FieldWorker`, `SlaRule`, `Feedback`, `CivicRiskSnapshot`, and `GeoHotspotSnapshot` models (`16` total migrations remain applied; zero schema changes, zero destructive operations).
- **Pre-Existing Bug Fixed (`src/services/material-cost-service.ts`):**
  - Replaced nonexistent Prisma column `complaint.ticketNumber` with `complaint.ticketId` in `select` clauses (mapped back to `ticketNumber` in the returned API DTO for backward compatibility).
  - Removed nonexistent Prisma column `department.code` from `select` clauses and added `deriveDepartmentCode()` so `scheduled-report-service.ts` and existing unit tests keep `departmentCode` intact while real PostgreSQL queries succeed without `PrismaClientValidationError`.
