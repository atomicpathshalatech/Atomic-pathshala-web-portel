-- Prompt 01 — Unified Content Package state layer (additive, non-destructive).
-- Apply on prod with `prisma migrate deploy` against DIRECT_URL.

-- CreateEnum
CREATE TYPE "ContentPackageSectionKey" AS ENUM ('STRATEGY', 'RESEARCH', 'SCRIPT', 'VOICE', 'VISUALS', 'MUSIC', 'THUMBNAIL', 'SEO', 'SOCIAL', 'PUBLISHING');

-- CreateEnum
CREATE TYPE "ContentPackageSectionStatus" AS ENUM ('PENDING', 'GENERATING', 'READY', 'STALE', 'APPROVED', 'FAILED');

-- CreateTable
CREATE TABLE "content_package_sections" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sectionKey" "ContentPackageSectionKey" NOT NULL,
    "status" "ContentPackageSectionStatus" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 0,
    "payloadJson" JSONB,
    "sourceHash" TEXT,
    "provider" TEXT,
    "model" TEXT,
    "errorMessage" TEXT,
    "jobId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "content_package_sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_package_section_versions" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "label" TEXT NOT NULL DEFAULT 'Version',
    "payloadJson" JSONB,
    "provider" TEXT,
    "model" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_package_section_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "content_package_sections_projectId_sectionKey_key" ON "content_package_sections"("projectId", "sectionKey");

-- CreateIndex
CREATE INDEX "content_package_sections_projectId_status_idx" ON "content_package_sections"("projectId", "status");

-- CreateIndex
CREATE INDEX "content_package_section_versions_sectionId_versionNumber_idx" ON "content_package_section_versions"("sectionId", "versionNumber");

-- AddForeignKey
ALTER TABLE "content_package_sections" ADD CONSTRAINT "content_package_sections_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "content_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_package_section_versions" ADD CONSTRAINT "content_package_section_versions_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "content_package_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
