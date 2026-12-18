-- Additive, idempotent migration for Global Reliability Engine V2 observability
ALTER TABLE "generation_jobs"
  ADD COLUMN IF NOT EXISTS "requestId" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT,
  ADD COLUMN IF NOT EXISTS "language" TEXT,
  ADD COLUMN IF NOT EXISTS "provider" TEXT,
  ADD COLUMN IF NOT EXISTS "model" TEXT,
  ADD COLUMN IF NOT EXISTS "promptVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "systemPromptVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "translationPromptVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "schemaVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "retryCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "errorCode" TEXT,
  ADD COLUMN IF NOT EXISTS "failureStage" TEXT,
  ADD COLUMN IF NOT EXISTS "durationMs" INTEGER,
  ADD COLUMN IF NOT EXISTS "tokenUsage" JSONB,
  ADD COLUMN IF NOT EXISTS "estimatedCostUsd" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "dbRetrievedCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "aiGeneratedCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "bilingualValidatedCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "quizId" TEXT;

CREATE INDEX IF NOT EXISTS "generation_jobs_idempotencyKey_idx" ON "generation_jobs"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "generation_jobs_sourceModule_status_idx" ON "generation_jobs"("sourceModule", "status");
CREATE INDEX IF NOT EXISTS "generation_jobs_subject_createdAt_idx" ON "generation_jobs"("subject", "createdAt");
CREATE INDEX IF NOT EXISTS "generation_jobs_errorCode_idx" ON "generation_jobs"("errorCode");
