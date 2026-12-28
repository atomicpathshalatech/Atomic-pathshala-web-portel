-- Phase 2/3 (AI Question Bank): two-set generation + chapter coverage audit.
-- All additive & reversible; existing single-set batches default to SINGLE/COVERAGE.
ALTER TABLE "ai_generation_batches"
  ADD COLUMN IF NOT EXISTS "generationMode" TEXT NOT NULL DEFAULT 'SINGLE';
ALTER TABLE "ai_generation_batches"
  ADD COLUMN IF NOT EXISTS "coverageReport" JSONB;

ALTER TABLE "ai_generated_questions"
  ADD COLUMN IF NOT EXISTS "setType" TEXT NOT NULL DEFAULT 'COVERAGE';
