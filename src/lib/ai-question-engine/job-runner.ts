import crypto from "crypto";
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/db";
import { defaultAiProvider, matchSelectedTopic, describeSourceImage } from "./gemini-provider";
import { runQuestionValidationPipeline } from "./validator-pipeline";
import { withNewQuestionCode, toDifficulty } from "@/lib/questions/create-with-code";
import { createQuestion } from "@/lib/questions/question-management-service";
import { assertAnswerConsistency } from "@/lib/questions/answer-consistency";
import { bankTypeOf } from "./type-formats";
import { resolveDraftEligibility, DRAFTABLE_STATUSES } from "./draft-eligibility";
import { estimateDifficulty, reconcileDifficulty } from "./difficulty-estimator";
import { sanitizeCitation, verifyExcerpt } from "./citation-verify";
import { attachFigure } from "./prepare-figure";
import { runMultiModelAudit } from "@/lib/ai-provider/multi-model-hub";
import { QuestionSnapshot } from "@/lib/ai-provider/types";
import {
  GenerationLanguage,
  GenerationPlan,
  NeetDifficulty,
  QuestionQualityScores,
  QuestionValidationReport,
  RawAiGeneratedQuestion,
} from "./types";
import { PROMPT_VERSION } from "./prompt-templates";
import { GEMINI_TEXT_MODELS } from "@/lib/ai/gemini-models";

/**
 * The generate route runs for at most 300 s on Vercel (maxDuration). The
 * worker keeps inside that: generation stops starting new chunks after
 * GENERATE_BUDGET_MS, validation after WORK_BUDGET_MS — anything left is
 * saved as "needs review" so nothing is lost and the batch always finishes.
 */
const GENERATE_BUDGET_MS = 150_000;
const WORK_BUDGET_MS = 265_000;
const VALIDATION_CONCURRENCY = 6;
/** A PROCESSING batch with no update for this long has been cut off (see recoverStaleBatch). */
export const STALE_BATCH_MS = 6 * 60 * 1000;

export function generateBatchCode(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randPart = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `GEN-${datePart}-${randPart}`;
}

export interface StartJobParams {
  method: "AI" | "PDF";
  subject: string;
  chapter: string;
  selectedTopics: string[];
  selectedSubtopics?: string[];
  difficulties: NeetDifficulty[];
  questionTypes: string[];
  primaryNature?: string;
  cognitiveLevel?: string;
  sourceMode?: "NCERT_ONLY" | "NCERT_PYQ" | "NCERT_VERIFIED" | "OPEN_ACADEMIC";
  imageMode?: "NCERT_FIGURE_ONLY" | "NCERT_GENERATED" | "GENERATED_DIAGRAM" | "USER_UPLOADED" | "NONE";
  figurePreference?: "AUTO" | "MANUAL";
  /** F-08: optional teacher style/emphasis instructions; never overrides topic/answer/syllabus rules. */
  customInstruction?: string;
  language: GenerationLanguage;
  totalQuestions: number;
  generationPlan: GenerationPlan;
  sourcePdfId?: string;
  /**
   * Phase 1 (multi-PDF): every source PDF to generate from, each with its role
   * so the engine can order context by the NCERT → Exemplar → PYQ → module
   * hierarchy. When omitted, the single `sourcePdfId` above is used (back-compat).
   */
  sources?: Array<{ sourcePdfId: string; role?: string }>;
  /**
   * Phase A (multimodal): user-uploaded source images fed to the AI vision
   * pipeline. Persisted on the batch so the deck and the generator can use them.
   */
  imageRefs?: Array<{ imageId: string; fileName?: string }>;
  /**
   * Phase 3: "SINGLE" (one set, default) or "TWO_SET" — split into a full-coverage
   * set + a most-expected (high-yield / NTA-trend) set. coverageCount + expectedCount
   * say how many in each (default: half each of totalQuestions).
   */
  generationMode?: "SINGLE" | "TWO_SET";
  coverageCount?: number;
  expectedCount?: number;
  userId: string;
}

/** Role → context priority (lower = earlier/more authoritative), per the source hierarchy. */
const SOURCE_ROLE_PRIORITY: Record<string, number> = {
  NCERT: 1,
  NCERT_EXEMPLAR: 2,
  NEET_PYQ: 3,
  JEE_PYQ: 4,
  MODULE: 5,
  REFERENCE: 6,
};
function sourceRolePriority(role?: string | null): number {
  return SOURCE_ROLE_PRIORITY[(role || "REFERENCE").toUpperCase()] ?? 6;
}

/** Normalizes the caller's source list, falling back to the single sourcePdfId. */
function resolveSourceList(params: Pick<StartJobParams, "sources" | "sourcePdfId">): Array<{ sourcePdfId: string; role?: string }> {
  if (params.sources && params.sources.length > 0) {
    return params.sources.filter((s) => s && s.sourcePdfId);
  }
  return params.sourcePdfId ? [{ sourcePdfId: params.sourcePdfId }] : [];
}

/** Appends the COVERAGE-set goal: spread questions across EVERY selected topic. */
function withCoverageGoal(custom: string | undefined, topics: string[]): string {
  const list = topics.length ? topics.join(", ") : "every topic in this chapter";
  const goal =
    `\n\nSET GOAL — COMPLETE CHAPTER COVERAGE: This is the coverage set. Spread the questions so that EVERY one of these topics is tested at least once before any topic is repeated: ${list}. ` +
    `Prioritise breadth across the whole chapter over depth on any single topic. Do not leave a selected topic untested.`;
  return (custom ? custom : "") + goal;
}

/** Appends the MOST-EXPECTED-set goal: high-yield, exam-frequent, NTA-trend questions. */
function withExpectedGoal(custom: string | undefined): string {
  const goal =
    `\n\nSET GOAL — MOST-EXPECTED / HIGH-YIELD: This is the most-expected set. Generate the questions MOST LIKELY to appear in NEET UG 2027, based on the recurring patterns, frequently-tested concepts and question styles found in the previous-year (NEET & JEE Main) material in the sources and the NTA 2024–2026 trend. ` +
    `Favour exam-frequent, high-yield concepts over rare ones. These should read like real exam questions, not textbook recall. Stay strictly within the NEET syllabus — never import JEE Advanced-level difficulty.`;
  return (custom ? custom : "") + goal;
}

