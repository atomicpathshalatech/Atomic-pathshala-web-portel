-- Atomic Authenticity & Content Quality Engine (Prompt 03)
-- Additive only: two nullable JSONB columns on content_refinement_versions.
-- Stores Pass-A detection findings and the Pass-B "what checked / found / changed" ledger.

ALTER TABLE "content_refinement_versions"
  ADD COLUMN IF NOT EXISTS "detectionJson" JSONB,
  ADD COLUMN IF NOT EXISTS "changeLedgerJson" JSONB;
