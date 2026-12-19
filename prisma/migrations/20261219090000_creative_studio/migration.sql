-- Prompt 07 — Atomic Creative Studio (Animation §4 + Reference Video §5)
-- Additive + idempotent. Owner applies with `prisma migrate deploy`.

-- §4 Animation Studio ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS "animation_projects" (
  "id"            TEXT NOT NULL,
  "title"         TEXT NOT NULL,
  "animationType" TEXT NOT NULL DEFAULT 'CONCEPT',
  "topic"         TEXT,
  "subject"       TEXT,
  "brief"         TEXT,
  "scenesJson"    JSONB,
  "aspectRatio"   TEXT NOT NULL DEFAULT '16:9',
  "status"        TEXT NOT NULL DEFAULT 'DRAFT',
  "note"          TEXT,
  "providerUsed"  TEXT,
  "modelUsed"     TEXT,
  "createdById"   TEXT NOT NULL,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL,
  CONSTRAINT "animation_projects_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "animation_projects_createdById_createdAt_idx"
  ON "animation_projects" ("createdById", "createdAt");

-- §5 Reference Video Workflow -------------------------------------------------
CREATE TABLE IF NOT EXISTS "reference_video_briefs" (
  "id"              TEXT NOT NULL,
  "sourceType"      TEXT NOT NULL DEFAULT 'URL',
  "sourceUrl"       TEXT,
  "sourceLabel"     TEXT,
  "analysisJson"    JSONB,
  "productionBrief" TEXT,
  "originalAngles"  JSONB,
  "status"          TEXT NOT NULL DEFAULT 'ANALYZING',
  "analysisNote"    TEXT,
  "providerUsed"    TEXT,
  "modelUsed"       TEXT,
  "createdById"     TEXT NOT NULL,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL,
  CONSTRAINT "reference_video_briefs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "reference_video_briefs_createdById_createdAt_idx"
  ON "reference_video_briefs" ("createdById", "createdAt");