/** Scales a question-type count map to a target set size (proportional, rounded, ≥0). */
function scaleTypeCounts(counts: Record<string, number>, total: number, target: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (target <= 0 || total <= 0) return out;
  const factor = target / total;
  for (const [k, v] of Object.entries(counts)) {
    const c = Math.round(v * factor);
    if (c > 0) out[k] = c;
  }
  // Never hand the provider an empty plan for a non-empty set.
  if (Object.keys(out).length === 0) out["SINGLE_CORRECT"] = target;
  return out;
}

/**
 * Starts an AI Question Generation job and returns at once; the work runs in
 * the background. waitUntil() keeps the Vercel function alive until it is
 * done — before, the worker was fire-and-forget, so the function froze as
 * soon as the response was sent and batches hung at "Synthesizing…" with
 * half their questions missing.
 */
export async function startGenerationJob(params: StartJobParams): Promise<{
  batchId: string;
  batchCode: string;
}> {
  const batchCode = generateBatchCode();

  // Phase 1: resolve every source PDF (with its role + fileName) for this batch.
  // The first source stays as the primary `sourcePdfId` for back-compat.
  const sourceList = resolveSourceList(params);
  let sourceRefs: Array<{ sourcePdfId: string; role: string; fileName: string }> = [];
  if (sourceList.length > 0) {
    const pdfs = await prisma.aiSourcePdf.findMany({
      where: { id: { in: sourceList.map((s) => s.sourcePdfId) } },
      select: { id: true, fileName: true },
    });
    const nameOf = new Map(pdfs.map((p) => [p.id, p.fileName]));
    sourceRefs = sourceList
      .filter((s) => nameOf.has(s.sourcePdfId))
      .map((s) => ({
        sourcePdfId: s.sourcePdfId,
        role: (s.role || "REFERENCE").toUpperCase(),
        fileName: nameOf.get(s.sourcePdfId) || "Unknown",
      }));
  }
  const primarySourceId = sourceList[0]?.sourcePdfId || params.sourcePdfId || null;

  const batch = await prisma.aiGenerationBatch.create({
    data: {
      batchCode,
      method: params.method,
      subject: params.subject,
      chapter: params.chapter,
      topics: params.selectedTopics,
      subtopics: params.selectedSubtopics || [],
      difficulties: params.difficulties,
      questionTypes: params.questionTypes,
      language: params.language,
      totalRequested: params.totalQuestions,
      status: "PROCESSING",
      progress: 5,
      currentStep: "Initializing generation job...",
      generationPlan: params.generationPlan as any,
      sourcePdfId: primarySourceId,
      sourceRefs: sourceRefs.length > 0 ? (sourceRefs as any) : undefined,
      imageRefs:
        params.imageRefs && params.imageRefs.length > 0 ? (params.imageRefs as any) : undefined,
      modelProvider: "Gemini",
      modelName: GEMINI_TEXT_MODELS[0],
      promptVersion: PROMPT_VERSION,
      costEstimate: {
        totalQuestions: params.totalQuestions,
        // one generation call per 5 questions + one audit call per question
        estimatedAiCalls: Math.ceil(params.totalQuestions / 5) + params.totalQuestions,
      },
      createdById: params.userId,
    },
  });

  const work = runGenerationJobWorker(batch.id, params, Date.now()).catch((err) => {
    console.error(`[JobRunner] Unhandled worker error for batch ${batch.id}:`, err);
  });
  waitUntil(work);

  return { batchId: batch.id, batchCode: batch.batchCode };
}

/** Picks the PDF chunks that belong to the selected topics (not just the first 30 chunks of the file). */
async function loadSourceContext(sourcePdfId: string, topics: string[]) {
  const pdf = await prisma.aiSourcePdf.findUnique({
    where: { id: sourcePdfId },
    include: {
      chunks: { orderBy: [{ pageNumber: "asc" }, { chunkIndex: "asc" }] },
      images: { orderBy: { pageNumber: "asc" } },
    },
  });
  if (!pdf) return { sourceText: "", sourceImages: [] as Array<{ id: string; page: number; description: string }>, insufficient: true };

  const words = topics.flatMap((t) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length > 3);
  const scoreOf = (c: { detectedTopic: string | null; heading: string | null; content: string }) => {
    if (!topics.length) return 1;
    if (c.detectedTopic && matchSelectedTopic(c.detectedTopic, topics)) return 100;
    const hay = `${c.heading ?? ""} ${c.content}`.toLowerCase();
    return words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
  };

  const ranked = pdf.chunks.map((c) => ({ c, score: scoreOf(c) }));
  const relevant = ranked.filter((r) => r.score > 0);
  // F-02: NEVER fall back to the whole file. If no chunk matches the selected
  // topic the PDF simply does not cover it — the caller treats that as an
  // insufficient-source outcome (NCERT grounding for the selected topic),
  // rather than silently generating questions on the PDF's own topic.
  const picked = relevant
    .sort((a, b) => b.score - a.score)
    .reduce<{ list: typeof ranked; chars: number }>(
      (acc, r) => (acc.chars + r.c.content.length > 15000 ? acc : { list: [...acc.list, r], chars: acc.chars + r.c.content.length }),
      { list: [], chars: 0 }
    )
    .list.sort((a, b) => a.c.pageNumber - b.c.pageNumber || a.c.chunkIndex - b.c.chunkIndex);

  const pages = new Set(picked.map((r) => r.c.pageNumber));
  const sourceText = picked.map((r) => `[Page ${r.c.pageNumber}] ${r.c.content}`).join("\n\n");
  const sourceImages = pdf.images
    .filter((img) => pages.has(img.pageNumber) || (img.topic && matchSelectedTopic(img.topic, topics)))
    .slice(0, 10)
    .map((img) => ({ id: img.id, page: img.pageNumber, description: img.associatedText || `Figure on page ${img.pageNumber}` }));
  return { sourceText, sourceImages, insufficient: relevant.length === 0 };
}

