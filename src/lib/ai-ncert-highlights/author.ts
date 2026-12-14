import "server-only";
import { Prisma, NcertHighlightCategory, NcertHighlightReviewStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { studioProviderRouter } from "@/lib/ai-studio";
import { HIGHLIGHT_SYSTEM_PROMPT, buildHighlightUserPrompt } from "./prompt";
import { loadVerifiedPyqsForSubject, type VerifiedPyqRecord } from "./pyq-matcher";
import {
  analyzePageHybrid,
  computeTextHash,
  type HybridCandidateHighlight,
} from "./deterministic-analyzer";
import {
  MAX_HIGHLIGHTS_PER_PAGE,
  MIN_PAGE_TEXT_LENGTH,
  NCERT_HIGHLIGHT_ALGORITHM_VERSION,
  NCERT_HIGHLIGHTS_FEATURE,
  type HighlightEvidence,
  type PageHighlightResult,
  type RawModelHighlight,
} from "./types";

const VALID_CATEGORIES = new Set<string>([
  NcertHighlightCategory.PYQ_ASKED,
  NcertHighlightCategory.PREDICTION_2027,
  NcertHighlightCategory.CORE_CONCEPT,
  NcertHighlightCategory.FIGURE_TABLE,
]);

function extractJsonObject(raw: string): unknown {
  const trimmed = (raw || "").trim();
  if (!trimmed) throw new Error("Empty model response");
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

function mergeAiWithHybrid(
  rawList: RawModelHighlight[],
  extractedText: string,
  pyqs: VerifiedPyqRecord[],
  hybridCandidates: HybridCandidateHighlight[]
): { planned: HybridCandidateHighlight[]; droppedNonVerbatim: number } {
  const pyqById = new Map(pyqs.map((p) => [p.sourceId, p]));
  const planned: HybridCandidateHighlight[] = [];
  const claimed: Array<[number, number]> = [];
  let droppedNonVerbatim = 0;

  for (const raw of rawList) {
    if (planned.length >= MAX_HIGHLIGHTS_PER_PAGE) break;
    const quote = typeof raw?.quote === "string" ? raw.quote.trim() : "";
    if (!quote || !VALID_CATEGORIES.has(raw?.category as string)) {
      if (quote) droppedNonVerbatim += 1;
      continue;
    }

    let from = 0;
    let start = -1;
    while (from <= extractedText.length) {
      const idx = extractedText.indexOf(quote, from);
      if (idx === -1) break;
      const end = idx + quote.length;
      if (!claimed.some(([s, e]) => idx < e && end > s)) {
        start = idx;
        break;
      }
      from = idx + 1;
    }

    if (start === -1) {
      droppedNonVerbatim += 1;
      continue;
    }

    const end = start + quote.length;
    claimed.push([start, end]);

    // Anti-fabrication guard: PYQ_ASKED is only allowed when backed by real DB PYQ records
    const validSourceIds = Array.isArray(raw.sourceIds)
      ? Array.from(new Set(raw.sourceIds.filter((id) => pyqById.has(id))))
      : [];
    const matchedPyqs = validSourceIds.map((id) => {
      const p = pyqById.get(id)!;
      return {
        sourceId: p.sourceId,
        provenance: p.provenance,
        exam: p.exam,
        year: p.year,
        questionCode: p.questionCode,
        snippet: p.snippet,
        confidence: 0.85,
      };
    });

    let category = raw.category as NcertHighlightCategory;
    if (category === NcertHighlightCategory.PYQ_ASKED && matchedPyqs.length === 0) {
      category = NcertHighlightCategory.PREDICTION_2027;
    }

    const pyqYears = matchedPyqs.map((m) => m.year);
    const confidence =
      typeof raw.confidence === "number" && raw.confidence >= 0 && raw.confidence <= 1
        ? raw.confidence
        : 0.72;
    const importanceTier: 1 | 2 | 3 | 4 =
      category === NcertHighlightCategory.PYQ_ASKED
        ? 1
        : category === NcertHighlightCategory.PREDICTION_2027 ||
            category === NcertHighlightCategory.FIGURE_TABLE
          ? 2
          : 3;

    const evidence: HighlightEvidence = {
      sourceIds: validSourceIds,
      pyqYears,
      why:
        typeof raw.why === "string" && raw.why.trim()
          ? raw.why.trim().slice(0, 500)
          : category === NcertHighlightCategory.PYQ_ASKED
            ? "Verified PYQ linkage from database."
            : "High Exam Relevance — Evidence Limited.",
      pyqMatches: matchedPyqs.length > 0 ? matchedPyqs : undefined,
      evidenceLabel:
        category === NcertHighlightCategory.PYQ_ASKED
          ? "PYQ_VERIFIED"
          : category === NcertHighlightCategory.FIGURE_TABLE
            ? "FIGURE_TABLE"
            : category === NcertHighlightCategory.CORE_CONCEPT
              ? "NCERT_CORE"
              : "HIGH_RELEVANCE_EVIDENCE_LIMITED",
      tier: importanceTier,
      signals: ["ai_hybrid_analysis"],
    };

    planned.push({
      category,
      quote,
      startOffset: start,
      endOffset: end,
      importanceTier,
      importanceScore: Math.max(0.55, Math.min(0.98, confidence)),
      confidence,
      evidence,
    });
  }

  // Merge non-overlapping hybrid candidates so figures, PYQs, and core facts are never missed
  for (const hc of hybridCandidates) {
    if (planned.length >= MAX_HIGHLIGHTS_PER_PAGE) break;
    const overlaps = claimed.some(([s, e]) => hc.startOffset < e && hc.endOffset > s);
    if (!overlaps) {
      claimed.push([hc.startOffset, hc.endOffset]);
      planned.push(hc);
    }
  }

  planned.sort((a, b) => a.startOffset - b.startOffset);
  return { planned, droppedNonVerbatim };
}

export interface AuthorPageOptions {
  pageId: string;
  userId: string;
  roleName?: string;
  jobId?: string;
  replacePending?: boolean;
  autoPublish?: boolean;
  forceReprocess?: boolean;
  useAi?: boolean;
}

export async function authorHighlightsForPage(
  opts: AuthorPageOptions
): Promise<PageHighlightResult> {
  const { pageId, userId, roleName, jobId } = opts;
  const replacePending = opts.replacePending !== false;
  const autoPublish = opts.autoPublish !== false;
  const useAi = opts.useAi !== false;

  const page = await prisma.ncertPage.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      pageNumber: true,
      documentId: true,
      extractedText: true,
      highlightStatus: true,
      highlightTextHash: true,
      highlightAlgorithmVersion: true,
      document: {
        select: {
          academicSubject: { select: { name: true } },
          academicChapter: { select: { title: true } },
        },
      },
    },
  });
  if (!page) throw new Error(`NcertPage ${pageId} not found`);

  const subject = page.document?.academicSubject?.name ?? null;
  const chapterTitle = page.document?.academicChapter?.title ?? null;
  const text = page.extractedText || "";
  const textHash = computeTextHash(text);

  const base: PageHighlightResult = {
    pageId: page.id,
    pageNumber: page.pageNumber,
    created: 0,
    autoApproved: 0,
    pendingReview: 0,
    segmentsAnalyzed: 0,
    droppedNonVerbatim: 0,
    retrievedPyqs: 0,
    provider: null,
    model: null,
    usedFallback: false,
    skipped: false,
  };

  if (
    !opts.forceReprocess &&
    page.highlightTextHash === textHash &&
    page.highlightAlgorithmVersion === NCERT_HIGHLIGHT_ALGORITHM_VERSION &&
    (page.highlightStatus === "HIGHLIGHTED" || page.highlightStatus === "NO_HIGHLIGHTABLE_CONTENT")
  ) {
    return { ...base, skipped: true, skippedReason: "Already processed with current content hash" };
  }

  if (text.trim().length < MIN_PAGE_TEXT_LENGTH) {
    await prisma.ncertPage.update({
      where: { id: page.id },
      data: {
        highlightStatus: "SKIPPED",
        highlightTextHash: textHash,
        highlightAlgorithmVersion: NCERT_HIGHLIGHT_ALGORITHM_VERSION,
        highlightStatsJson: {
          segmentsAnalyzed: 0,
          highlightedCount: 0,
          reason: "Page text shorter than minimum threshold",
          lastProcessedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
    return { ...base, skipped: true, skippedReason: "Page text too short to highlight" };
  }

  const pyqs = await loadVerifiedPyqsForSubject({ subject, chapterTitle, passage: text });
  const hybrid = analyzePageHybrid({
    extractedText: text,
    subject,
    chapterTitle,
    pyqs,
  });

  let planned: HybridCandidateHighlight[] = hybrid.candidates;
  let droppedNonVerbatim = 0;
  let provider: string | null = "hybrid-deterministic";
  let model: string | null = NCERT_HIGHLIGHT_ALGORITHM_VERSION;
  let usedFallback = true;

  if (useAi) {
    try {
      const ragStylePyqs = pyqs.slice(0, 8).map((p) => ({
        id: p.sourceId,
        sourceId: p.sourceId,
        source: "PYQ" as const,
        subject: subject || "",
        chapter: p.chapter || chapterTitle || "",
        year: p.year,
        exam: p.exam,
        content: p.snippet,
        similarity: 0.85,
      }));

      const completion = await studioProviderRouter.generateText({
        systemPrompt: HIGHLIGHT_SYSTEM_PROMPT,
        prompt: buildHighlightUserPrompt({
          subject,
          pageNumber: page.pageNumber,
          passage: text,
          pyqs: ragStylePyqs,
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

      const parsed = extractJsonObject(completion.text) as { highlights?: RawModelHighlight[] };
      const rawList = Array.isArray(parsed?.highlights) ? parsed.highlights : [];
      if (rawList.length > 0) {
        const merged = mergeAiWithHybrid(rawList, text, pyqs, hybrid.candidates);
        planned = merged.planned;
        droppedNonVerbatim = merged.droppedNonVerbatim;
        provider = completion.provider;
        model = completion.model;
        usedFallback = false;
      }
    } catch (err) {
      // Seamless fallback to deterministic + DB PYQ hybrid engine so provider quota/network issues never drop coverage
      console.warn(
        `[ai-ncert-highlights/author] AI enrichment unavailable for page ${page.pageNumber}, using hybrid engine:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  let autoApproved = 0;
  let pendingReview = 0;

  const created = await prisma.$transaction(async (tx) => {
    if (replacePending) {
      await tx.ncertHighlight.deleteMany({
        where: {
          pageId: page.id,
          ...(opts.forceReprocess ? {} : { reviewStatus: "PENDING" }),
        },
      });
    }
    if (planned.length === 0) return 0;

    // Avoid inserting exact duplicate quotes already present on this page
    const existingQuotes = new Set(
      (
        await tx.ncertHighlight.findMany({
          where: { pageId: page.id },
          select: { quote: true },
        })
      ).map((r) => r.quote)
    );

    const toInsert = planned.filter((p) => !existingQuotes.has(p.quote));
    if (toInsert.length === 0) return 0;

    const rows = toInsert.map((p) => {
      const status: NcertHighlightReviewStatus =
        autoPublish && p.confidence >= 0.6
          ? NcertHighlightReviewStatus.APPROVED
          : NcertHighlightReviewStatus.PENDING;
      if (status === NcertHighlightReviewStatus.APPROVED) autoApproved += 1;
      else pendingReview += 1;

      return {
        pageId: page.id,
        documentId: page.documentId,
        category: p.category,
        quote: p.quote,
        startOffset: p.startOffset,
        endOffset: p.endOffset,
        evidenceJson: p.evidence as unknown as Prisma.InputJsonValue,
        confidence: p.confidence,
        importanceTier: p.importanceTier,
        importanceScore: p.importanceScore,
        textHash,
        algorithmVersion: NCERT_HIGHLIGHT_ALGORITHM_VERSION,
        expectedQuestionsJson: p.expectedQuestions
          ? (p.expectedQuestions as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        reviewStatus: status,
        reviewedAt: status === NcertHighlightReviewStatus.APPROVED ? new Date() : null,
        provider,
        model,
        createdById: userId,
      };
    });

    const res = await tx.ncertHighlight.createMany({ data: rows });
    return res.count;
  });

  await prisma.ncertPage.update({
    where: { id: page.id },
    data: {
      highlightStatus: planned.length > 0 ? "HIGHLIGHTED" : "NO_HIGHLIGHTABLE_CONTENT",
      highlightTextHash: textHash,
      highlightAlgorithmVersion: NCERT_HIGHLIGHT_ALGORITHM_VERSION,
      highlightStatsJson: {
        segmentsAnalyzed: hybrid.segmentsAnalyzed,
        highlightedCount: planned.length,
        autoApproved,
        pendingReview,
        pyqMatchedCount: planned.filter((p) => p.category === NcertHighlightCategory.PYQ_ASKED).length,
        usedFallback,
        lastProcessedAt: new Date().toISOString(),
      } as Prisma.InputJsonValue,
    },
  });

  return {
    ...base,
    created,
    autoApproved,
    pendingReview,
    segmentsAnalyzed: hybrid.segmentsAnalyzed,
    droppedNonVerbatim,
    retrievedPyqs: pyqs.length,
    provider,
    model,
    usedFallback,
  };
}
