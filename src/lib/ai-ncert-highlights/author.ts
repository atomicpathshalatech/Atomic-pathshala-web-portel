import "server-only";
import { Prisma, NcertHighlightCategory } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retrieve, type RagHit } from "@/lib/ai-rag/retrieve";
import { studioProviderRouter } from "@/lib/ai-studio";
import { HIGHLIGHT_SYSTEM_PROMPT, buildHighlightUserPrompt } from "./prompt";
import {
  MAX_HIGHLIGHTS_PER_PAGE,
  MIN_PAGE_TEXT_LENGTH,
  NCERT_HIGHLIGHTS_FEATURE,
  RETRIEVAL_K,
  RETRIEVAL_QUERY_MAX_CHARS,
  type HighlightEvidence,
  type PageHighlightResult,
  type RawModelHighlight,
} from "./types";

const VALID_CATEGORIES = new Set<string>([
  NcertHighlightCategory.PYQ_ASKED,
  NcertHighlightCategory.PREDICTION_2027,
]);

/** Pull the first balanced JSON object out of a model response (strips fences). */
function extractJsonObject(raw: string): unknown {
  const trimmed = (raw || "").trim();
  if (!trimmed) throw new Error("Empty model response");
  // Fast path: already clean JSON.
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("No JSON object found in model response");
  }
  return JSON.parse(trimmed.slice(start, end + 1));
}

/** Retrieve related PYQ chunks for a page, retrying without the subject filter. */
async function retrievePyqs(passage: string, subject: string | null): Promise<RagHit[]> {
  const query = passage.slice(0, RETRIEVAL_QUERY_MAX_CHARS);
  if (subject) {
    const hits = await retrieve(query, { source: "PYQ", subject }, RETRIEVAL_K);
    if (hits.length > 0) return hits;
    // Subject strings in ExtractedQuestion (e.g. "Botany") may not match the
    // AcademicSubject name (e.g. "Biology"); fall back to source-only.
  }
  return retrieve(query, { source: "PYQ" }, RETRIEVAL_K);
}

interface PlannedHighlight {
  category: NcertHighlightCategory;
  quote: string;
  startOffset: number;
  endOffset: number;
  evidence: HighlightEvidence;
  confidence: number;
}

/**
 * Turn the model's raw spans into DB-ready rows:
 * - drop any span that is not an exact substring of `extractedText`;
 * - compute char offsets, picking the first occurrence not already claimed by
 *   another span (so duplicate quotes don't collapse onto one range);
 * - restrict cited sourceIds to ids that were actually retrieved.
 */
function planHighlights(
  rawList: RawModelHighlight[],
  extractedText: string,
  allowedSourceIds: Set<string>
): { planned: PlannedHighlight[]; droppedNonVerbatim: number } {
  const planned: PlannedHighlight[] = [];
  const claimed: Array<[number, number]> = [];
  let droppedNonVerbatim = 0;

  for (const raw of rawList) {
    if (planned.length >= MAX_HIGHLIGHTS_PER_PAGE) break;
    const quote = typeof raw?.quote === "string" ? raw.quote : "";
    if (!quote || !VALID_CATEGORIES.has(raw?.category as string)) {
      if (quote) droppedNonVerbatim += 1;
      continue;
    }

    // Find the first occurrence of the verbatim quote not overlapping a claim.
    let from = 0;
    let start = -1;
    while (from <= extractedText.length) {
      const idx = extractedText.indexOf(quote, from);
      if (idx === -1) break;
      const end = idx + quote.length;
      const overlaps = claimed.some(([s, e]) => idx < e && end > s);
      if (!overlaps) {
        start = idx;
        break;
      }
      from = idx + 1;
    }

    if (start === -1) {
      // Not an exact substring (hallucinated / paraphrased) — anti-hallucination drop.
      droppedNonVerbatim += 1;
      continue;
    }
    const end = start + quote.length;
    claimed.push([start, end]);

    const pyqYears = Array.isArray(raw.pyqYears)
      ? Array.from(
          new Set(
            raw.pyqYears
              .map((y) => Number(y))
              .filter((y) => Number.isInteger(y) && y > 1990 && y < 2100)
          )
        )
      : [];
    const sourceIds = Array.isArray(raw.sourceIds)
      ? Array.from(new Set(raw.sourceIds.filter((id) => allowedSourceIds.has(id))))
      : [];
    const confidence =
      typeof raw.confidence === "number" && raw.confidence >= 0 && raw.confidence <= 1
        ? raw.confidence
        : 0.5;

    planned.push({
      category: raw.category as NcertHighlightCategory,
      quote,
      startOffset: start,
      endOffset: end,
      evidence: {
        sourceIds,
        pyqYears,
        why: typeof raw.why === "string" ? raw.why.slice(0, 500) : "",
      },
      confidence,
    });
  }

  return { planned, droppedNonVerbatim };
}

