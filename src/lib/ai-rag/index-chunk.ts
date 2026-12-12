import "server-only";
import { randomUUID } from "crypto";
import { Prisma, RagSource } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { embedText, toVectorLiteral } from "./embeddings";
import { estimateTokenCount } from "@/lib/ai-gateway/token-estimator";

export interface RagChunkInput {
  source: RagSource;
  sourceId: string;
  text: string;
  subject?: string | null;
  classExam?: string | null;
  board?: string | null;
  year?: number | null;
  topicNodeId?: string | null;
}

/**
 * Embed `text` and insert one RAG chunk. Uses $executeRaw because the embedding
 * column is an Unsupported pgvector type. Returns the new row id.
 */
export async function indexChunk(input: RagChunkInput): Promise<string> {
  const text = (input.text || "").trim();
  if (!text) throw new Error("indexChunk: text is empty.");

  const vec = await embedText(text);
  const id = randomUUID();
  const vecLiteral = toVectorLiteral(vec);
  const tokens = estimateTokenCount(text);

  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "rag_chunks"
      ("id", "source", "sourceId", "subject", "classExam", "board", "year", "topicNodeId", "text", "tokens", "embedding")
    VALUES (
      ${id},
      ${input.source}::"RagSource",
      ${input.sourceId},
      ${input.subject ?? null},
      ${input.classExam ?? null},
      ${input.board ?? null},
      ${input.year ?? null},
      ${input.topicNodeId ?? null},
      ${text},
      ${tokens},
      ${vecLiteral}::vector
    )
  `);

  return id;
}

/**
 * Remove every chunk for a source document, so it can be re-indexed cleanly.
 * deleteMany is allowed on the model even though `embedding` is Unsupported.
 */
export async function deleteChunksForSource(source: RagSource, sourceId: string): Promise<number> {
  const res = await prisma.ragChunk.deleteMany({ where: { source, sourceId } });
  return res.count;
}

/** Re-index a source document: drop its existing chunks, then insert new ones. */
export async function reindexSource(
  source: RagSource,
  sourceId: string,
  chunks: Array<Omit<RagChunkInput, "source" | "sourceId">>
): Promise<number> {
  await deleteChunksForSource(source, sourceId);
  let inserted = 0;
  for (const c of chunks) {
    await indexChunk({ ...c, source, sourceId });
    inserted += 1;
  }
  return inserted;
}
