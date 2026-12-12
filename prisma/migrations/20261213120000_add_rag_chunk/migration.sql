-- Phase 1 RAG: pgvector-backed retrieval table.
--
-- APPLY WITH `prisma migrate deploy` IN THE DEPLOY ENVIRONMENT ONLY.
-- Do NOT run `prisma migrate dev` / `db push` locally: DIRECT_URL points at the
-- live production database and prod is ahead of local migrations.
--
-- Requires the `vector` extension to be available on the Postgres instance.
-- On Supabase/Neon enable "vector" in the dashboard first if CREATE EXTENSION
-- is not permitted for the app role.

CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "RagSource" AS ENUM ('NCERT', 'PYQ', 'BOARD_PAPER', 'MODULE', 'SYLLABUS');

-- CreateTable
CREATE TABLE "rag_chunks" (
    "id" TEXT NOT NULL,
    "source" "RagSource" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "subject" TEXT,
    "classExam" TEXT,
    "board" TEXT,
    "year" INTEGER,
    "topicNodeId" TEXT,
    "text" TEXT NOT NULL,
    "tokens" INTEGER NOT NULL DEFAULT 0,
    "embedding" vector(768) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rag_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (scalar filters)
CREATE INDEX "rag_chunks_source_subject_classExam_idx" ON "rag_chunks"("source", "subject", "classExam");
CREATE INDEX "rag_chunks_topicNodeId_idx" ON "rag_chunks"("topicNodeId");
CREATE INDEX "rag_chunks_source_sourceId_idx" ON "rag_chunks"("source", "sourceId");

-- CreateIndex (approximate nearest-neighbour, cosine distance) for the vector
-- column. Not tracked by Prisma (Unsupported column), so it lives here only.
CREATE INDEX "rag_chunks_embedding_hnsw_idx" ON "rag_chunks" USING hnsw ("embedding" vector_cosine_ops);
