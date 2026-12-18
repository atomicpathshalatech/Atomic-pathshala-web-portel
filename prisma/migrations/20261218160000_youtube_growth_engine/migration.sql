-- Prompt 04: YouTube Growth Intelligence & SEO Engine
-- Additive + idempotent. Prod is ahead of local migrations; owner applies with
-- `prisma migrate deploy`. No existing table is altered destructively.

-- §3+§7 Complete YouTube Package
CREATE TABLE IF NOT EXISTS "youtube_packages" (
  "id"                     TEXT NOT NULL,
  "projectId"              TEXT NOT NULL,
  "primaryTitle"           TEXT NOT NULL,
  "primaryTitleReason"     TEXT,
  "titleOptions"           JSONB,
  "description"            TEXT,
  "openingLines"           JSONB,
  "chapters"               JSONB,
  "hashtags"               TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "tags"                   TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "targetSearchPhrases"    TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "relatedKeywords"        TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "playlistRecommendation" TEXT,
  "pinnedComment"          TEXT,
  "cta"                    TEXT,
  "thumbnailConceptIds"    JSONB,
  "audienceIntent"         JSONB,
  "competitorGap"          JSONB,
  "publishingStrategy"     TEXT,
  "seoPackageId"           TEXT,
  "searchIntentId"         TEXT,
  "sourceOpportunityId"    TEXT,
  "providerUsed"           TEXT,
  "modelUsed"              TEXT,
  "createdById"            TEXT NOT NULL,
  "createdAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "youtube_packages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "youtube_packages_projectId_createdAt_idx"
  ON "youtube_packages"("projectId", "createdAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'youtube_packages_projectId_fkey'
  ) THEN
    ALTER TABLE "youtube_packages"
      ADD CONSTRAINT "youtube_packages_projectId_fkey"
      FOREIGN KEY ("projectId") REFERENCES "content_projects"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- §4 Search Intent
CREATE TABLE IF NOT EXISTS "search_intent_reports" (
  "id"                   TEXT NOT NULL,
  "projectId"            TEXT,
  "topic"                TEXT NOT NULL,
  "category"             "ResearchCategory" NOT NULL DEFAULT 'NEET',
  "language"             TEXT NOT NULL DEFAULT 'hi',
  "primaryIntents"       JSONB NOT NULL,
  "questions"            JSONB NOT NULL,
  "nextTopics"           JSONB NOT NULL,
  "ownVideosToRecommend" JSONB,
  "evidenceJson"         JSONB NOT NULL,
  "providerUsed"         TEXT,
  "modelUsed"            TEXT,
  "createdById"          TEXT NOT NULL,
  "createdAt"            TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "search_intent_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "search_intent_reports_projectId_createdAt_idx"
  ON "search_intent_reports"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "search_intent_reports_category_createdAt_idx"
  ON "search_intent_reports"("category", "createdAt");

-- §2 Regional Intelligence
CREATE TABLE IF NOT EXISTS "regional_insight_reports" (
  "id"                  TEXT NOT NULL,
  "region"              TEXT NOT NULL,
  "category"            "ResearchCategory" NOT NULL DEFAULT 'NEET',
  "languagePreferences" JSONB NOT NULL,
  "searchPhrases"       JSONB NOT NULL,
  "contentGaps"         JSONB NOT NULL,
  "observedVsEstimate"  JSONB NOT NULL,
  "evidenceJson"        JSONB NOT NULL,
  "providerUsed"        TEXT,
  "modelUsed"           TEXT,
  "createdById"         TEXT NOT NULL,
  "createdAt"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "regional_insight_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "regional_insight_reports_region_category_createdAt_idx"
  ON "regional_insight_reports"("region", "category", "createdAt");
