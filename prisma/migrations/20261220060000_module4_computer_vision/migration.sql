-- Module 4: AI Computer Vision for Civic Issue Detection (additive, zero destructive ops)

CREATE TABLE IF NOT EXISTS "image_vision_analyses" (
    "id" TEXT NOT NULL,
    "complaintId" TEXT NOT NULL,
    "evidenceId" TEXT,
    "imageSourceType" VARCHAR(32) NOT NULL,
    "imageUrlHash" VARCHAR(64) NOT NULL,
    "imageUrlPreview" VARCHAR(512),
    "modelName" VARCHAR(120) NOT NULL,
    "modelVersion" VARCHAR(64) NOT NULL,
    "provider" VARCHAR(48) NOT NULL,
    "status" VARCHAR(40) NOT NULL,
    "predictedClass" VARCHAR(64),
    "suggestedCategory" VARCHAR(120),
    "suggestedDepartment" VARCHAR(120),
    "detectionCount" INTEGER NOT NULL DEFAULT 0,
    "topConfidence" DOUBLE PRECISION,
    "imageWidth" INTEGER,
    "imageHeight" INTEGER,
    "sharpnessScore" DOUBLE PRECISION,
    "brightnessScore" DOUBLE PRECISION,
    "isBlurry" BOOLEAN NOT NULL DEFAULT false,
    "isPoorLighting" BOOLEAN NOT NULL DEFAULT false,
    "detectionsJson" JSONB,
    "qualityNotesJson" JSONB,
    "inferenceMs" INTEGER,
    "analyzedByUserId" TEXT,
    "analyzedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "image_vision_analyses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "image_vision_analyses_complaintId_analyzedAt_idx"
    ON "image_vision_analyses"("complaintId", "analyzedAt");

CREATE INDEX IF NOT EXISTS "image_vision_analyses_predictedClass_idx"
    ON "image_vision_analyses"("predictedClass");

CREATE INDEX IF NOT EXISTS "image_vision_analyses_evidenceId_idx"
    ON "image_vision_analyses"("evidenceId");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'image_vision_analyses_complaintId_fkey') THEN
        ALTER TABLE "image_vision_analyses"
            ADD CONSTRAINT "image_vision_analyses_complaintId_fkey"
            FOREIGN KEY ("complaintId") REFERENCES "complaints"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
