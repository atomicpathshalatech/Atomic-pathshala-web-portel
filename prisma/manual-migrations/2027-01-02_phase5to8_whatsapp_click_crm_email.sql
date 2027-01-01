-- =====================================================================
-- Phase 5–8 — WhatsApp click tracking, CRM link, email/SMS, connection
-- =====================================================================
-- STATUS: NOT APPLIED. The owner reviews and runs this manually before deploy.
--
-- Purely ADDITIVE and idempotent (IF NOT EXISTS). Nothing is dropped, renamed,
-- or deleted. Safe to run more than once.
--
--   Phase 5 (click tracking):
--     * whatsapp_campaign_recipients.trackingToken/firstClickAt/lastClickAt/
--       clickCount/leadId — per-recipient tracked link + click rollup.
--     * whatsapp_link_clicks — one row per click (keeps bot/preview detail).
--   Phase 6 (CRM):
--     * CRMActivityType += LINK_CLICKED — the timeline entry for an opened link.
--   Phases 7 & 8 need no schema change (SMS status, email unsubscribe and the
--   connection checklist read env/DB/Meta live).
--
-- NOTE on the enum line: "ALTER TYPE ... ADD VALUE" cannot run inside a pooled
-- (PgBouncer, port 6543) transaction. Run the enum statement on a DIRECT
-- connection (DIRECT_URL / port 5432). The rest is fine on either.
--
-- Apply AFTER the Phase 2, 3 and 4 migrations.
-- =====================================================================

-- Phase 6: new activity type (idempotent).
ALTER TYPE "CRMActivityType" ADD VALUE IF NOT EXISTS 'LINK_CLICKED';

-- Phase 5: recipient click-tracking columns.
ALTER TABLE "whatsapp_campaign_recipients"
  ADD COLUMN IF NOT EXISTS "trackingToken" TEXT,
  ADD COLUMN IF NOT EXISTS "firstClickAt"  TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "lastClickAt"   TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "clickCount"    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "leadId"        TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_campaign_recipients_trackingToken_key"
  ON "whatsapp_campaign_recipients"("trackingToken");
CREATE INDEX IF NOT EXISTS "whatsapp_campaign_recipients_leadId_idx"
  ON "whatsapp_campaign_recipients"("leadId");

-- Phase 5: per-click audit rows.
CREATE TABLE IF NOT EXISTS "whatsapp_link_clicks" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "clickedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userAgent" TEXT,
    "ipHash" TEXT,
    "isBot" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "whatsapp_link_clicks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "whatsapp_link_clicks_recipientId_idx" ON "whatsapp_link_clicks"("recipientId");
CREATE INDEX IF NOT EXISTS "whatsapp_link_clicks_campaignId_idx" ON "whatsapp_link_clicks"("campaignId");
CREATE INDEX IF NOT EXISTS "whatsapp_link_clicks_clickedAt_idx" ON "whatsapp_link_clicks"("clickedAt");

-- FK (guarded so a re-run does not error).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_link_clicks_recipientId_fkey'
  ) THEN
    ALTER TABLE "whatsapp_link_clicks"
      ADD CONSTRAINT "whatsapp_link_clicks_recipientId_fkey"
      FOREIGN KEY ("recipientId") REFERENCES "whatsapp_campaign_recipients"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- =====================================================================
-- ROLLBACK (only if you must undo — destroys click data). An enum VALUE
-- cannot be removed in Postgres, so LINK_CLICKED stays (harmless).
-- =====================================================================
-- DROP TABLE IF EXISTS "whatsapp_link_clicks";
-- ALTER TABLE "whatsapp_campaign_recipients"
--   DROP COLUMN IF EXISTS "trackingToken",
--   DROP COLUMN IF EXISTS "firstClickAt",
--   DROP COLUMN IF EXISTS "lastClickAt",
--   DROP COLUMN IF EXISTS "clickCount",
--   DROP COLUMN IF EXISTS "leadId";
