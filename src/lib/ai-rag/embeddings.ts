import "server-only";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { readGeminiKeys } from "@/lib/ai/gemini-models";

/**
 * Embedding dimension. MUST match the pgvector column width in the
 * 20261213120000_add_rag_chunk migration (vector(768)). Changing the model to
 * one with a different output size requires a new migration for the column.
 */
export const RAG_EMBED_DIM = 768;

// text-embedding-004 outputs 768-dim vectors. Override via env if you move to a
// different embedding model (and update the column dimension to match).
const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL || "text-embedding-004";

function resolveKey(): string {
  const direct = process.env.GEMINI_API_KEY?.trim();
  const key = direct || readGeminiKeys()[0];
  if (!key) {
    throw new Error("No Gemini API key configured for embeddings (GEMINI_API_KEY / GEMINI_API_KEYS).");
  }
  return key;
}

/** Embed a single piece of text into a RAG_EMBED_DIM-length vector. */
export async function embedText(text: string): Promise<number[]> {
  const trimmed = (text || "").trim();
  if (!trimmed) throw new Error("Cannot embed empty text.");

  const genAI = new GoogleGenerativeAI(resolveKey());
  const model = genAI.getGenerativeModel({ model: EMBED_MODEL });
  const res = await model.embedContent(trimmed);
  const values = res.embedding?.values;

  if (!values || values.length === 0) {
    throw new Error("Embedding provider returned no vector.");
  }
  if (values.length !== RAG_EMBED_DIM) {
    throw new Error(
      `Embedding dimension ${values.length} != expected ${RAG_EMBED_DIM}. ` +
        `Model "${EMBED_MODEL}" does not match the vector(${RAG_EMBED_DIM}) column.`
    );
  }
  return values;
}

/**
 * Embed many texts. Sequential by default to stay within embedding rate limits;
 * a backfill worker can batch/parallelise with its own concurrency control.
 */
export async function embedBatch(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (const t of texts) {
    out.push(await embedText(t));
  }
  return out;
}

/** Format a vector as a pgvector text literal, e.g. "[0.1,0.2,...]". */
export function toVectorLiteral(vec: number[]): string {
  return `[${vec.join(",")}]`;
}
