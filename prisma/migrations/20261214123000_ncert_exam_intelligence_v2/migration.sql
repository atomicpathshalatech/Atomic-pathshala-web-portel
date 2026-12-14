-- Additive, backward-compatible migration for NCERT Exam Intelligence Engine v2.0
ALTER TYPE "NcertHighlightCategory" ADD VALUE IF NOT EXISTS 'CORE_CONCEPT';
ALTER TYPE "NcertHighlightCategory" ADD VALUE IF NOT EXISTS 'FIGURE_TABLE';

ALTER TABLE "ncert_pages"
  ADD COLUMN IF NOT EXISTS "highlightStatus" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "highlightTextHash" TEXT,
  ADD COLUMN IF NOT EXISTS "highlightAlgorithmVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "highlightStatsJson" JSONB;

ALTER TABLE "ncert_highlights"
  ADD COLUMN IF NOT EXISTS "importanceTier" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS "importanceScore" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  ADD COLUMN IF NOT EXISTS "textHash" TEXT,
  ADD COLUMN IF NOT EXISTS "algorithmVersion" TEXT NOT NULL DEFAULT 'v2.0-hybrid',
  ADD COLUMN IF NOT EXISTS "expectedQuestionsJson" JSONB;

CREATE INDEX IF NOT EXISTS "ncert_pages_highlightStatus_idx" ON "ncert_pages"("highlightStatus");
CREATE INDEX IF NOT EXISTS "ncert_highlights_documentId_reviewStatus_idx" ON "ncert_highlights"("documentId", "reviewStatus");
