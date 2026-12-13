-- Additive migration for language-separated QuestionBank records linked by canonicalQuestionId
ALTER TABLE "ai_chat_question_bank"
  ADD COLUMN IF NOT EXISTS "canonicalQuestionId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "ai_chat_question_bank_canonicalQuestionId_language_key"
  ON "ai_chat_question_bank"("canonicalQuestionId", "language");

CREATE INDEX IF NOT EXISTS "ai_chat_question_bank_canonicalQuestionId_idx"
  ON "ai_chat_question_bank"("canonicalQuestionId");

CREATE INDEX IF NOT EXISTS "ai_chat_question_bank_language_subject_difficultyTier_valid_idx"
  ON "ai_chat_question_bank"("language", "subject", "difficultyTier", "validationStatus");