export interface AuthorPageOptions {
  pageId: string;
  userId: string;
  roleName?: string;
  /** Pusher/job attribution; not required. */
  jobId?: string;
  /**
   * Replace existing PENDING highlights for this page before inserting
   * (default true). APPROVED / REJECTED rows are always preserved — a
   * teacher's decision is never discarded by a re-run.
   */
  replacePending?: boolean;
}

/**
 * Author highlights for a single NCERT page: retrieve related PYQs, ask the
 * budget-gated studio router for spans, drop anything not verbatim, and
 * persist the survivors as PENDING NcertHighlight rows.
 *
 * Throws StudioProviderError (BUDGET_EXCEEDED / NOT_CONFIGURED / …) up to the
 * caller so the job/route can surface it — never swallow budget failures.
 */
export async function authorHighlightsForPage(
  opts: AuthorPageOptions
): Promise<PageHighlightResult> {
  const { pageId, userId, roleName, jobId } = opts;
  const replacePending = opts.replacePending !== false;

  const page = await prisma.ncertPage.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      pageNumber: true,
      documentId: true,
      extractedText: true,
      document: { select: { academicSubject: { select: { name: true } } } },
    },
  });
  if (!page) throw new Error(`NcertPage ${pageId} not found`);

  const subject = page.document?.academicSubject?.name ?? null;
  const text = page.extractedText || "";

  const base: PageHighlightResult = {
    pageId: page.id,
    pageNumber: page.pageNumber,
    created: 0,
    droppedNonVerbatim: 0,
    retrievedPyqs: 0,
    provider: null,
    model: null,
    skipped: false,
  };

  if (text.trim().length < MIN_PAGE_TEXT_LENGTH) {
    return { ...base, skipped: true, skippedReason: "Page text too short to highlight" };
  }

  const pyqs = await retrievePyqs(text, subject);
  const allowedSourceIds = new Set(pyqs.map((h) => h.sourceId));

  const completion = await studioProviderRouter.generateText({
    systemPrompt: HIGHLIGHT_SYSTEM_PROMPT,
    prompt: buildHighlightUserPrompt({
      subject,
      pageNumber: page.pageNumber,
      passage: text,
      pyqs,
    }),
    taskType: "TOPIC_ANALYSIS",
    responseFormat: "json",
    temperature: 0.2,
    maxTokens: 2048,
    feature: NCERT_HIGHLIGHTS_FEATURE,
    userId,
    roleName,
    jobId,
  });

  let rawList: RawModelHighlight[] = [];
  try {
    const parsed = extractJsonObject(completion.text) as { highlights?: RawModelHighlight[] };
    rawList = Array.isArray(parsed?.highlights) ? parsed.highlights : [];
  } catch (err) {
    throw new Error(
      `Failed to parse highlight JSON from ${completion.provider}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const { planned, droppedNonVerbatim } = planHighlights(rawList, text, allowedSourceIds);

  const created = await prisma.$transaction(async (tx) => {
    if (replacePending) {
      await tx.ncertHighlight.deleteMany({
        where: { pageId: page.id, reviewStatus: "PENDING" },
      });
    }
    if (planned.length === 0) return 0;
    const res = await tx.ncertHighlight.createMany({
      data: planned.map((p) => ({
        pageId: page.id,
        documentId: page.documentId,
        category: p.category,
        quote: p.quote,
        startOffset: p.startOffset,
        endOffset: p.endOffset,
        evidenceJson: p.evidence as unknown as Prisma.InputJsonValue,
        confidence: p.confidence,
        provider: completion.provider,
        model: completion.model,
        createdById: userId,
      })),
    });
    return res.count;
  });

  return {
    ...base,
    created,
    droppedNonVerbatim,
    retrievedPyqs: pyqs.length,
    provider: completion.provider,
    model: completion.model,
  };
}
