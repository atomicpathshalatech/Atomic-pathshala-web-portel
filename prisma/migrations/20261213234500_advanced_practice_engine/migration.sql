-- Additive, idempotent migration for Advanced AI Question Practice Engine
ALTER TABLE "ai_chat_question_bank"
  ADD COLUMN IF NOT EXISTS "questionType" TEXT NOT NULL DEFAULT 'single_correct',
  ADD COLUMN IF NOT EXISTS "structuredData" JSONB,
  ADD COLUMN IF NOT EXISTS "validationStatus" TEXT NOT NULL DEFAULT 'VALIDATED',
  ADD COLUMN IF NOT EXISTS "validationIssues" JSONB,
  ADD COLUMN IF NOT EXISTS "difficultyTier" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "semanticFingerprint" TEXT,
  ADD COLUMN IF NOT EXISTS "ncertReference" TEXT,
  ADD COLUMN IF NOT EXISTS "pyqConceptRef" TEXT,
  ADD COLUMN IF NOT EXISTS "imageUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS "ai_chat_question_bank_subject_difficultyTier_validationStatus_idx"
  ON "ai_chat_question_bank"("subject", "difficultyTier", "validationStatus");

CREATE INDEX IF NOT EXISTS "ai_chat_question_bank_semanticFingerprint_idx"
  ON "ai_chat_question_bank"("semanticFingerprint");

CREATE TABLE IF NOT EXISTS "student_question_history" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "questionBankId" TEXT NOT NULL,
  "topicKey" TEXT NOT NULL,
  "quizAttemptId" TEXT,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastAttemptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attemptCount" INTEGER NOT NULL DEFAULT 1,
  "selectedIndex" INTEGER,
  "isCorrect" BOOLEAN,
  "timeTakenSec" INTEGER NOT NULL DEFAULT 0,
  "difficultyTier" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "student_question_history_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "student_question_history_userId_questionBankId_key"
  ON "student_question_history"("userId", "questionBankId");
CREATE INDEX IF NOT EXISTS "student_question_history_userId_topicKey_idx"
  ON "student_question_history"("userId", "topicKey");
CREATE INDEX IF NOT EXISTS "student_question_history_questionBankId_idx"
  ON "student_question_history"("questionBankId");

CREATE TABLE IF NOT EXISTS "student_topic_progress" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "topicKey" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "topic" TEXT NOT NULL,
  "attemptsCount" INTEGER NOT NULL DEFAULT 0,
  "currentTier" INTEGER NOT NULL DEFAULT 1,
  "totalAnswered" INTEGER NOT NULL DEFAULT 0,
  "totalCorrect" INTEGER NOT NULL DEFAULT 0,
  "avgTimeSec" INTEGER NOT NULL DEFAULT 0,
  "weakConcepts" JSONB,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "student_topic_progress_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "student_topic_progress_userId_topicKey_key"
  ON "student_topic_progress"("userId", "topicKey");
CREATE INDEX IF NOT EXISTS "student_topic_progress_userId_subject_idx"
  ON "student_topic_progress"("userId", "subject");

CREATE TABLE IF NOT EXISTS "question_quality_metrics" (
  "id" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "topic" TEXT,
  "promptVersion" TEXT NOT NULL,
  "provider" TEXT,
  "totalGenerated" INTEGER NOT NULL DEFAULT 0,
  "passedValidation" INTEGER NOT NULL DEFAULT 0,
  "rejectedIncomplete" INTEGER NOT NULL DEFAULT 0,
  "rejectedDuplicate" INTEGER NOT NULL DEFAULT 0,
  "rejectedBilingual" INTEGER NOT NULL DEFAULT 0,
  "avgDifficultyTier" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "latencyMs" INTEGER NOT NULL DEFAULT 0,
  "rejectionReasons" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "question_quality_metrics_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "question_quality_metrics_subject_createdAt_idx"
  ON "question_quality_metrics"("subject", "createdAt");
