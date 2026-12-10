-- Question corrections + retroactive bonus marks (§4.3).
-- Additive and idempotent (IF NOT EXISTS) so it is safe to apply to a prod DB
-- that is ahead of local. No existing table is altered destructively.

-- AlterTable: flag an attempt whose score was retroactively recomputed.
ALTER TABLE "attempts"
ADD COLUMN IF NOT EXISTS "recalculated" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: audit trail of a correction applied to a question.
CREATE TABLE IF NOT EXISTS "question_corrections" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "oldCorrectAnswer" JSONB,
    "newCorrectAnswer" JSONB,
    "correctionType" TEXT NOT NULL,
    "reason" TEXT,
    "affectedAttempts" INTEGER NOT NULL DEFAULT 0,
    "correctedById" TEXT,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateTable: a bonus mark granted to one attempt for one question.
CREATE TABLE IF NOT EXISTS "attempt_bonus_marks" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "bonusMarks" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attempt_bonus_marks_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE INDEX IF NOT EXISTS "question_corrections_questionId_idx" ON "question_corrections"("questionId");
CREATE UNIQUE INDEX IF NOT EXISTS "attempt_bonus_marks_attemptId_questionId_key" ON "attempt_bonus_marks"("attemptId", "questionId");
CREATE INDEX IF NOT EXISTS "attempt_bonus_marks_attemptId_idx" ON "attempt_bonus_marks"("attemptId");
CREATE INDEX IF NOT EXISTS "attempt_bonus_marks_questionId_idx" ON "attempt_bonus_marks"("questionId");

-- Foreign keys (guarded: add only if not already present).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'question_corrections_questionId_fkey') THEN
    ALTER TABLE "question_corrections"
      ADD CONSTRAINT "question_corrections_questionId_fkey"
      FOREIGN KEY ("questionId") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'question_corrections_correctedById_fkey') THEN
    ALTER TABLE "question_corrections"
      ADD CONSTRAINT "question_corrections_correctedById_fkey"
      FOREIGN KEY ("correctedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attempt_bonus_marks_attemptId_fkey') THEN
    ALTER TABLE "attempt_bonus_marks"
      ADD CONSTRAINT "attempt_bonus_marks_attemptId_fkey"
      FOREIGN KEY ("attemptId") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attempt_bonus_marks_questionId_fkey') THEN
    ALTER TABLE "attempt_bonus_marks"
      ADD CONSTRAINT "attempt_bonus_marks_questionId_fkey"
      FOREIGN KEY ("questionId") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
