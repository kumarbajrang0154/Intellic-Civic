-- Module 7: Intelligent Resource Allocation (Additive, Non-Destructive)

CREATE TABLE IF NOT EXISTS "resource_allocation_plans" (
    "id" TEXT NOT NULL,
    "planKey" VARCHAR(80) NOT NULL,
    "municipalityId" TEXT,
    "departmentId" TEXT,
    "solverBackend" VARCHAR(48) NOT NULL,
    "modelVersion" VARCHAR(64) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PROPOSED',
    "feasible" BOOLEAN NOT NULL DEFAULT true,
    "workerCount" INTEGER NOT NULL DEFAULT 0,
    "taskCount" INTEGER NOT NULL DEFAULT 0,
    "assignedCount" INTEGER NOT NULL DEFAULT 0,
    "unassignedCount" INTEGER NOT NULL DEFAULT 0,
    "maxTasksPerWorker" INTEGER NOT NULL DEFAULT 6,
    "baselineSpread" INTEGER NOT NULL DEFAULT 0,
    "optimizedSpread" INTEGER NOT NULL DEFAULT 0,
    "baselineTotalDistKm" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "optimizedTotalDistKm" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "baselineEstHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "optimizedEstHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "recommendationsJson" JSONB,
    "workerSummaryJson" JSONB,
    "unassignedTasksJson" JSONB,
    "constraintsJson" JSONB,
    "inferenceMs" INTEGER,
    "createdByUserId" TEXT,
    "approvedByUserId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resource_allocation_plans_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "resource_allocation_plans_planKey_key"
    ON "resource_allocation_plans"("planKey");

CREATE INDEX IF NOT EXISTS "resource_allocation_plans_municipalityId_createdAt_idx"
    ON "resource_allocation_plans"("municipalityId", "createdAt");

CREATE INDEX IF NOT EXISTS "resource_allocation_plans_departmentId_createdAt_idx"
    ON "resource_allocation_plans"("departmentId", "createdAt");

CREATE INDEX IF NOT EXISTS "resource_allocation_plans_status_idx"
    ON "resource_allocation_plans"("status");
