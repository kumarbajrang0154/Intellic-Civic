-- Module 5: AI Investigation & Decision Support Assistant (additive, zero destructive ops)

CREATE TABLE IF NOT EXISTS "investigation_briefs" (
    "id" TEXT NOT NULL,
    "complaintId" TEXT NOT NULL,
    "modelVersion" VARCHAR(64) NOT NULL,
    "retrievalBackend" VARCHAR(48) NOT NULL,
    "synthesisProvider" VARCHAR(48) NOT NULL,
    "playbookKey" VARCHAR(64) NOT NULL,
    "similarCaseCount" INTEGER NOT NULL DEFAULT 0,
    "resolvedCaseCount" INTEGER NOT NULL DEFAULT 0,
    "nearbyCount" INTEGER NOT NULL DEFAULT 0,
    "inActiveHotspot" BOOLEAN NOT NULL DEFAULT false,
    "hotspotLabel" VARCHAR(160),
    "retrievedCasesJson" JSONB,
    "nearbyComplaintsJson" JSONB,
    "possibleCausesJson" JSONB,
    "checklistJson" JSONB,
    "recommendationsJson" JSONB,
    "departmentContextJson" JSONB,
    "reviewStatus" VARCHAR(32) NOT NULL DEFAULT 'PENDING_REVIEW',
    "confirmedRootCause" TEXT,
    "reviewerNotes" TEXT,
    "helpfulnessRating" INTEGER,
    "reviewedByUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "generatedByUserId" TEXT,
    "inferenceMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "investigation_briefs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "investigation_briefs_complaintId_createdAt_idx"
    ON "investigation_briefs"("complaintId", "createdAt");

CREATE INDEX IF NOT EXISTS "investigation_briefs_reviewStatus_idx"
    ON "investigation_briefs"("reviewStatus");

CREATE INDEX IF NOT EXISTS "investigation_briefs_playbookKey_idx"
    ON "investigation_briefs"("playbookKey");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'investigation_briefs_complaintId_fkey') THEN
        ALTER TABLE "investigation_briefs"
            ADD CONSTRAINT "investigation_briefs_complaintId_fkey"
            FOREIGN KEY ("complaintId") REFERENCES "complaints"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