export interface MultiSourceContext {
  /** Combined, source-labelled text (each block headed `=== SOURCE: ROLE — file ===`, chunks tagged `[Page N]`). */
  sourceText: string;
  sourceImages: Array<{ id: string; page: number; description: string }>;
  /** Per-source blocks, used to attribute each generated question back to the PDF whose text supports it. */
  perSource: Array<{ sourcePdfId: string; role: string; fileName: string; text: string }>;
  /** True only when NONE of the sources had content for the selected topics. */
  insufficient: boolean;
}

/**
 * Phase 1 (multi-PDF): load relevant chunks from EVERY source PDF, ordered by
 * the source hierarchy (NCERT → Exemplar → PYQ → module). Each block is headed
 * with its source so the model — and later citation attribution — can tell the
 * sources apart. The total character budget is shared across sources so a large
 * batch of PDFs still fits the model context.
 */
async function loadMultiSourceContext(
  sources: Array<{ sourcePdfId: string; role?: string }>,
  topics: string[]
): Promise<MultiSourceContext> {
  const TOTAL_BUDGET = 15000;
  const perSourceBudget = Math.max(2500, Math.floor(TOTAL_BUDGET / Math.max(1, sources.length)));

  const ordered = [...sources].sort((a, b) => sourceRolePriority(a.role) - sourceRolePriority(b.role));
  const words = topics.flatMap((t) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length > 3);

  const perSource: MultiSourceContext["perSource"] = [];
  const allImages: MultiSourceContext["sourceImages"] = [];
  let anyContent = false;

  for (const src of ordered) {
    const pdf = await prisma.aiSourcePdf.findUnique({
      where: { id: src.sourcePdfId },
      include: {
        chunks: { orderBy: [{ pageNumber: "asc" }, { chunkIndex: "asc" }] },
        images: { orderBy: { pageNumber: "asc" } },
      },
    });
    if (!pdf) continue;

    const role = (src.role || "REFERENCE").toUpperCase();
    const scoreOf = (c: { detectedTopic: string | null; heading: string | null; content: string }) => {
      if (!topics.length) return 1;
      if (c.detectedTopic && matchSelectedTopic(c.detectedTopic, topics)) return 100;
      const hay = `${c.heading ?? ""} ${c.content}`.toLowerCase();
      return words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
    };

    const ranked = pdf.chunks.map((c) => ({ c, score: scoreOf(c) }));
    const relevant = ranked.filter((r) => r.score > 0);
    if (relevant.length === 0) {
      // This source has nothing for the selected topics — skip it (never dump the whole file).
      continue;
    }
    anyContent = true;

    const picked = relevant
      .sort((a, b) => b.score - a.score)
      .reduce<{ list: typeof ranked; chars: number }>(
        (acc, r) => (acc.chars + r.c.content.length > perSourceBudget ? acc : { list: [...acc.list, r], chars: acc.chars + r.c.content.length }),
        { list: [], chars: 0 }
      )
      .list.sort((a, b) => a.c.pageNumber - b.c.pageNumber || a.c.chunkIndex - b.c.chunkIndex);

    const pages = new Set(picked.map((r) => r.c.pageNumber));
    const header = `=== SOURCE: ${role} — ${pdf.fileName} ===`;
    const body = picked.map((r) => `[Page ${r.c.pageNumber}] ${r.c.content}`).join("\n\n");
    perSource.push({ sourcePdfId: pdf.id, role, fileName: pdf.fileName, text: `${header}\n${body}` });

    for (const img of pdf.images) {
      if (allImages.length >= 10) break;
      if (pages.has(img.pageNumber) || (img.topic && matchSelectedTopic(img.topic, topics))) {
        allImages.push({ id: img.id, page: img.pageNumber, description: img.associatedText || `Figure on page ${img.pageNumber}` });
      }
    }
  }

  return {
    sourceText: perSource.map((s) => s.text).join("\n\n"),
    sourceImages: allImages.slice(0, 10),
    perSource,
    insufficient: !anyContent,
  };
}

/** Finds the source PDF whose text actually supports a generated question's verified excerpt. */
function attributeSource(
  excerpt: string | null | undefined,
  perSource: MultiSourceContext["perSource"]
): string | null {
  if (!excerpt || !excerpt.trim() || perSource.length === 0) return null;
  const hit = perSource.find((s) => verifyExcerpt(excerpt, s.text));
  return hit?.sourcePdfId ?? null;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    })
  );
  return out;
}

const DRAFTABLE = DRAFTABLE_STATUSES;

/** Phase B (multimodal): the most uploaded images we will run vision on per
 * batch — bounds worker time and vision cost. */
const MAX_VISION_IMAGES = 12;

/**
 * Phase B (multimodal): read the batch's teacher-uploaded images with AI vision,
 * cache each description on its row, and return them as source-image descriptions
 * the generator can ground diagram/table/graph questions in. A vision failure or
 * an unreadable image is reported back in `note` and skipped — never silently
 * turned into a generic (non-visual) question.
 */
