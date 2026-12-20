-- Module 6: Predictive Civic Risk Intelligence (Additive, Non-Destructive)

CREATE TABLE IF NOT EXISTS "civic_risk_snapshots" (
    "id" TEXT NOT NULL,
    "runKey" VARCHAR(80) NOT NULL,
    "municipalityId" TEXT,
    "departmentId" TEXT,
    "ward" VARCHAR(120) NOT NULL,
    "category" VARCHAR(120) NOT NULL,
    "departmentName" VARCHAR(120) NOT NULL,
    "modelVersion" VARCHAR(64) NOT NULL,
    "provider" VARCHAR(48) NOT NULL,
    "riskScore" DOUBLE PRECISION NOT NULL,
    "riskLevel" VARCHAR(24) NOT NULL,
    "lookbackDays" INTEGER NOT NULL,
    "horizonDays" INTEGER NOT NULL,
    "totalComplaints" INTEGER NOT NULL DEFAULT 0,
    "recentWindowCount" INTEGER NOT NULL DEFAULT 0,
    "priorWindowCount" INTEGER NOT NULL DEFAULT 0,
    "growthRatePct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "unresolvedCount" INTEGER NOT NULL DEFAULT 0,
    "reopenedCount" INTEGER NOT NULL DEFAULT 0,
    "criticalHighCount" INTEGER NOT NULL DEFAULT 0,
    "recurringProximityPairs" INTEGER NOT NULL DEFAULT 0,
    "inActiveHotspot" BOOLEAN NOT NULL DEFAULT false,
    "forecastNextHorizon" INTEGER NOT NULL DEFAULT 0,
    "forecastLower" INTEGER NOT NULL DEFAULT 0,
    "forecastUpper" INTEGER NOT NULL DEFAULT 0,
    "dominantTrend" VARCHAR(24) NOT NULL,
    "confidenceLabel" VARCHAR(24) NOT NULL,
    "reasonsJson" JSONB,
    "factorBreakdownJson" JSONB,
    "weeklySeriesJson" JSONB,
    "disclaimer" TEXT NOT NULL,
    "computedByUserId" TEXT,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "civic_risk_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "civic_risk_snapshots_runKey_riskScore_idx"
    ON "civic_risk_snapshots"("runKey", "riskScore");

CREATE INDEX IF NOT EXISTS "civic_risk_snapshots_municipalityId_computedAt_idx"
    ON "civic_risk_snapshots"("municipalityId", "computedAt");

CREATE INDEX IF NOT EXISTS "civic_risk_snapshots_departmentId_computedAt_idx"
    ON "civic_risk_snapshots"("departmentId", "computedAt");

CREATE INDEX IF NOT EXISTS "civic_risk_snapshots_ward_category_computedAt_idx"
    ON "civic_risk_snapshots"("ward", "category", "computedAt");
