-- Phase A (multimodal image generation): standalone user-uploaded source images
-- + link them from generation batches. All additive & back-compat.

-- 1) New table for teacher-uploaded source images (diagrams, tables, graphs).
CREATE TABLE IF NOT EXISTS "ai_source_images" (
  "id"            TEXT NOT NULL,
  "resourceId"    TEXT NOT NULL,
  "fileHash"      TEXT NOT NULL,
  "fileName"      TEXT NOT NULL,
  "fileUrl"       TEXT NOT NULL,
  "storageKey"    TEXT,
  "mimeType"      TEXT NOT NULL DEFAULT 'image/png',
  "fileSize"      INTEGER NOT NULL DEFAULT 0,
  "width"         INTEGER,
  "height"        INTEGER,
  "visionSummary" TEXT,
  "uploadedById"  TEXT NOT NULL,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_source_images_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ai_source_images_resourceId_key" ON "ai_source_images"("resourceId");
CREATE UNIQUE INDEX IF NOT EXISTS "ai_source_images_fileHash_key" ON "ai_source_images"("fileHash");
CREATE INDEX IF NOT EXISTS "ai_source_images_fileHash_idx" ON "ai_source_images"("fileHash");
CREATE INDEX IF NOT EXISTS "ai_source_images_uploadedById_idx" ON "ai_source_images"("uploadedById");

DO $$ BEGIN
  ALTER TABLE "ai_source_images"
    ADD CONSTRAINT "ai_source_images_uploadedById_fkey"
    FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2) Link uploaded images to a generation batch (JSON refs, like sourceRefs).
ALTER TABLE "ai_generation_batches" ADD COLUMN IF NOT EXISTS "imageRefs" JSONB;
