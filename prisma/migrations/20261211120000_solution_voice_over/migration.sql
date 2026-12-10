-- Teacher solution voice-over (§6).
-- Additive and idempotent (IF NOT EXISTS) so it is safe to apply to a prod DB
-- that is ahead of local. No existing table is altered destructively.

-- AlterTable: the question's active voice-over + sync offset.
ALTER TABLE "questions"
ADD COLUMN IF NOT EXISTS "solutionAudioUrl" TEXT,
ADD COLUMN IF NOT EXISTS "solutionAudioOffsetMs" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "solutionAudioDurationSec" INTEGER;

-- CreateTable: history of voice-over uploads.
CREATE TABLE IF NOT EXISTS "audio_uploads" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "durationSec" INTEGER,
    "offsetMs" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audio_uploads_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "audio_uploads_questionId_idx" ON "audio_uploads"("questionId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audio_uploads_questionId_fkey') THEN
    ALTER TABLE "audio_uploads"
      ADD CONSTRAINT "audio_uploads_questionId_fkey"
      FOREIGN KEY ("questionId") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audio_uploads_uploadedById_fkey') THEN
    ALTER TABLE "audio_uploads"
      ADD CONSTRAINT "audio_uploads_uploadedById_fkey"
      FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
