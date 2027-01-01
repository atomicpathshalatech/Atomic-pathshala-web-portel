import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { prisma } from "@/lib/db";
import { startGenerationJob, recoverStaleBatch } from "@/lib/ai-question-engine/job-runner";
import { GenerationLanguage, NeetDifficulty } from "@/lib/ai-question-engine/types";

// F-11: generous server-side limits on this expensive LLM endpoint. Sized for
// real classroom use (a teacher queuing a few batches) while stopping runaway
// loops / abuse. Enforced via the shared Postgres (reliable across serverless
// lambdas, unlike in-memory counters) using the AiGenerationBatch records the
// job already writes — no new infrastructure.
const MAX_CONCURRENT_BATCHES = 3;
const MAX_BATCHES_PER_MINUTE = 6;

// The batch runs in the background of this request (waitUntil) — give it the
// full 300 s; the worker keeps inside that budget.
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.QUESTION_CREATE);

    // Problem 4: recover THIS user's cut-off (stale) PROCESSING batches before
    // counting running ones — otherwise a batch whose background job died blocks
    // the teacher with a 429 forever, until someone opens that batch's job page.
    const processing = await prisma.aiGenerationBatch.findMany({
      where: { createdById: session.user.id, status: "PROCESSING" },
      select: { id: true, status: true, updatedAt: true },
    });
    await Promise.all(processing.map((b) => recoverStaleBatch(b).catch(() => false)));

    // F-11: rate limit before doing any expensive work.
    const since = new Date(Date.now() - 60_000);
    const [recentCount, inProgressCount] = await Promise.all([
      prisma.aiGenerationBatch.count({
        where: { createdById: session.user.id, createdAt: { gte: since } },
      }),
      prisma.aiGenerationBatch.count({
        where: { createdById: session.user.id, status: "PROCESSING" },
      }),
    ]);
    if (inProgressCount >= MAX_CONCURRENT_BATCHES) {
      return apiError(
        `You already have ${MAX_CONCURRENT_BATCHES} generation batches running. Please wait for one to finish before starting another.`,
        429
      );
    }
    if (recentCount >= MAX_BATCHES_PER_MINUTE) {
      return apiError(
        "Too many generation requests in the last minute. Please wait a moment and try again.",
        429
      );
    }

    const body = await request.json();
    const {
      method = "AI",
      subject,
      chapter,
      selectedTopics = [],
      selectedSubtopics = [],
      difficulties = ["HARD", "ULTRA"],
      questionTypes = ["SINGLE_CORRECT"],
      primaryNature,
      cognitiveLevel,
      sourceMode,
      imageMode,
      figurePreference,
      customInstruction,
      language = "BOTH",
      totalQuestions = 10,
      generationPlan,
      sourcePdfId,
      sources,
      imageRefs,
      generationMode,
      coverageCount,
      expectedCount,
    } = body;

    if (!subject?.trim()) return apiError("Subject is required.", 400);
    if (!chapter?.trim()) return apiError("Chapter is required.", 400);
    if (!Array.isArray(selectedTopics) || selectedTopics.length === 0) {
      return apiError("At least one topic must be selected.", 400);
    }
    // Phase 1 (multi-PDF): accept either a single sourcePdfId (back-compat) or a
    // `sources` array of { sourcePdfId | id, role }. Normalize to one shape.
    const normalizedSources: Array<{ sourcePdfId: string; role?: string }> = Array.isArray(sources)
      ? sources
          .map((s: any) => ({
            sourcePdfId: String(s?.sourcePdfId || s?.id || "").trim(),
            role: typeof s?.role === "string" ? s.role : undefined,
          }))
          .filter((s: { sourcePdfId: string }) => s.sourcePdfId)
      : [];
    if (method === "PDF" && normalizedSources.length === 0 && !sourcePdfId) {
      return apiError("At least one source PDF is required for BY PDF generation mode.", 400);
    }

    // Phase A (multimodal): optional user-uploaded source images. Normalize to
    // { imageId, fileName }; ignore anything malformed. Capped to keep the
    // vision payload bounded.
    const normalizedImageRefs: Array<{ imageId: string; fileName?: string }> = Array.isArray(imageRefs)
      ? imageRefs
          .map((r: any) => ({
            imageId: String(r?.imageId || r?.id || "").trim(),
            fileName: typeof r?.fileName === "string" ? r.fileName : undefined,
          }))
          .filter((r: { imageId: string }) => r.imageId)
          .slice(0, 20)
      : [];

    // F-08: optional teacher custom instructions. Bounded server-side; the
    // prompt builder applies them only where they do not override topic,
    // syllabus, question-type, difficulty, or answer-key rules.
    let customInstructionClean: string | undefined;
    if (customInstruction !== undefined && customInstruction !== null) {
      if (typeof customInstruction !== "string") {
        return apiError("customInstruction must be a string.", 400);
      }
      const trimmed = customInstruction.trim();
      if (trimmed.length > 1000) {
        return apiError("customInstruction must be 1000 characters or fewer.", 400);
      }
      customInstructionClean = trimmed || undefined;
    }

    // F-07: reject a contradictory figure configuration up front.
    if (imageMode === "NONE" && (questionTypes.includes("DIAGRAM_BASED") || questionTypes.includes("IMAGE_BASED"))) {
      return apiError("Image mode NONE cannot be combined with diagram/image-based question types.", 400);
    }

    const qty = Math.max(1, Math.min(100, Number(totalQuestions) || 10));

    // Construct default generation plan if not provided
    const plan = generationPlan || {
      totalQuestions: qty,
      items: questionTypes.map((t: string) => ({
        questionTypeId: t,
        typeName: t,
        count: Math.max(1, Math.floor(qty / questionTypes.length)),
      })),
      difficultyMix: difficulties.reduce((acc: any, d: string) => {
        acc[d] = Math.max(1, Math.floor(qty / difficulties.length));
        return acc;
      }, {}),
      language,
    };

    const jobResult = await startGenerationJob({
      method: method as "AI" | "PDF",
      subject: subject.trim(),
      chapter: chapter.trim(),
      selectedTopics,
      selectedSubtopics,
      difficulties: difficulties as NeetDifficulty[],
      questionTypes,
      primaryNature,
      cognitiveLevel,
      sourceMode,
      imageMode,
      figurePreference,
      customInstruction: customInstructionClean,
      language: language as GenerationLanguage,
      totalQuestions: qty,
      generationPlan: plan,
      sourcePdfId,
      sources: normalizedSources.length > 0 ? normalizedSources : undefined,
      imageRefs: normalizedImageRefs.length > 0 ? normalizedImageRefs : undefined,
      generationMode: generationMode === "TWO_SET" ? "TWO_SET" : "SINGLE",
      coverageCount:
        generationMode === "TWO_SET" && Number.isFinite(coverageCount) ? Math.max(0, Math.floor(coverageCount)) : undefined,
      expectedCount:
        generationMode === "TWO_SET" && Number.isFinite(expectedCount) ? Math.max(0, Math.floor(expectedCount)) : undefined,
      userId: session.user.id,
    });

    return apiSuccess(jobResult, 202);
  } catch (error) {
    return handleApiError(error);
  }
}
