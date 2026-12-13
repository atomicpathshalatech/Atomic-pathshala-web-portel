import "server-only";
import { prisma } from "@/lib/prisma";
import { pusherServer } from "@/lib/realtime/pusher-server";
import { StudioProviderError } from "@/lib/ai-studio";
import { authorHighlightsForPage } from "./author";
import {
  ncertHighlightJobChannel,
  NCERT_HIGHLIGHT_EVENTS,
  type NcertHighlightProgress,
} from "./channel";

export interface StartHighlightJobParams {
  documentId: string;
  userId: string;
  roleName?: string;
  /** Optional page-number range (inclusive). Omit to process the whole doc. */
  fromPage?: number;
  toPage?: number;
}

async function broadcast(progress: NcertHighlightProgress): Promise<void> {
  try {
    await pusherServer.trigger(
      ncertHighlightJobChannel(progress.documentId),
      NCERT_HIGHLIGHT_EVENTS.PROGRESS,
      progress
    );
  } catch (err) {
    // Realtime is best-effort; the job row is the source of truth.
    console.error("[ai-ncert-highlights] pusher broadcast failed:", err);
  }
}

/**
 * Create a NcertHighlightJob row (status QUEUED). The caller then kicks off
 * {@link runHighlightJob} without awaiting it so the HTTP request returns fast;
 * progress is tracked on the job row and mirrored over Pusher.
 */
export async function createHighlightJob(
  params: StartHighlightJobParams
): Promise<{ id: string; totalPages: number }> {
  const { documentId, userId } = params;

  const pageWhere = {
    documentId,
    ...(params.fromPage || params.toPage
      ? {
          pageNumber: {
            ...(params.fromPage ? { gte: params.fromPage } : {}),
            ...(params.toPage ? { lte: params.toPage } : {}),
          },
        }
      : {}),
  };
  const totalPages = await prisma.ncertPage.count({ where: pageWhere });

  const job = await prisma.ncertHighlightJob.create({
    data: {
      documentId,
      scope: params.fromPage || params.toPage ? "CHAPTER" : "DOCUMENT",
      status: "QUEUED",
      totalPages,
      createdById: userId,
    },
  });

  return { id: job.id, totalPages };
}

/**
 * Process every page of the job's document one router call at a time, updating
 * the job row + broadcasting progress after each page. Resolves when done; the
 * HTTP handler normally does NOT await this (fire-and-forget on the server).
 */
export async function runHighlightJob(
  jobId: string,
  params: StartHighlightJobParams
): Promise<void> {
  const { documentId, userId, roleName } = params;

  const document = await prisma.ncertDocument.findUnique({
    where: { id: documentId },
    include: { academicSubject: true, academicClass: true },
  });
  if (!document) {
    await prisma.ncertHighlightJob.update({
      where: { id: jobId },
      data: { status: "FAILED", errorMessage: "Document not found", finishedAt: new Date() },
    });
    return;
  }

  const subject = document.academicSubject?.name ?? null;
  const classExam = document.academicClass?.name ?? null;

  const pages = await prisma.ncertPage.findMany({
    where: {
      documentId,
      ...(params.fromPage ? { pageNumber: { gte: params.fromPage } } : {}),
      ...(params.toPage ? { pageNumber: { lte: params.toPage } } : {}),
    },
    select: { id: true, documentId: true, pageNumber: true, extractedText: true },
    orderBy: { pageNumber: "asc" },
  });

  let processedPages = 0;
  let failedPages = 0;
  let highlightsCreated = 0;
  let budgetStopped = false;

  await prisma.ncertHighlightJob.update({
    where: { id: jobId },
    data: { status: "PROCESSING", totalPages: pages.length },
  });
  await broadcast({
    jobId,
    documentId,
    status: "PROCESSING",
    totalPages: pages.length,
    processedPages: 0,
    failedPages: 0,
    highlightsCreated: 0,
  });

  for (const page of pages) {
    try {
      const result = await authorHighlightsForPage({
        page,
        subject,
        classExam,
        userId,
        roleName,
        jobId,
      });
      highlightsCreated += result.created;
      processedPages += 1;
    } catch (err) {
      failedPages += 1;
      // A budget stop applies to every remaining page too — abort early rather
      // than hammering the router with calls that will all fail the same way.
      if (err instanceof StudioProviderError && err.code === "BUDGET_EXCEEDED") {
        budgetStopped = true;
      }
      console.error(
        `[ai-ncert-highlights] page ${page.pageNumber} failed:`,
        err instanceof Error ? err.message : err
      );
    }

    await prisma.ncertHighlightJob.update({
      where: { id: jobId },
      data: { processedPages, failedPages, highlightsCreated },
    });
    await broadcast({
      jobId,
      documentId,
      status: "PROCESSING",
      totalPages: pages.length,
      processedPages,
      failedPages,
      highlightsCreated,
      currentPageNumber: page.pageNumber,
    });

    if (budgetStopped) break;
  }

  const finalStatus =
    budgetStopped || failedPages > 0
      ? processedPages > 0
        ? "PARTIAL"
        : "FAILED"
      : "COMPLETED";

  await prisma.ncertHighlightJob.update({
    where: { id: jobId },
    data: {
      status: finalStatus,
      processedPages,
      failedPages,
      highlightsCreated,
      errorMessage: budgetStopped ? "AI budget limit reached before all pages were processed." : null,
      finishedAt: new Date(),
    },
  });
  await broadcast({
    jobId,
    documentId,
    status: finalStatus,
    totalPages: pages.length,
    processedPages,
    failedPages,
    highlightsCreated,
  });
}
