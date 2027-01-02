-- ============================================================================
-- Phase 4 — WhatsApp reliable delivery (lease, background chunking, limits)
-- ============================================================================
-- STATUS: NOT APPLIED. The owner reviews and runs this manually before deploy.
--
-- Purely ADDITIVE and idempotent (IF NOT EXISTS). Nothing is dropped, renamed,
-- or deleted. Safe to run more than once.
--
--   * whatsapp_message_queue.leaseUntil — a claimed row's lease; the worker only
--     re-claims a PROCESSING row once its lease has expired, so a healthy
--     in-flight row is never dispatched twice (fixes the double-send).
--   * whatsapp_automation_settings.dailyMessageLimit / perSecondLimit — delivery
--     throttles (per-IST-day cap + per-second pacing). Defaults 1000 / 10.
--   * whatsapp_campaigns.startedById / enqueueCursor / enqueueComplete /
--     pausedReason — background chunked enqueue + pause bookkeeping.
--     enqueueComplete defaults TRUE so existing campaigns are treated as fully
--     enqueued (no re-processing of past campaigns).
--
-- Apply AFTER the Phase 2 and Phase 3 migrations.
-- ============================================================================

ALTER TABLE "whatsapp_message_queue" ADD COLUMN IF NOT EXISTS "leaseUntil" TIMESTAMP(3);

ALTER TABLE "whatsapp_automation_settings" ADD COLUMN IF NOT EXISTS "dailyMessageLimit" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "whatsapp_automation_settings" ADD COLUMN IF NOT EXISTS "perSecondLimit" INTEGER NOT NULL DEFAULT 10;

ALTER TABLE "whatsapp_campaigns" ADD COLUMN IF NOT EXISTS "startedById" TEXT;
ALTER TABLE "whatsapp_campaigns" ADD COLUMN IF NOT EXISTS "enqueueCursor" TEXT;
ALTER TABLE "whatsapp_campaigns" ADD COLUMN IF NOT EXISTS "enqueueComplete" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "whatsapp_campaigns" ADD COLUMN IF NOT EXISTS "pausedReason" TEXT;

CREATE INDEX IF NOT EXISTS "whatsapp_message_queue_status_leaseUntil_idx"
  ON "whatsapp_message_queue"("status", "leaseUntil");

-- ----------------------------------------------------------------------------
-- Rollback (only if you must undo):
-- ----------------------------------------------------------------------------
-- DROP INDEX IF EXISTS "whatsapp_message_queue_status_leaseUntil_idx";
-- ALTER TABLE "whatsapp_message_queue" DROP COLUMN IF EXISTS "leaseUntil";
-- ALTER TABLE "whatsapp_automation_settings" DROP COLUMN IF EXISTS "dailyMessageLimit";
-- ALTER TABLE "whatsapp_automation_settings" DROP COLUMN IF EXISTS "perSecondLimit";
-- ALTER TABLE "whatsapp_campaigns" DROP COLUMN IF EXISTS "startedById";
-- ALTER TABLE "whatsapp_campaigns" DROP COLUMN IF EXISTS "enqueueCursor";
-- ALTER TABLE "whatsapp_campaigns" DROP COLUMN IF EXISTS "enqueueComplete";
-- ALTER TABLE "whatsapp_campaigns" DROP COLUMN IF EXISTS "pausedReason";
