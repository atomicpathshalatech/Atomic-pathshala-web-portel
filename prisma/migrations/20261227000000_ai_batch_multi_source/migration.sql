-- Phase 1 (multi-PDF): store every source PDF a generation batch used.
-- Additive & reversible; the existing single "sourcePdfId" column is kept as
-- the primary source for backward compatibility.
ALTER TABLE "ai_generation_batches"
  ADD COLUMN IF NOT EXISTS "sourceRefs" JSONB;