async function loadUploadedImageDescriptions(
  params: StartJobParams
): Promise<{ images: Array<{ id: string; page: number; description: string }>; note: string }> {
  const refs = (params.imageRefs ?? []).slice(0, MAX_VISION_IMAGES);
  if (refs.length === 0) return { images: [], note: "" };

  const ids = refs.map((r) => r.imageId);
  const rows = await prisma.aiSourceImage.findMany({ where: { id: { in: ids } } });
  const out: Array<{ id: string; page: number; description: string }> = [];
  let unusable = 0;
  let failed = 0;

  for (const row of rows) {
    let summary = row.visionSummary?.trim() || "";
    if (!summary) {
      try {
        const resp = await fetch(row.fileUrl);
        if (!resp.ok) throw new Error(`fetch ${resp.status}`);
        const base64 = Buffer.from(await resp.arrayBuffer()).toString("base64");
        summary = (
          await describeSourceImage(
            { id: row.resourceId, base64, mimeType: row.mimeType, fileName: row.fileName },
            { subject: params.subject, chapter: params.chapter }
          )
        ).trim();
        // Cache (best-effort) so a re-run / top-up never pays for vision twice.
        await prisma.aiSourceImage
          .update({ where: { id: row.id }, data: { visionSummary: summary } })
          .catch(() => {});
      } catch (err) {
        failed++;
        console.warn(
          `[Vision] could not read uploaded image ${row.resourceId}:`,
          err instanceof Error ? err.message : err
        );
        continue;
      }
    }
    if (/^UNUSABLE/i.test(summary)) {
      unusable++;
      continue;
    }
    out.push({ id: row.resourceId, page: 0, description: summary });
  }

  const parts: string[] = [];
  if (unusable > 0) parts.push(`${unusable} uploaded image(s) were unreadable or off-topic and skipped`);
  if (failed > 0) parts.push(`${failed} uploaded image(s) could not be read by the vision model`);
  return { images: out, note: parts.join("; ") };
}

/**
 * Background worker: generate → validate (real AI audit) → persist.
 * Each AI question is stored once in the batch and, unless it failed
 * validation, once in the Question Bank as a DRAFT with its Question ID —
 * linked through draftQuestionId so "Save to draft" reuses it instead of
 * making a second copy.
 */
