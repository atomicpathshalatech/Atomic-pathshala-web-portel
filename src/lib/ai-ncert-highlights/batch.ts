import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { pusherServer } from "@/lib/realtime/pusher-server";
import { ncertHighlightChannel, NCERT_HIGHLIGHT_EVENTS } from "@/lib/realtime/events";
import { StudioProviderError } from "@/lib/ai-studio";
import { authorHighlightsForPage } from "./author";
import { NCERT_HIGHLIGHTS_FEATURE, type PageHighlightResult } from "./types";

/**
 * Batch highlight authoring — the repo's AiGenerationJob + Pusher pattern,
 * mirrored for NCERT highlights. A teacher runs "generate highlights" across a
 * whole document (or a single chapter's document); the job walks its pages,
 * making ONE budget-gated studio-router call per page, and emits per-page
 * progress on a private, teacher-only Pusher channel.
 *
 * Jobs run inline inside the request that creates them (same as the rest of
 * this codebase's moderate AI jobs): the AiGenerationJob row is the durable
 * record and Pusher is purely a "something changed, go re-check" signal.
 */

async function emit(
  documentId: string,
  event: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (!process.env.PUSHER_APP_ID) return;
  try {
    await pusherServer.trigger(ncertHighlightChannel(documentId), event, payload);
  } catch (err) {
    console.warn("[ai-ncert-highlights/batch] Pusher trigger failed:", err);
  }
}

export interface RunBatchParams {
  documentId: string;
  userId: string;
  roleName?: string;
  /** Limit the run to one chapter's pages by page-number range (optional). */
  fromPage?: number;
  toPage?: number;
}

export interface BatchJobSummary {
  jobId: string;
  documentId: string;
  totalPages: number;
  processedPages: number;
  skippedPages: number;
  highlightsCreated: number;
  failedPages: number;
  status: "COMPLETED" | "FAILED";
  errorMessage?: string;
}

/**
 * Create the job row and process every target page inline. Budget / provider
 * failures (StudioProviderError) abort the whole run and mark the job FAILED,
 * so a teacher is never left thinking highlights generated when the budget was
 * exhausted. Per-page non-budget errors are tolerated and counted.
 */
export async function runHighlightBatch(params: RunBatchParams): Promise<BatchJobSummary> {
  const { documentId, userId, roleName, fromPage, toPage } = params;

  const pages = await prisma.ncertPage.findMany({
    where: {
      documentId,
      ...(fromPage !== undefined ? { pageNumber: { gte: fromPage } } : {}),
      ...(toPage !== undefined ? { pageNumber: { lte: toPage } } : {}),
    },
    select: { id: true, pageNumber: true },
    orderBy: { pageNumber: "asc" },
  });

  const job = await prisma.aiGenerationJob.create({
    data: {
      userId,
      projectId: null,
      modality: "TEXT",
      taskType: NCERT_HIGHLIGHTS_FEATURE,
      status: "PROCESSING",
      progress: 0,
      startedAt: new Date(),
      inputPayload: {
        documentId,
        fromPage: fromPage ?? null,
        toPage: toPage ?? null,
        totalPages: pages.length,
      } as Prisma.InputJsonValue,
    },
  });

  await emit(documentId, NCERT_HIGHLIGHT_EVENTS.JOB_QUEUED, {
    jobId: job.id,
    documentId,
    totalPages: pages.length,
  });

  const summary: BatchJobSummary = {
    jobId: job.id,
    documentId,
    totalPages: pages.length,
    processedPages: 0,
    skippedPages: 0,
    highlightsCreated: 0,
    failedPages: 0,
    status: "COMPLETED",
  };

  const perPage: PageHighlightResult[] = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]!;
    try {
      const res = await authorHighlightsForPage({
        pageId: page.id,
        userId,
        roleName,
        jobId: job.id,
      });
      perPage.push(res);
      if (res.skipped) summary.skippedPages += 1;
      else summary.processedPages += 1;
      summary.highlightsCreated += res.created;
    } catch (err) {
      // A budget / provider-config failure is fatal for the whole run — stop
      // now rather than silently churning through the rest of the document.
      if (err instanceof StudioProviderError) {
        const errorMessage = err.message;
        await prisma.aiGenerationJob.update({
          where: { id: job.id },
          data: {
            status: "FAILED",
            errorMessage,
            completedAt: new Date(),
            outputPayload: { ...summary, status: "FAILED", errorMessage } as unknown as Prisma.InputJsonValue,
          },
        });
        await emit(documentId, NCERT_HIGHLIGHT_EVENTS.JOB_DONE, {
          jobId: job.id,
          documentId,
          status: "FAILED",
          // Teacher-facing message only — the thrown message already carries
          // the scope that hit its cap, never raw provider keys.
          errorMessage,
        });
        return { ...summary, status: "FAILED", errorMessage };
      }
      // Non-fatal per-page error: count it and keep going.
      summary.failedPages += 1;
      console.error(`[ai-ncert-highlights/batch] page ${page.pageNumber} failed:`, err);
    }

    const progress = Math.round(((i + 1) / Math.max(1, pages.length)) * 100);
    await prisma.aiGenerationJob.update({
      where: { id: job.id },
      data: { progress },
    });
    await emit(documentId, NCERT_HIGHLIGHT_EVENTS.JOB_PROGRESS, {
      jobId: job.id,
      documentId,
      pageNumber: page.pageNumber,
      processed: i + 1,
      total: pages.length,
      progress,
      created: summary.highlightsCreated,
    });
  }

  await prisma.aiGenerationJob.update({
    where: { id: job.id },
    data: {
      status: "COMPLETED",
      progress: 100,
      completedAt: new Date(),
      outputPayload: summary as unknown as Prisma.InputJsonValue,
    },
  });
  await emit(documentId, NCERT_HIGHLIGHT_EVENTS.JOB_DONE, {
    jobId: job.id,
    documentId,
    status: "COMPLETED",
    highlightsCreated: summary.highlightsCreated,
    processedPages: summary.processedPages,
    skippedPages: summary.skippedPages,
    failedPages: summary.failedPages,
  });

  return summary;
}
