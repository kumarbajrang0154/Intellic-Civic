-- Additive, non-destructive migration for Phase 2 Module 1: Advanced AI Complaint Intelligence

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AiPredictionEventType') THEN
        CREATE TYPE "AiPredictionEventType" AS ENUM (
            'INITIAL_PREDICTION',
            'REANALYZED',
            'HUMAN_CONFIRMED',
            'HUMAN_OVERRIDDEN',
            'HUMAN_REJECTED'
        );
    END IF;
END $$;

ALTER TABLE "ai_predictions"
    ADD COLUMN IF NOT EXISTS "suggestedSummary" TEXT,
    ADD COLUMN IF NOT EXISTS "detectedLanguage" TEXT,
    ADD COLUMN IF NOT EXISTS "modelVersion" TEXT,
    ADD COLUMN IF NOT EXISTS "explanationJson" JSONB,
    ADD COLUMN IF NOT EXISTS "overriddenByUserId" TEXT,
    ADD COLUMN IF NOT EXISTS "overriddenAt" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "overrideReason" TEXT,
    ADD COLUMN IF NOT EXISTS "inferenceMs" INTEGER;

CREATE TABLE IF NOT EXISTS "ai_prediction_histories" (
    "id" TEXT NOT NULL,
    "complaintId" TEXT NOT NULL,
    "eventType" "AiPredictionEventType" NOT NULL,
    "modelName" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "suggestedCategoryId" TEXT,
    "suggestedDepartmentId" TEXT,
    "suggestedPriority" "PriorityLevel",
    "confidenceScore" DOUBLE PRECISION,
    "detectedLanguage" TEXT,
    "summary" TEXT,
    "explanationJson" JSONB,
    "actorUserId" TEXT,
    "notes" TEXT,
    "inferenceMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_prediction_histories_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ai_prediction_histories_complaintId_createdAt_idx" ON "ai_prediction_histories"("complaintId", "createdAt");
CREATE INDEX IF NOT EXISTS "ai_prediction_histories_eventType_idx" ON "ai_prediction_histories"("eventType");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_predictions_overriddenByUserId_fkey') THEN
        ALTER TABLE "ai_predictions"
            ADD CONSTRAINT "ai_predictions_overriddenByUserId_fkey"
            FOREIGN KEY ("overriddenByUserId") REFERENCES "users"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_prediction_histories_complaintId_fkey') THEN
        ALTER TABLE "ai_prediction_histories"
            ADD CONSTRAINT "ai_prediction_histories_complaintId_fkey"
            FOREIGN KEY ("complaintId") REFERENCES "complaints"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_prediction_histories_actorUserId_fkey') THEN
        ALTER TABLE "ai_prediction_histories"
            ADD CONSTRAINT "ai_prediction_histories_actorUserId_fkey"
            FOREIGN KEY ("actorUserId") REFERENCES "users"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
