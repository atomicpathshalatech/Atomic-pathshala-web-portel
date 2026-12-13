-- Feature 3 — NCERT highlight batch authoring job (progress tracking).
--
-- APPLY WITH `prisma migrate deploy` IN THE DEPLOY ENVIRONMENT ONLY.
-- Do NOT run `prisma migrate dev` / `db push` locally: DIRECT_URL points at the
-- live production database and prod is ahead of local migrations.

-- CreateTable
CREATE TABLE "ncert_highlight_jobs" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'DOCUMENT',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "totalPages" INTEGER NOT NULL DEFAULT 0,
    "processedPages" INTEGER NOT NULL DEFAULT 0,
    "failedPages" INTEGER NOT NULL DEFAULT 0,
    "highlightsCreated" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "createdById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ncert_highlight_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ncert_highlight_jobs_documentId_status_idx" ON "ncert_highlight_jobs"("documentId", "status");

-- AddForeignKey
ALTER TABLE "ncert_highlight_jobs" ADD CONSTRAINT "ncert_highlight_jobs_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ncert_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
