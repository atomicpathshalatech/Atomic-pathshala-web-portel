-- Prompt 05: Post-Live Replay Intelligence & Video Optimization
-- Additive + idempotent. Owner applies with `prisma migrate deploy`.

CREATE TABLE IF NOT EXISTS "post_live_optimizations" (
  "id"                     TEXT NOT NULL,
  "sourceType"             TEXT NOT NULL,
  "youtubeVideoId"         TEXT NOT NULL,
  "channelKey"             TEXT,
  "videoUrl"               TEXT NOT NULL,
  "durationSec"            INTEGER,
  "currentMetadata"        JSONB NOT NULL,
  "transcriptSource"       TEXT,
  "transcriptJson"         JSONB,
  "contentMap"             JSONB,
  "chapters"               JSONB,
  "proposedDescription"    TEXT,
  "tagsIntelligence"       JSONB,
  "thumbnailReview"        JSONB,
  "thumbnailConcepts"      JSONB,
  "playlistRecommendation" JSONB,
  "repurposeClips"         JSONB,
  "itemApprovals"          JSONB,
  "status"                 TEXT NOT NULL DEFAULT 'ANALYZING',
  "analysisNote"           TEXT,
  "providerUsed"           TEXT,
  "modelUsed"              TEXT,
  "createdById"            TEXT NOT NULL,
  "createdAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "post_live_optimizations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "post_live_optimizations_youtubeVideoId_createdAt_idx"
  ON "post_live_optimizations"("youtubeVideoId", "createdAt");
CREATE INDEX IF NOT EXISTS "post_live_optimizations_createdById_createdAt_idx"
  ON "post_live_optimizations"("createdById", "createdAt");

CREATE TABLE IF NOT EXISTS "youtube_playlist_refs" (
  "id"           TEXT NOT NULL,
  "channelKey"   TEXT NOT NULL,
  "playlistId"   TEXT NOT NULL,
  "title"        TEXT NOT NULL,
  "itemCount"    INTEGER NOT NULL DEFAULT 0,
  "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdById"  TEXT NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "youtube_playlist_refs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "youtube_playlist_refs_channelKey_playlistId_key"
  ON "youtube_playlist_refs"("channelKey", "playlistId");
CREATE INDEX IF NOT EXISTS "youtube_playlist_refs_channelKey_idx"
  ON "youtube_playlist_refs"("channelKey");
