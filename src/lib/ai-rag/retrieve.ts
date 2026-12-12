import "server-only";
import { Prisma, RagSource } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { embedText, toVectorLiteral } from "./embeddings";

export interface RagRetrieveFilters {
  source?: RagSource;
  subject?: string;
  classExam?: string;
  board?: string;
  year?: number;
  topicNodeId?: string;
}

export interface RagHit {
  id: string;
  source: RagSource;
  sourceId: string;
  subject: string | null;
  classExam: string | null;
  board: string | null;
  year: number | null;
  topicNodeId: string | null;
  text: string;
  /** Cosine distance (0 = identical, 2 = opposite). */
  distance: number;
  /** Convenience: 1 - distance. */
  similarity: number;
}

interface RawRow {
  id: string;
  source: RagSource;
  sourceId: string;
  subject: string | null;
  classExam: string | null;
  board: string | null;
  year: number | null;
  topicNodeId: string | null;
  text: string;
  distance: number;
}

/** Semantic search: embed `queryText`, then nearest-neighbour over rag_chunks. */
export async function retrieve(
  queryText: string,
  filters: RagRetrieveFilters = {},
  k = 8
): Promise<RagHit[]> {
  const vec = await embedText(queryText);
  return retrieveByVector(vec, filters, k);
}

/** Nearest-neighbour search for a pre-computed query vector. */
export async function retrieveByVector(
  vec: number[],
  filters: RagRetrieveFilters = {},
  k = 8
): Promise<RagHit[]> {
  const limit = Math.min(Math.max(1, Math.floor(k)), 100);
  const vecLiteral = toVectorLiteral(vec);

  const conds: Prisma.Sql[] = [];
  if (filters.source) conds.push(Prisma.sql`"source" = ${filters.source}::"RagSource"`);
  if (filters.subject) conds.push(Prisma.sql`"subject" = ${filters.subject}`);
  if (filters.classExam) conds.push(Prisma.sql`"classExam" = ${filters.classExam}`);
  if (filters.board) conds.push(Prisma.sql`"board" = ${filters.board}`);
  if (typeof filters.year === "number") conds.push(Prisma.sql`"year" = ${filters.year}`);
  if (filters.topicNodeId) conds.push(Prisma.sql`"topicNodeId" = ${filters.topicNodeId}`);

  const whereSql = conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, " AND ")}` : Prisma.empty;

  const rows = await prisma.$queryRaw<RawRow[]>(Prisma.sql`
    SELECT "id", "source", "sourceId", "subject", "classExam", "board", "year",
           "topicNodeId", "text",
           ("embedding" <=> ${vecLiteral}::vector) AS distance
    FROM "rag_chunks"
    ${whereSql}
    ORDER BY "embedding" <=> ${vecLiteral}::vector
    LIMIT ${limit}
  `);

  return rows.map((r) => {
    const distance = Number(r.distance);
    return {
      id: r.id,
      source: r.source,
      sourceId: r.sourceId,
      subject: r.subject,
      classExam: r.classExam,
      board: r.board,
      year: r.year === null ? null : Number(r.year),
      topicNodeId: r.topicNodeId,
      text: r.text,
      distance,
      similarity: 1 - distance,
    };
  });
}
