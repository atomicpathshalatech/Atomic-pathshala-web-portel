-- ============================================================================
-- Phase 2 — WhatsApp campaign builder: database changes
-- ============================================================================
-- STATUS: NOT APPLIED. This file is for the owner to review and run manually
--         (the same way other prod DDL is hand-applied via Prisma on the pooled
--         6543 connection). Nothing here was run against any database.
--
-- SAFE BY DESIGN:
--   * ADDITIVE ONLY — every statement either CREATEs a new table/index or ADDs
--     a new column. There is NO DROP, NO RENAME, and NO data is deleted.
--   * IDEMPOTENT — every statement uses IF NOT EXISTS, so running it twice (or
--     on a database that already has some of these) is harmless.
--   * New NOT NULL columns all carry a DEFAULT, so existing rows are filled
--     automatically (the settings table is a single-row singleton anyway).
--
-- Generated from: prisma/schema.prisma (verified with `prisma migrate diff`).
-- Review this, then apply it once, BEFORE deploying the Phase 2 code.
-- ============================================================================


-- 1) whatsapp_automation_settings ------------------------------------------
--    Admin-editable per-message billing rate (paise) + GST %, used only to
--    show an honest cost estimate before Send.
ALTER TABLE "whatsapp_automation_settings"
  ADD COLUMN IF NOT EXISTS "marketingRatePaise" INTEGER NOT NULL DEFAULT 80,
  ADD COLUMN IF NOT EXISTS "utilityRatePaise"   INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS "gstPercent"         INTEGER NOT NULL DEFAULT 18;


-- 2) whatsapp_campaigns ------------------------------------------------------
--    Campaign-builder fields (type, channels, message, image, button, audience,
--    rate snapshot). All optional / defaulted.
ALTER TABLE "whatsapp_campaigns"
  ADD COLUMN IF NOT EXISTS "campaignType"      TEXT,
  ADD COLUMN IF NOT EXISTS "channels"          TEXT[] DEFAULT ARRAY['WHATSAPP']::TEXT[],
  ADD COLUMN IF NOT EXISTS "messageText"       TEXT,
  ADD COLUMN IF NOT EXISTS "mediaUrl"          TEXT,
  ADD COLUMN IF NOT EXISTS "buttonText"        TEXT,
  ADD COLUMN IF NOT EXISTS "buttonUrl"         TEXT,
  ADD COLUMN IF NOT EXISTS "templateLanguage"  TEXT DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS "targetClass"       TEXT,
  ADD COLUMN IF NOT EXISTS "pastedNumbers"     TEXT,
  ADD COLUMN IF NOT EXISTS "ratePaiseSnapshot" INTEGER;


-- 3) whatsapp_templates (NEW TABLE) -----------------------------------------
--    A locally-synced copy of the real approved templates read from Meta.
--    Replaces the old hard-coded template names.
CREATE TABLE IF NOT EXISTS "whatsapp_templates" (
    "id"              TEXT NOT NULL,
    "metaId"          TEXT,
    "name"            TEXT NOT NULL,
    "language"        TEXT NOT NULL DEFAULT 'en',
    "category"        TEXT NOT NULL DEFAULT 'MARKETING',
    "status"          TEXT NOT NULL DEFAULT 'PENDING',
    "qualityScore"    TEXT,
    "headerFormat"    TEXT,
    "bodyText"        TEXT,
    "footerText"      TEXT,
    "variableCount"   INTEGER NOT NULL DEFAULT 0,
    "buttonsJson"     JSONB,
    "components"      JSONB,
    "rejectionReason" TEXT,
    "syncedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_templates_metaId_key"
  ON "whatsapp_templates"("metaId");
CREATE INDEX IF NOT EXISTS "whatsapp_templates_status_idx"
  ON "whatsapp_templates"("status");
CREATE INDEX IF NOT EXISTS "whatsapp_templates_category_idx"
  ON "whatsapp_templates"("category");
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_templates_name_language_key"
  ON "whatsapp_templates"("name", "language");


-- ============================================================================
-- ROLLBACK (only if you ever need to undo this — NOT required normally).
-- These would remove the new table + columns. Harmless to existing data in the
-- original columns, but you would lose anything stored in the new ones.
-- ----------------------------------------------------------------------------
-- DROP TABLE IF EXISTS "whatsapp_templates";
-- ALTER TABLE "whatsapp_campaigns"
--   DROP COLUMN IF EXISTS "campaignType",
--   DROP COLUMN IF EXISTS "channels",
--   DROP COLUMN IF EXISTS "messageText",
--   DROP COLUMN IF EXISTS "mediaUrl",
--   DROP COLUMN IF EXISTS "buttonText",
--   DROP COLUMN IF EXISTS "buttonUrl",
--   DROP COLUMN IF EXISTS "templateLanguage",
--   DROP COLUMN IF EXISTS "targetClass",
--   DROP COLUMN IF EXISTS "pastedNumbers",
--   DROP COLUMN IF EXISTS "ratePaiseSnapshot";
-- ALTER TABLE "whatsapp_automation_settings"
--   DROP COLUMN IF EXISTS "marketingRatePaise",
--   DROP COLUMN IF EXISTS "utilityRatePaise",
--   DROP COLUMN IF EXISTS "gstPercent";
-- ============================================================================
