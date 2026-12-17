-- Content Studio 2.0 — Phase A3 performance indexes (additive, non-destructive).
--
-- Supports:
--   * the Phase B job worker's lease query (WHERE status = 'QUEUED' AND
--     lockedUntil IS NULL/expired), and
--   * the video poller looking up in-flight tasks by (status, externalTaskId).
--
-- Safe to apply with `prisma migrate deploy` against DIRECT_URL. The index
-- names match Prisma's default naming so the schema stays in sync and Prisma
-- will not try to recreate them. For very large tables you may instead create
-- these CONCURRENTLY by hand (outside a transaction) to avoid write locks.

CREATE INDEX IF NOT EXISTS "ai_generation_jobs_status_lockedUntil_idx"
  ON "ai_generation_jobs" ("status", "lockedUntil");

CREATE INDEX IF NOT EXISTS "video_generations_status_externalTaskId_idx"
  ON "video_generations" ("status", "externalTaskId");