async function runGenerationJobWorker(batchId: string, params: StartJobParams, startedAt: number): Promise<void> {
  try {
    let sourceText = "";
    let sourceImages: Array<{ id: string; page: number; description: string }> = [];
    // Phase B (multimodal): flips to USER_UPLOADED once vision reads real uploaded
    // images, so the generator is allowed to ask image-grounded questions from them.
    let effectiveImageMode = params.imageMode;
    // F-02: when a PDF has no content for the selected topic, we fall back to
    // NCERT grounding for that topic and tell the teacher — we never pretend
    // the question came from the PDF.
    let pdfSourceNote = "";
    // Phase 1 (multi-PDF): per-source blocks, used to attribute each question
    // back to the PDF whose text supports it. Empty for single-source batches.
    let perSource: MultiSourceContext["perSource"] = [];
    const workerSources = resolveSourceList(params);
    const primarySourceId = workerSources[0]?.sourcePdfId || params.sourcePdfId || null;

    if (params.method === "PDF" && workerSources.length > 0) {
      await prisma.aiGenerationBatch.update({
        where: { id: batchId },
        data: { progress: 15, currentStep: "Reading the PDF sections for the selected topics..." },
      });
      if (workerSources.length === 1) {
        const ctx = await loadSourceContext(workerSources[0]!.sourcePdfId, params.selectedTopics);
        sourceImages = ctx.sourceImages;
        if (ctx.insufficient || !ctx.sourceText.trim()) {
          // No matching chunks → do NOT use the whole file. Leave sourceText empty
          // so the prompt uses NCERT grounding for the SELECTED topic only.
          sourceText = "";
          pdfSourceNote =
            "The selected PDF had no content for the chosen topic — questions were generated from the NCERT syllabus for that topic instead (not from the PDF).";
          await prisma.aiGenerationBatch.update({
            where: { id: batchId },
            data: { progress: 20, currentStep: "PDF had no matching sections for the selected topic — using NCERT grounding instead..." },
          });
        } else {
          sourceText = ctx.sourceText;
        }
      } else {
        // Multi-PDF: merge relevant content from every uploaded source, ordered
        // by the NCERT → Exemplar → PYQ → module hierarchy.
        const ctx = await loadMultiSourceContext(workerSources, params.selectedTopics);
        sourceImages = ctx.sourceImages;
        perSource = ctx.perSource;
        if (ctx.insufficient || !ctx.sourceText.trim()) {
          sourceText = "";
          pdfSourceNote =
            "None of the uploaded PDFs had content for the chosen topic — questions were generated from the NCERT syllabus for that topic instead.";
          await prisma.aiGenerationBatch.update({
            where: { id: batchId },
            data: { progress: 20, currentStep: "Uploaded PDFs had no matching sections for the selected topic — using NCERT grounding instead..." },
          });
        } else {
          sourceText = ctx.sourceText;
        }
      }
    } else if (
      params.imageMode === "NCERT_FIGURE_ONLY" ||
      params.primaryNature === "Diagram-Based" ||
      params.questionTypes.includes("DIAGRAM_BASED") ||
      params.questionTypes.includes("IMAGE_BASED")
    ) {
      // Automatic NCERT Figure Discovery (Section 99, 100, 111)
      await prisma.aiGenerationBatch.update({
        where: { id: batchId },
        data: { progress: 15, currentStep: "Inspecting NCERT repository for authentic textbook diagrams..." },
      });

      const matchingImages = await prisma.aiSourcePdfImage.findMany({
        where: {
          OR: [
            { topic: { contains: params.chapter, mode: "insensitive" } },
            { associatedText: { contains: params.chapter, mode: "insensitive" } },
            { sourcePdf: { fileName: { contains: params.chapter, mode: "insensitive" } } },
            { sourcePdf: { fileName: { contains: params.subject, mode: "insensitive" } } },
          ],
        },
        take: 20,
      });

      if (matchingImages.length > 0) {
        sourceImages = matchingImages.map((img) => ({
          id: img.id,
          page: img.pageNumber,
          description: img.associatedText || img.topic || `NCERT Figure on page ${img.pageNumber}`,
        }));
      }
    }

    // Phase B (multimodal): fold teacher-uploaded images, read by AI vision, into
    // the source images the generator can ground questions in — regardless of PDF
    // or AI mode. Vision runs once per image and its description is cached.
    if (params.imageRefs && params.imageRefs.length > 0) {
      await prisma.aiGenerationBatch.update({
        where: { id: batchId },
        data: { progress: 24, currentStep: "Reading uploaded images with AI vision..." },
      });
      const { images: uploadedImages, note: visionNote } = await loadUploadedImageDescriptions(params);
      if (uploadedImages.length > 0) {
        sourceImages = [...sourceImages, ...uploadedImages];
        effectiveImageMode = "USER_UPLOADED";
      }
      if (visionNote) pdfSourceNote = pdfSourceNote ? `${pdfSourceNote} ${visionNote}.` : `${visionNote}.`;
    }

    // Retrieve NCERT / source chunks in AI mode too when NCERT grounding is enabled
    if (params.method === "AI" && !sourceText && params.sourceMode !== "OPEN_ACADEMIC") {
      try {
        const topicFilters = params.selectedTopics.slice(0, 6).map((t) => ({
          OR: [
            { detectedTopic: { contains: t, mode: "insensitive" as const } },
            { heading: { contains: t, mode: "insensitive" as const } },
            { content: { contains: t, mode: "insensitive" as const } },
          ],
        }));
        const ncertChunks = await prisma.aiSourcePdfChunk.findMany({
          where: {
            OR: [
              ...topicFilters,
              { sourcePdf: { fileName: { contains: params.chapter, mode: "insensitive" } } },
              { content: { contains: params.chapter, mode: "insensitive" } },
            ],
          },
          select: { pageNumber: true, content: true },
          orderBy: { pageNumber: "asc" },
          take: 16,
        });
        if (ncertChunks.length > 0) {
          let totalChars = 0;
          const parts: string[] = [];
          for (const ch of ncertChunks) {
            if (totalChars + ch.content.length > 12_000) break;
            parts.push(`[Page ${ch.pageNumber}] ${ch.content}`);
            totalChars += ch.content.length;
          }
          sourceText = parts.join("\n\n");
        }
      } catch {
        // Non-fatal: continue with syllabus/NCERT prompt grounding
      }
    }

    const questionTypeCounts: Record<string, number> = {};
    for (const item of params.generationPlan.items) {
      if (item.count > 0) questionTypeCounts[item.questionTypeId] = item.count;
    }
    // A question about a real photograph needs one to look at: without any
    // source image those are asked as diagram questions (drawn figure) instead.
    let note = pdfSourceNote;
    if (questionTypeCounts.IMAGE_BASED && sourceImages.length === 0) {
      questionTypeCounts.DIAGRAM_BASED = (questionTypeCounts.DIAGRAM_BASED ?? 0) + questionTypeCounts.IMAGE_BASED;
      const imgNote = `No source image for "Image Based" — ${questionTypeCounts.IMAGE_BASED} asked as "Diagram Based" (drawn figure).`;
      note = note ? `${note} ${imgNote}` : imgNote;
      delete questionTypeCounts.IMAGE_BASED;
    }

    await prisma.aiGenerationBatch.update({
      where: { id: batchId },
      data: { progress: 30, currentStep: "Generating questions with the AI engine..." },
    });

    // Shared generation params; each pass overrides questionTypeCounts / sourceText /
    // customInstruction / deadlineMs.
    const baseGenParams = {
      method: params.method,
      subject: params.subject,
      chapter: params.chapter,
      selectedTopics: params.selectedTopics,
      selectedSubtopics: params.selectedSubtopics,
      difficultyMix: params.generationPlan.difficultyMix,
      language: params.language,
      sourceMode: params.sourceMode,
      cognitiveLevel: params.cognitiveLevel,
      primaryNature: params.primaryNature,
      sourceImageDescriptions: sourceImages.length > 0 ? sourceImages : undefined,
      imageMode: effectiveImageMode,
      figurePreference: params.figurePreference,
    };

    const twoSet = params.generationMode === "TWO_SET";
    let rawQuestions: RawAiGeneratedQuestion[];

    if (twoSet) {
      // Phase 3: two passes — a full-coverage set, then a most-expected set.
      const coverageN = Math.max(0, params.coverageCount ?? Math.ceil(params.totalQuestions / 2));
      const expectedN = Math.max(0, params.expectedCount ?? params.totalQuestions - coverageN);
      const halfBudget = Math.floor(GENERATE_BUDGET_MS / 2);
      // Most-expected set leans on the PYQ sources when any were uploaded.
      const pyqText = perSource
        .filter((s) => s.role === "NEET_PYQ" || s.role === "JEE_PYQ")
        .map((s) => s.text)
        .join("\n\n");

      await prisma.aiGenerationBatch.update({
        where: { id: batchId },
        data: { progress: 32, currentStep: `Generating coverage set (${coverageN})...` },
      });
      const coverageSet =
        coverageN > 0
          ? await defaultAiProvider.generateQuestions({
              ...baseGenParams,
              questionTypeCounts: scaleTypeCounts(questionTypeCounts, params.totalQuestions, coverageN),
              sourceText: sourceText || undefined,
              customInstruction: withCoverageGoal(params.customInstruction, params.selectedTopics),
              deadlineMs: startedAt + halfBudget,
            })
          : [];
      for (const q of coverageSet) (q as any).setType = "COVERAGE";

      await prisma.aiGenerationBatch.update({
        where: { id: batchId },
        data: { progress: 42, currentStep: `Generating most-expected set (${expectedN})...` },
      });
      // Problem 4: a failed most-expected pass must NOT discard the coverage set
      // already generated — keep what we have instead of losing the whole batch.
      let expectedSet: RawAiGeneratedQuestion[] = [];
      if (expectedN > 0) {
        try {
          expectedSet = await defaultAiProvider.generateQuestions({
            ...baseGenParams,
            questionTypeCounts: scaleTypeCounts(questionTypeCounts, params.totalQuestions, expectedN),
            sourceText: pyqText || sourceText || undefined,
            customInstruction: withExpectedGoal(params.customInstruction),
            deadlineMs: startedAt + GENERATE_BUDGET_MS,
          });
        } catch (expErr) {
          console.warn(
            `[job-runner] most-expected pass failed, keeping the ${coverageSet.length} coverage questions: ${(expErr as Error)?.message || expErr}`
          );
        }
      }
      for (const q of expectedSet) (q as any).setType = "MOST_EXPECTED";

      rawQuestions = [...coverageSet, ...expectedSet];
    } else {
      rawQuestions = await defaultAiProvider.generateQuestions({
        ...baseGenParams,
        questionTypeCounts,
        sourceText: sourceText || undefined,
        customInstruction: params.customInstruction,
        deadlineMs: startedAt + GENERATE_BUDGET_MS,
      });
      for (const q of rawQuestions) (q as any).setType = "COVERAGE";
    }

    // Pictures first: the validator needs to know whether each visual question really has one.
    await prisma.aiGenerationBatch.update({ where: { id: batchId }, data: { progress: 50, currentStep: "Drawing figures for visual questions..." } });
    for (const q of rawQuestions) {
      if (q.figure || q.sourceImageId) await attachFigure(q, batchId);
    }

    // F-14: verify each claimed citation against the actual source text BEFORE
    // persisting. Drops hallucinated excerpts and page numbers not present in
    // the source; never invents a citation. For non-source (pure topic) mode
    // there is nothing to cite, so citation fields are cleared.
    for (const q of rawQuestions) {
      const cleaned = sanitizeCitation(
        { sourceExcerpt: q.sourceExcerpt, sourcePageNumbers: q.sourcePageNumbers },
        sourceText
      );
      q.sourceExcerpt = cleaned.sourceExcerpt || undefined;
      q.sourcePageNumbers = cleaned.sourcePageNumbers;
    }

    // Persist all generated questions immediately so they are never lost if a worker timeout occurs!
    const persistedQuestions = await Promise.all(
      rawQuestions.map((q, i) =>
        prisma.aiGeneratedQuestion.create({
          data: {
            batchId,
            questionIndex: q.questionIndex || i + 1,
            statementEn: q.statementEn,
            statementHi: q.statementHi || null,
            optionsEn: q.optionsEn as any,
            optionsHi: (q.optionsHi as any) || null,
            correctAnswer: q.correctAnswer,
            solutionEn: q.solutionEn,
            solutionHi: q.solutionHi || null,
            subject: q.subject,
            chapter: q.chapter,
            topic: q.topic,
            subTopic: q.subTopic || null,
            difficulty: q.difficulty,
            questionType: q.questionType,
            pyqStyle: (q as any).setType === "MOST_EXPECTED" ? "PYQ_INSPIRED" : q.pyqStyle,
            setType: (q as any).setType === "MOST_EXPECTED" ? "MOST_EXPECTED" : "COVERAGE",
            language: q.language,
            imageUrl: q.imageUrl || null,
            // Multi-PDF: attribute to the source whose text supports the verified
            // excerpt; otherwise the primary (or single) source. Never mis-cites.
            sourcePdfId:
              (perSource.length > 0 ? attributeSource(q.sourceExcerpt, perSource) : null) ?? primarySourceId,
            sourcePageNumbers: q.sourcePageNumbers || [],
            sourceExcerpt: q.sourceExcerpt || null,
            sourceImageId: q.sourceImageId || null,
            validationStatus: "PROCESSING",
          },
        })
      )
    );

    // Phase 2: chapter coverage audit — which selected topics the coverage set
    // actually tested, and which were left untested.
    const coveredTopics = Array.from(
      new Set(persistedQuestions.filter((pq) => pq.setType === "COVERAGE" && pq.topic).map((pq) => pq.topic))
    );
    const topicCoverage = params.selectedTopics.map((t) => ({
      topic: t,
      covered: coveredTopics.some((ct) => matchSelectedTopic(ct, [t])),
    }));
    const coverageReport = {
      topics: topicCoverage,
      uncovered: topicCoverage.filter((x) => !x.covered).map((x) => x.topic),
      coverageSet: persistedQuestions.filter((pq) => pq.setType === "COVERAGE").length,
      expectedSet: persistedQuestions.filter((pq) => pq.setType === "MOST_EXPECTED").length,
    };

    await prisma.aiGenerationBatch.update({
      where: { id: batchId },
      data: {
        progress: 55,
        generatedCount: rawQuestions.length,
        generationMode: twoSet ? "TWO_SET" : "SINGLE",
        coverageReport: coverageReport as any,
        currentStep: `Multi-AI Verification in progress (0 of ${rawQuestions.length}) — L1 Gemini, L2 OpenAI, L3 Groq, Math/Chem validation...`,
      },
    });

    let passedCount = 0;
    let needsReviewCount = 0;
    let failedCount = 0;
    let draftedCount = 0;
    let done = 0;

    // Validate in parallel (a few at a time) inside the time budget.
    await mapLimit(rawQuestions, VALIDATION_CONCURRENCY, async (q, i) => {
      const persistedQ = persistedQuestions[i]!;
      let report: QuestionValidationReport;
      let scores: QuestionQualityScores;
      let qcPayload: any = null;

      const snapshot: QuestionSnapshot = {
        statement: q.statementEn || q.statementHi || "",
        options: (q.optionsEn as Record<string, string>) || {},
        storedAnswer: Array.isArray(q.correctAnswer)
          ? q.correctAnswer
          : q.correctAnswer
          ? [String(q.correctAnswer)]
          : [], // Problem 2/4: never validate a generated question as if the answer were "A".
        solution: q.solutionEn || q.solutionHi || "",
        subject: q.subject,
        chapter: q.chapter,
        topic: q.topic,
        subTopic: q.subTopic || undefined,
        difficulty: q.difficulty,
      };

      if (Date.now() - startedAt > WORK_BUDGET_MS) {
        report = {
          isValid: false,
          validationStatus: "NEEDS_REVIEW",
          solverConfidence: 0,
          solverReasoning: "Not checked — the batch reached its time limit.",
          isAmbiguous: false,
          isScientificallySound: true,
          solutionConsistentWithAnswer: true,
          duplicateScore: 0,
          duplicateRisk: "NONE",
          bilingualEquivalent: true,
          issues: ["Not checked by the AI solver (time limit) — please verify the answer."],
          aiValidated: false,
        };
        scores = { contentAccuracy: 0, answerConfidence: 0, ncertAlignment: 0, neetRelevance: 0, languageQuality: 0, overallScore: 0 };
      } else {
        // Run full adversarial multi-model QC audit (Gemini L1, OpenAI L2, Claude/Groq L3, Math, Chem, Consensus)
        try {
          qcPayload = await runMultiModelAudit(snapshot, sourceText || undefined, { persist: false });
        } catch (auditErr) {
          console.error(`[JobRunner] Multi-model audit exception for Q#${i + 1}:`, auditErr);
        }

        // Run structural, topic-relevance, and duplicate detection (skip legacy AI check since multi-model audit already ran)
        ({ report, scores } = await runQuestionValidationPipeline({
          question: q,
          aiProvider: defaultAiProvider,
          batchQuestionsSoFar: rawQuestions.slice(0, i),
          allowedTopics: params.selectedTopics,
          skipLegacyAiCheck: true,
        }));

        if (qcPayload) {
          if (qcPayload.finalDecision?.disagreements?.length > 0) {
            report.issues.push(...qcPayload.finalDecision.disagreements);
          }
          if (qcPayload.finalDecision?.reasons?.length > 0) {
            report.issues.push(...qcPayload.finalDecision.reasons);
          }

          // Safe Approval Gate (F-01): draft eligibility is derived from the
          // deterministic structural result AND the multi-model QC consensus —
          // never from `report.isValid`, which the skip-legacy pipeline path
          // pre-demotes to false (that made EVERY question undraftable, even
          // when all three QC models approved it).
          const { validationStatus: resolvedStatus, draftable: eligible } = resolveDraftEligibility({
            structurallyValid: report.structurallyValid === true,
            pipelineStatus: report.validationStatus,
            qc: {
              finalStatus: qcPayload.finalDecision.finalStatus,
              eligibleForApproval: Boolean(qcPayload.finalDecision.eligibleForApproval),
            },
          });
          report.validationStatus = resolvedStatus;
          report.isValid = eligible;
          (report as any).qcPayload = qcPayload;

          const avgConfidence = Math.round(
            ((qcPayload.geminiReview?.confidenceScore || 0) +
              (qcPayload.openaiReview?.confidenceScore || 0) +
              (qcPayload.claudeReview?.confidenceScore || 0)) /
              3 *
              100
          );
          if (eligible) {
            scores.overallScore = Math.max(scores.overallScore, avgConfidence || 95);
            scores.contentAccuracy = Math.max(scores.contentAccuracy, avgConfidence || 95);
          } else {
            scores.overallScore = Math.min(scores.overallScore || 50, 40);
          }
        }

        // F-05: independent difficulty estimate. We do NOT trust the model's
        // self-declared difficulty, nor do we silently relabel it. We attach a
        // transparent estimate and flag a large (≥2 band) mismatch for review.
        try {
          const estimate = estimateDifficulty({
            statement: snapshot.statement,
            options: snapshot.options,
            solution: snapshot.solution,
            subject: snapshot.subject,
            questionType: q.questionType,
          });
          const reconciliation = reconcileDifficulty(q.difficulty, estimate);
          (report as any).difficultyAssessment = {
            requested: reconciliation.requested,
            estimated: reconciliation.estimated,
            score: estimate.score,
            bandsApart: reconciliation.bandsApart,
            agree: reconciliation.agree,
            signals: estimate.signals,
          };
          if (reconciliation.flag) {
            report.issues.push(reconciliation.flag);
          }
        } catch (diffErr) {
          console.error(`[JobRunner] Difficulty estimate failed for Q#${i + 1}:`, diffErr);
        }
      }

      // Module 5 — answer ↔ solution consistency gate at persist time. If the
      // written solution (EN or HI) confidently concludes a different option
      // than the stored correct answer, never auto-draft/auto-publish it:
      // demote to NEEDS_REVIEW so a human reconciles the answer and solution.
      // Confidence-gated — a prose solution that names no option never trips it.
      for (const [lang, sol, opts] of [
        ["English", q.solutionEn, q.optionsEn] as const,
        ["Hindi", q.solutionHi, q.optionsHi] as const,
      ]) {
        if (!sol || !String(sol).trim()) continue;
        const consistency = assertAnswerConsistency({
          type: q.questionType,
          correctOptionIds: q.correctAnswer,
          solution: sol,
          options: opts,
        });
        if (!consistency.ok) {
          report.isValid = false;
          report.validationStatus = "NEEDS_REVIEW";
          report.solutionConsistentWithAnswer = false;
          report.issues.push(
            `Answer/solution mismatch (${lang}): ${consistency.reason} — sent for manual review instead of auto-draft.`
          );
          break;
        }
      }

      // Question Bank draft — ONLY for questions that strictly passed both deterministic checks and multi-model consensus
      let draftQuestionId: string | null = null;
      if (report.isValid && DRAFTABLE.has(report.validationStatus)) {
        try {
          const methodTag = params.method === "PDF" ? "PDF" : "AI";
          const translations: any[] = [];
          if (q.statementEn?.trim()) {
            translations.push({
              language: "ENGLISH",
              statement: q.statementEn.trim(),
              options: q.optionsEn as any,
              correctOptionIds: q.correctAnswer,
              solution: q.solutionEn || null,
            });
          }
          if (q.statementHi?.trim()) {
            translations.push({
              language: "HINDI",
              statement: q.statementHi.trim(),
              options: (q.optionsHi as any) || {},
              correctOptionIds: q.correctAnswer,
              solution: q.solutionHi || null,
            });
          }
          if (translations.length === 0) {
            throw new Error("AI-generated question has no non-empty statement in English or Hindi.");
          }
          const created = await createQuestion(
            {
              subject: q.subject,
              chapter: q.chapter,
              topic: q.topic,
              subTopic: q.subTopic || null,
              type: bankTypeOf(q.questionType),
              difficulty: toDifficulty(q.difficulty),
              category: `AI_GENERATED:${methodTag}`,
              status: "DRAFT",
              isPublished: false,
              imageUrl: q.imageUrl || null,
              solution: q.solutionEn || q.solutionHi || null,
              tags: `AI_AUTO_DRAFT, METHOD_${methodTag}, BATCH_${batchId}, ${q.difficulty}, VALIDATION_${report.validationStatus}`,
              createdById: params.userId,
            },
            translations,
            { auditUserId: params.userId, sourceLabel: `AI_GENERATED:${methodTag}` }
          );
          draftQuestionId = created.question.id;
          draftedCount++;
        } catch (err) {
          console.error(`[JobRunner] Could not create the Question Bank draft (batch ${batchId}):`, err);
          report.issues.push(
            `Question Bank draft could not be created: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }

      // Progressively update the persisted question record in PostgreSQL
      await prisma.aiGeneratedQuestion.update({
        where: { id: persistedQ.id },
        data: {
          validationStatus: report.validationStatus,
          validationReport: report as any,
          qualityScore: scores as any,
          draftQuestionId,
          isSavedToDraft: Boolean(draftQuestionId),
          savedAt: draftQuestionId ? new Date() : null,
        },
      });

      // Persist the QuestionReviewAudit record in PostgreSQL
      if (qcPayload) {
        try {
          await prisma.questionReviewAudit.create({
            data: {
              generatedQId: persistedQ.id,
              questionId: draftQuestionId || null,
              snapshot: snapshot as any,
              geminiReview: qcPayload.geminiReview as any,
              openaiReview: qcPayload.openaiReview as any,
              claudeReview: qcPayload.claudeReview as any,
              mathValidation: qcPayload.mathValidation as any,
              chemValidation: qcPayload.chemValidation as any,
              ncertValidation: qcPayload.finalDecision?.ncertValidation as any,
              finalDecision: qcPayload.finalDecision as any,
              finalStatus: qcPayload.finalDecision?.finalStatus || report.validationStatus,
              disagreements: (qcPayload.finalDecision?.disagreements as any) || [],
              reasons: (qcPayload.finalDecision?.reasons as any) || [],
              tokenUsage: {
                gemini: qcPayload.geminiReview?.tokenUsage,
                openai: qcPayload.openaiReview?.tokenUsage,
                claude: qcPayload.claudeReview?.tokenUsage,
              } as any,
            },
          });
        } catch (auditErr) {
          console.warn(`[JobRunner] Failed to persist QuestionReviewAudit for ${persistedQ.id}:`, auditErr);
        }
      }

      const status = report.validationStatus;
      if (status === "PASSED" || status === "APPROVED_BY_ALL" || status === "APPROVED_AFTER_VERIFICATION") {
        passedCount++;
      } else if (
        status === "NEEDS_REVIEW" ||
        status === "MANUAL_REVIEW_REQUIRED" ||
        status === "API_FAILURE" ||
        status === "SOURCE_UNVERIFIED"
      ) {
        needsReviewCount++;
      } else {
        failedCount++;
      }

      done++;
      await prisma.aiGenerationBatch
        .update({
          where: { id: batchId },
          data: {
            progress: Math.round(55 + (done / Math.max(1, rawQuestions.length)) * 40),
            generatedCount: rawQuestions.length,
            passedCount,
            needsReviewCount,
            failedCount,
            savedDraftCount: draftedCount,
            currentStep: `Multi-AI Verification in progress (${done} of ${rawQuestions.length}) — L1 Gemini, L2 OpenAI, L3 Groq...`,
          },
        })
        .catch(() => {});
    });

    const generated = rawQuestions.length;
    const shortBy = Math.max(0, params.totalQuestions - generated);
    await prisma.aiGenerationBatch.update({
      where: { id: batchId },
      data: {
        status: generated > 0 ? "COMPLETED" : "FAILED",
        progress: 100,
        currentStep:
          generated === 0
            ? "No questions generated."
            : shortBy > 0
              ? `Completed — ${generated} of ${params.totalQuestions} generated; run again for the rest.${note ? ` ${note}` : ""}`
              : `Generation & Validation Complete${note ? ` — ${note}` : ""}`,
        generatedCount: generated,
        passedCount,
        needsReviewCount,
        failedCount,
        savedDraftCount: draftedCount,
      },
    });

    await prisma.auditLog
      .create({
        data: {
          userId: params.userId,
          action: "AI_QUESTION_GENERATION_COMPLETED",
          entityType: "AiGenerationBatch",
          entityId: batchId,
          metadata: {
            method: params.method,
            subject: params.subject,
            chapter: params.chapter,
            totalRequested: params.totalQuestions,
            generated,
            passed: passedCount,
            needsReview: needsReviewCount,
            failed: failedCount,
            drafted: draftedCount,
          },
        },
      })
      .catch(() => {});
  } catch (err: any) {
    console.error(`[JobRunner] Generation batch ${batchId} error:`, err);
    try {
      const existingCount = await prisma.aiGeneratedQuestion.count({ where: { batchId } });
      await prisma.aiGenerationBatch.update({
        where: { id: batchId },
        data: {
          status: existingCount > 0 ? "COMPLETED" : "FAILED",
          progress: 100,
          currentStep: existingCount > 0 ? "Generation completed (partial)" : "Generation failed due to an error.",
          generatedCount: existingCount,
          errorDetails: err?.message || String(err),
        },
      });
    } catch (dbErr) {
      console.error(`[JobRunner] Could not update batch status for ${batchId}:`, dbErr);
    }
  }
}

/**
 * A batch still PROCESSING long after its last update was cut off (deploy,
 * crash, timeout). Mark it finished with what was saved so the screen stops
 * spinning forever. Returns true if it changed the batch.
 */
export async function recoverStaleBatch(batch: { id: string; status: string; updatedAt: Date }): Promise<boolean> {
  if (batch.status !== "PROCESSING" || Date.now() - batch.updatedAt.getTime() < STALE_BATCH_MS) return false;
  const saved = await prisma.aiGeneratedQuestion.count({ where: { batchId: batch.id } });
  await prisma.aiGenerationBatch.update({
    where: { id: batch.id },
    data: {
      status: saved > 0 ? "COMPLETED" : "FAILED",
      progress: 100,
      generatedCount: saved,
      currentStep: saved > 0 ? `Stopped early — ${saved} question(s) were saved.` : "Generation stopped before any question was saved. Please try again.",
      errorDetails: "Background job was cut off before it finished.",
    },
  });
  return true;
}
