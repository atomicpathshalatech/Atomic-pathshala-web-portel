-- ============================================================================
-- Phase 3 — WhatsApp contacts: permission (opt-in) tracking
-- ============================================================================
-- STATUS: NOT APPLIED. The owner reviews and runs this manually before deploy.
--
-- Purely ADDITIVE and idempotent:
--   * Adds two nullable columns to whatsapp_contacts. Nothing is dropped,
--     renamed, or deleted. Safe to run more than once (IF NOT EXISTS).
--   * No backfill: a contact "has permission" when consentSource is set OR it
--     is linked to a student (studentId). Existing student-linked contacts keep
--     their implied permission with no data change. New opt-ins are recorded by
--     the import flows (CSV import, import-from-students).
--
-- Apply AFTER the Phase 2 migration (2026-12-31_phase2_whatsapp_campaign_builder.sql).
-- ============================================================================

ALTER TABLE "whatsapp_contacts" ADD COLUMN IF NOT EXISTS "consentSource" TEXT;
ALTER TABLE "whatsapp_contacts" ADD COLUMN IF NOT EXISTS "consentAt" TIMESTAMP(3);

-- ----------------------------------------------------------------------------
-- Rollback (only if you must undo — this permanently drops the opt-in records):
-- ----------------------------------------------------------------------------
-- ALTER TABLE "whatsapp_contacts" DROP COLUMN IF EXISTS "consentSource";
-- ALTER TABLE "whatsapp_contacts" DROP COLUMN IF EXISTS "consentAt";
