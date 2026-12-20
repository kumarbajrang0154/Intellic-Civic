-- Additive, non-destructive migration for Phase 2 Module 2: Intelligent Semantic Duplicate Detection

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DuplicateReviewStatus') THEN
        CREATE TYPE "DuplicateReviewStatus" AS ENUM (
            'PENDING_REVIEW',
            'CONFIRMED_DUPLICATE',
            'LINKED_RELATED',
            'DISMISSED'
        );
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "complaint_clusters" (
    "id" TEXT NOT NULL,
    "clusterCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "primaryComplaintId" TEXT,
    "categoryId" TEXT,
    "departmentId" TEXT,
    "municipalityId" TEXT,
    "centroidLatitude" DOUBLE PRECISION,
    "centroidLongitude" DOUBLE PRECISION,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_clusters_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "complaint_clusters_clusterCode_key" ON "complaint_clusters"("clusterCode");
CREATE UNIQUE INDEX IF NOT EXISTS "complaint_clusters_primaryComplaintId_key" ON "complaint_clusters"("primaryComplaintId");
CREATE INDEX IF NOT EXISTS "complaint_clusters_municipalityId_idx" ON "complaint_clusters"("municipalityId");
CREATE INDEX IF NOT EXISTS "complaint_clusters_departmentId_isActive_idx" ON "complaint_clusters"("departmentId", "isActive");

ALTER TABLE "complaints"
    ADD COLUMN IF NOT EXISTS "clusterId" TEXT;

CREATE INDEX IF NOT EXISTS "complaints_clusterId_idx" ON "complaints"("clusterId");

ALTER TABLE "duplicate_matches"
    ADD COLUMN IF NOT EXISTS "semanticScore" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "lexicalScore" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "categoryMatch" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "geoScore" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "geoDistanceMeters" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "temporalScore" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "modelVersion" TEXT,
    ADD COLUMN IF NOT EXISTS "reviewStatus" "DuplicateReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    ADD COLUMN IF NOT EXISTS "reviewedByUserId" TEXT,
    ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "reviewNotes" TEXT,
    ADD COLUMN IF NOT EXISTS "explanationJson" JSONB,
    ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "duplicate_matches_complaintId_matchedComplaintId_key" ON "duplicate_matches"("complaintId", "matchedComplaintId");
CREATE INDEX IF NOT EXISTS "duplicate_matches_complaintId_similarityScore_idx" ON "duplicate_matches"("complaintId", "similarityScore");
CREATE INDEX IF NOT EXISTS "duplicate_matches_matchedComplaintId_idx" ON "duplicate_matches"("matchedComplaintId");
CREATE INDEX IF NOT EXISTS "duplicate_matches_reviewStatus_idx" ON "duplicate_matches"("reviewStatus");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_clusterId_fkey') THEN
        ALTER TABLE "complaints"
            ADD CONSTRAINT "complaints_clusterId_fkey"
            FOREIGN KEY ("clusterId") REFERENCES "complaint_clusters"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_clusters_primaryComplaintId_fkey') THEN
        ALTER TABLE "complaint_clusters"
            ADD CONSTRAINT "complaint_clusters_primaryComplaintId_fkey"
            FOREIGN KEY ("primaryComplaintId") REFERENCES "complaints"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_clusters_categoryId_fkey') THEN
        ALTER TABLE "complaint_clusters"
            ADD CONSTRAINT "complaint_clusters_categoryId_fkey"
            FOREIGN KEY ("categoryId") REFERENCES "categories"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_clusters_departmentId_fkey') THEN
        ALTER TABLE "complaint_clusters"
            ADD CONSTRAINT "complaint_clusters_departmentId_fkey"
            FOREIGN KEY ("departmentId") REFERENCES "departments"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_clusters_municipalityId_fkey') THEN
        ALTER TABLE "complaint_clusters"
            ADD CONSTRAINT "complaint_clusters_municipalityId_fkey"
            FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_clusters_createdByUserId_fkey') THEN
        ALTER TABLE "complaint_clusters"
            ADD CONSTRAINT "complaint_clusters_createdByUserId_fkey"
            FOREIGN KEY ("createdByUserId") REFERENCES "users"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'duplicate_matches_reviewedByUserId_fkey') THEN
        ALTER TABLE "duplicate_matches"
            ADD CONSTRAINT "duplicate_matches_reviewedByUserId_fkey"
            FOREIGN KEY ("reviewedByUserId") REFERENCES "users"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
