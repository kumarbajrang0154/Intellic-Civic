-- Module 3: Geo-Spatial Civic Intelligence (additive, zero destructive ops)

ALTER TABLE "complaint_locations"
    ADD COLUMN IF NOT EXISTS "ward" VARCHAR(120);

CREATE INDEX IF NOT EXISTS "complaint_locations_ward_idx"
    ON "complaint_locations"("ward");

CREATE TABLE IF NOT EXISTS "geo_hotspot_snapshots" (
    "id" TEXT NOT NULL,
    "runKey" VARCHAR(64) NOT NULL,
    "municipalityId" TEXT,
    "departmentId" TEXT,
    "ward" VARCHAR(120),
    "clusterRank" INTEGER NOT NULL,
    "label" VARCHAR(160) NOT NULL,
    "epsMeters" INTEGER NOT NULL,
    "minSamples" INTEGER NOT NULL,
    "lookbackDays" INTEGER NOT NULL DEFAULT 30,
    "centroidLatitude" DOUBLE PRECISION NOT NULL,
    "centroidLongitude" DOUBLE PRECISION NOT NULL,
    "radiusMeters" DOUBLE PRECISION NOT NULL,
    "areaSqKm" DOUBLE PRECISION NOT NULL DEFAULT 0.01,
    "complaintCount" INTEGER NOT NULL,
    "densityPerSqKm" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "criticalHighCount" INTEGER NOT NULL DEFAULT 0,
    "unresolvedCount" INTEGER NOT NULL DEFAULT 0,
    "dominantCategory" VARCHAR(120),
    "dominantDepartment" VARCHAR(120),
    "intensityScore" DOUBLE PRECISION NOT NULL,
    "trendDirection" VARCHAR(24) NOT NULL,
    "growthPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "centroidDriftMeters" DOUBLE PRECISION,
    "silhouetteScore" DOUBLE PRECISION,
    "daviesBouldinScore" DOUBLE PRECISION,
    "algorithm" VARCHAR(64) NOT NULL DEFAULT 'DBSCAN_HAVERSINE',
    "hullPolygonJson" JSONB,
    "reasonsJson" JSONB,
    "complaintIdsJson" JSONB,
    "computedByUserId" TEXT,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "geo_hotspot_snapshots_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "geo_hotspot_snapshots_runKey_clusterRank_idx"
    ON "geo_hotspot_snapshots"("runKey", "clusterRank");

CREATE INDEX IF NOT EXISTS "geo_hotspot_snapshots_departmentId_computedAt_idx"
    ON "geo_hotspot_snapshots"("departmentId", "computedAt");

CREATE INDEX IF NOT EXISTS "geo_hotspot_snapshots_municipalityId_computedAt_idx"
    ON "geo_hotspot_snapshots"("municipalityId", "computedAt");

CREATE INDEX IF NOT EXISTS "geo_hotspot_snapshots_ward_computedAt_idx"
    ON "geo_hotspot_snapshots"("ward", "computedAt");
