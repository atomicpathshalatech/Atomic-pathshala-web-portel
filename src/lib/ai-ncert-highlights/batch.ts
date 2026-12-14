import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { pusherServer } from "@/lib/realtime/pusher-server";
import { ncertHighlightChannel, NCERT_HIGHLIGHT_EVENTS } from "@/lib/realtime/events";
import { authorHighlightsForPage } from "./author";
import { NCERT_HIGHLIGHTS_FEATURE, type PageHighlightResult } from "./types";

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
  fromPage?: number;
  toPage?: number;
  autoPublish?: boolean;
  forceReprocess?: boolean;
  useAi?: boolean;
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

export async function runHighlightBatch(params: RunBatchParams): Promise<BatchJobSummary> {
  const { documentId, userId, roleName, fromPage, toPage, autoPublish, forceReprocess, useAi } = params;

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
        autoPublish: autoPublish !== false,
        forceReprocess: Boolean(forceReprocess),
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

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i]!;
    let res: PageHighlightResult | null = null;
    try {
      res = await authorHighlightsForPage({
        pageId: page.id,
        userId,
        roleName,
        jobId: job.id,
        autoPublish,
        forceReprocess,
        useAi,
      });
      summary.highlightsCreated += res.created;
      if (res.skipped) summary.skippedPages += 1;
      else summary.processedPages += 1;
    } catch (err) {
      summary.failedPages += 1;
      console.error(`[ai-ncert-highlights/batch] page ${page.pageNumber} failed:`, err);
      await prisma.ncertPage
        .update({
          where: { id: page.id },
          data: {
            highlightStatus: "FAILED",
            highlightStatsJson: {
              error: err instanceof Error ? err.message : String(err),
              lastProcessedAt: new Date().toISOString(),
            } as Prisma.InputJsonValue,
          },
        })
        .catch(() => {});
    }

    const progress = pages.length > 0 ? Math.round(((i + 1) / pages.length) * 100) : 100;
    await prisma.aiGenerationJob
      .update({ where: { id: job.id }, data: { progress } })
      .catch(() => {});

    await emit(documentId, NCERT_HIGHLIGHT_EVENTS.JOB_PROGRESS, {
      jobId: job.id,
      pageNumber: page.pageNumber,
      progress,
      created: summary.highlightsCreated,
    });
  }

  await prisma.aiGenerationJob.update({
    where: { id: job.id },
    data: {
      status: summary.failedPages > 0 && summary.processedPages === 0 ? "FAILED" : "COMPLETED",
      progress: 100,
      completedAt: new Date(),
      outputPayload: summary as unknown as Prisma.InputJsonValue,
    },
  });

  await emit(documentId, NCERT_HIGHLIGHT_EVENTS.JOB_DONE, {
    jobId: job.id,
    documentId,
    highlightsCreated: summary.highlightsCreated,
    processedPages: summary.processedPages,
    skippedPages: summary.skippedPages,
    failedPages: summary.failedPages,
  });

  return summary;
}

export async function runHighlightBackfill(opts: {
  userId: string;
  roleName?: string;
  limitDocs?: number;
  onlyFailedOrPending?: boolean;
  forceReprocess?: boolean;
  useAi?: boolean;
}) {
  const docs = await prisma.ncertDocument.findMany({
    where: {
      status: "READY",
      ...(opts.onlyFailedOrPending !== false && !opts.forceReprocess
        ? { pages: { some: { highlightStatus: { in: ["PENDING", "FAILED"] } } } }
        : {}),
    },
    select: { id: true },
    take: opts.limitDocs ?? 10,
    orderBy: { updatedAt: "desc" },
  });

  const results: BatchJobSummary[] = [];
  for (const doc of docs) {
    const res = await runHighlightBatch({
      documentId: doc.id,
      userId: opts.userId,
      roleName: opts.roleName,
      autoPublish: true,
      forceReprocess: opts.forceReprocess,
      useAi: opts.useAi ?? false,
    });
    results.push(res);
  }

  return {
    documentsProcessed: results.length,
    totalHighlightsCreated: results.reduce((s, r) => s + r.highlightsCreated, 0),
    totalPagesProcessed: results.reduce((s, r) => s + r.processedPages, 0),
    totalFailedPages: results.reduce((s, r) => s + r.failedPages, 0),
    jobs: results,
  };
}
