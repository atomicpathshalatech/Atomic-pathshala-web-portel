import "server-only";
import { NcertHighlightCategory, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retrieve } from "@/lib/ai-rag/retrieve";
import { studioProviderRouter } from "@/lib/ai-studio";
import {
  HIGHLIGHT_SYSTEM_PROMPT,
  buildHighlightUserPrompt,
  type PyqContextItem,
} from "./prompt";

/** How many PYQs to pull as grounding context per page. */
const PYQ_RETRIEVAL_K = 8;
/** Cap the passage length sent to the model (keeps cost + latency bounded). */
const MAX_PASSAGE_CHARS = 6000;

export interface PageForAuthoring {
  id: string;
  documentId: string;
  pageNumber: number;
  extractedText: string;
}

export interface AuthorHighlightsParams {
  page: PageForAuthoring;
  subject: string | null;
  classExam: string | null;
  userId: string;
  roleName?: string;
  jobId?: string;
}

export interface AuthorHighlightsResult {
  created: number;
  /** Spans the model returned that were not an exact substring of the page. */
  dropped: number;
  pyqsRetrieved: number;
  provider: string | null;
  model: string | null;
}

interface ModelHighlight {
  category?: string;
  quote?: string;
  evidence?: {
    sourceIds?: unknown;
    pyqYears?: unknown;
    why?: unknown;
  };
  confidence?: unknown;
}

function toCategory(raw: unknown): NcertHighlightCategory | null {
  if (raw === "PYQ_ASKED") return NcertHighlightCategory.PYQ_ASKED;
  if (raw === "PREDICTION_2027") return NcertHighlightCategory.PREDICTION_2027;
  return null;
}

/** Extract the first JSON object from a model response (tolerant of fences). */
function parseModelJson(text: string): { highlights?: ModelHighlight[] } | null {
  if (!text) return null;
  const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function sanitizeStringArray(value: unknown, allowed?: Set<string>): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== "string") continue;
    const t = v.trim();
    if (!t) continue;
    if (allowed && !allowed.has(t)) continue;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

function sanitizeYearArray(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const out: number[] = [];
  for (const v of value) {
    const n = typeof v === "number" ? v : typeof v === "string" ? parseInt(v, 10) : NaN;
    if (Number.isFinite(n) && n >= 1980 && n <= 2100 && !out.includes(n)) out.push(n);
  }
  return out;
}

function clampConfidence(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? parseFloat(value) : NaN;
  if (!Number.isFinite(n)) return 0.5;
  return Math.min(1, Math.max(0, n));
}

/**
 * Feature 3 authoring engine: for one NCERT page, retrieve related PYQs, ask
 * the budget-gated studio router for verbatim exam-critical spans, drop any
 * hallucinated span (not an exact substring of the page text), and persist the
 * survivors as PENDING NcertHighlight rows awaiting teacher review.
 *
 * Idempotent per page: existing PENDING rows for the page are cleared first so
 * re-running a job doesn't pile up duplicate drafts. APPROVED / REJECTED rows
 * (already reviewed by a teacher) are never touched.
 */
export async function authorHighlightsForPage(
  params: AuthorHighlightsParams
): Promise<AuthorHighlightsResult> {
  const { page, subject, classExam, userId, roleName, jobId } = params;
  const passage = (page.extractedText || "").trim();

  if (passage.length < 40) {
    return { created: 0, dropped: 0, pyqsRetrieved: 0, provider: null, model: null };
  }

  // 1. Retrieve related PYQs (source "PYQ" + subject) to ground the analysis.
  let pyqs: PyqContextItem[] = [];
  try {
    const hits = await retrieve(
      passage.slice(0, MAX_PASSAGE_CHARS),
      { source: "PYQ", subject: subject ?? undefined },
      PYQ_RETRIEVAL_K
    );
    pyqs = hits.map((h) => ({ sourceId: h.sourceId, year: h.year, text: h.text }));
  } catch (err) {
    // Retrieval failure (e.g. embeddings key missing) must not crash the whole
    // job — proceed with no PYQ context; the model can still mark predictions.
    console.error("[ai-ncert-highlights] PYQ retrieval failed:", err);
  }

  const allowedSourceIds = new Set(pyqs.map((p) => p.sourceId));

  // 2. Budget-gated router call → strict JSON.
  const response = await studioProviderRouter.generateText({
    prompt: buildHighlightUserPrompt({
      subject,
      classExam,
      pageNumber: page.pageNumber,
      passage: passage.slice(0, MAX_PASSAGE_CHARS),
      pyqs,
    }),
    systemPrompt: HIGHLIGHT_SYSTEM_PROMPT,
    taskType: "TOPIC_ANALYSIS",
    responseFormat: "json",
    temperature: 0.2,
    maxTokens: 2000,
    feature: "NCERT_HIGHLIGHTS",
    userId,
    roleName,
    jobId,
  });

  const parsed = parseModelJson(response.text);
  const rawHighlights = Array.isArray(parsed?.highlights) ? parsed!.highlights! : [];

  // 3. Validate + anti-hallucination: drop any span not verbatim in the page.
  const rows: Prisma.NcertHighlightCreateManyInput[] = [];
  let dropped = 0;

  for (const h of rawHighlights) {
    const category = toCategory(h.category);
    const quote = typeof h.quote === "string" ? h.quote : "";
    if (!category || !quote) {
      dropped += 1;
      continue;
    }

    const startOffset = passage.indexOf(quote);
    if (startOffset === -1) {
      // Not an exact substring — hallucinated or paraphrased. Drop it.
      dropped += 1;
      continue;
    }

    const sourceIds = sanitizeStringArray(h.evidence?.sourceIds, allowedSourceIds);
    const pyqYears = sanitizeYearArray(h.evidence?.pyqYears);
    const why = typeof h.evidence?.why === "string" ? h.evidence.why.trim().slice(0, 500) : "";

    rows.push({
      pageId: page.id,
      documentId: page.documentId,
      category,
      quote,
      startOffset,
      endOffset: startOffset + quote.length,
      evidenceJson: { sourceIds, pyqYears, why },
      confidence: clampConfidence(h.confidence),
      reviewStatus: "PENDING",
      provider: response.provider,
      model: response.model,
      createdById: userId,
    });
  }

  // 4. Persist: clear stale PENDING drafts for this page, then insert fresh.
  const created = await prisma.$transaction(async (tx) => {
    await tx.ncertHighlight.deleteMany({
      where: { pageId: page.id, reviewStatus: "PENDING" },
    });
    if (rows.length === 0) return 0;
    const res = await tx.ncertHighlight.createMany({ data: rows });
    return res.count;
  });

  return {
    created,
    dropped,
    pyqsRetrieved: pyqs.length,
    provider: response.provider,
    model: response.model,
  };
}
