-- APPLY WITH prisma migrate deploy IN DEPLOY ENV ONLY — do NOT migrate dev/db push locally (DIRECT_URL = prod)
--
-- Phase 3: NCERT Smart Reader two-colour highlight system.
-- Adds the NcertHighlight table (AI-authored, teacher-reviewed spans over an
-- NcertPage's extractedText) plus its two enums. No FK is added for
-- documentId / createdById / reviewedById on purpose — highlight rows are
-- cleaned up through the ON DELETE CASCADE from "ncert_pages" ("pageId").

-- CreateEnum
CREATE TYPE "NcertHighlightCategory" AS ENUM ('PYQ_ASKED', 'PREDICTION_2027');

-- CreateEnum
CREATE TYPE "NcertHighlightReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "ncert_highlights" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "category" "NcertHighlightCategory" NOT NULL,
    "quote" TEXT NOT NULL,
    "startOffset" INTEGER NOT NULL,
    "endOffset" INTEGER NOT NULL,
    "evidenceJson" JSONB NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reviewStatus" "NcertHighlightReviewStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "provider" TEXT,
    "model" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ncert_highlights_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ncert_highlights_pageId_reviewStatus_idx" ON "ncert_highlights"("pageId", "reviewStatus");

-- CreateIndex
CREATE INDEX "ncert_highlights_documentId_category_idx" ON "ncert_highlights"("documentId", "category");

-- AddForeignKey
ALTER TABLE "ncert_highlights" ADD CONSTRAINT "ncert_highlights_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "ncert_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
