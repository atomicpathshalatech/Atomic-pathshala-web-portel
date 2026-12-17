-- Prompt 02 — Creator Voice Memory (additive, non-destructive).
-- Apply on prod with `prisma migrate deploy` against DIRECT_URL.

-- AlterTable: VoiceProfile voice-memory fields
ALTER TABLE "voice_profiles"
  ADD COLUMN "preferredSettings" JSONB,
  ADD COLUMN "pronunciationJson" JSONB,
  ADD COLUMN "languagePreferences" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "trainingNote" TEXT;

-- CreateIndex
CREATE INDEX "voice_profiles_isDefault_idx" ON "voice_profiles"("isDefault");

-- CreateTable
CREATE TABLE "voice_profile_samples" (
    "id" TEXT NOT NULL,
    "voiceProfileId" TEXT NOT NULL,
    "url" TEXT,
    "storageKey" TEXT,
    "assetId" TEXT,
    "durationSec" DOUBLE PRECISION,
    "sizeBytes" INTEGER,
    "mimeType" TEXT,
    "included" BOOLEAN NOT NULL DEFAULT true,
    "qualityNote" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_profile_samples_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voice_test_samples" (
    "id" TEXT NOT NULL,
    "voiceProfileId" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT 'Sample',
    "text" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "settingsJson" JSONB,
    "assetId" TEXT,
    "audioUrl" TEXT,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "voice_test_samples_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "voice_profile_samples_voiceProfileId_idx" ON "voice_profile_samples"("voiceProfileId");

-- CreateIndex
CREATE INDEX "voice_test_samples_voiceProfileId_approved_idx" ON "voice_test_samples"("voiceProfileId", "approved");

-- AddForeignKey
ALTER TABLE "voice_profile_samples" ADD CONSTRAINT "voice_profile_samples_voiceProfileId_fkey" FOREIGN KEY ("voiceProfileId") REFERENCES "voice_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_test_samples" ADD CONSTRAINT "voice_test_samples_voiceProfileId_fkey" FOREIGN KEY ("voiceProfileId") REFERENCES "voice_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
