import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { NcertHighlightReviewStatus } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";

function parseStatus(raw: string | null): NcertHighlightReviewStatus {
  if (raw === "APPROVED") return NcertHighlightReviewStatus.APPROVED;
  if (raw === "REJECTED") return NcertHighlightReviewStatus.REJECTED;
  return NcertHighlightReviewStatus.PENDING;
}

/**
 * GET /api/team/ncert/documents/[id]/highlights?status=PENDING
 * Teacher review queue — highlights for a document grouped by page, with the
 * page's extractedText for context. Defaults to PENDING.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return apiError("You must be signed in.", 401);
    }
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW);

    const documentId = params.id;
    const status = parseStatus(new URL(request.url).searchParams.get("status"));

    const document = await prisma.ncertDocument.findUnique({
      where: { id: documentId },
      include: { academicSubject: true, academicChapter: true, academicClass: true },
    });
    if (!document) {
      return apiError("NCERT document not found.", 404);
    }

    const [highlights, counts, latestJob] = await Promise.all([
      prisma.ncertHighlight.findMany({
        where: { documentId, reviewStatus: status },
        orderBy: [{ startOffset: "asc" }],
      }),
      prisma.ncertHighlight.groupBy({
        by: ["reviewStatus"],
        where: { documentId },
        _count: { _all: true },
      }),
      prisma.ncertHighlightJob.findFirst({
        where: { documentId },
        orderBy: { startedAt: "desc" },
      }),
    ]);

    // Fetch the extractedText + pageNumber for the pages that have highlights.
    const pageIds = Array.from(new Set(highlights.map((h) => h.pageId)));
    const pages = await prisma.ncertPage.findMany({
      where: { id: { in: pageIds } },
      select: { id: true, pageNumber: true, extractedText: true },
    });
    const pageMap = new Map(pages.map((p) => [p.id, p]));

    const byPage = new Map<
      string,
      { pageId: string; pageNumber: number; extractedText: string; highlights: typeof highlights }
    >();
    for (const h of highlights) {
      const page = pageMap.get(h.pageId);
      if (!page) continue;
      if (!byPage.has(h.pageId)) {
        byPage.set(h.pageId, {
          pageId: page.id,
          pageNumber: page.pageNumber,
          extractedText: page.extractedText,
          highlights: [],
        });
      }
      byPage.get(h.pageId)!.highlights.push(h);
    }

    const countsByStatus = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const c of counts) {
      countsByStatus[c.reviewStatus] = c._count._all;
    }

    return apiSuccess({
      document: {
        id: document.id,
        language: document.language,
        subjectName: document.academicSubject.name,
        chapterTitle: document.academicChapter.title,
        chapterNumber: document.academicChapter.chapterNumber,
        className: document.academicClass.name,
      },
      status,
      counts: countsByStatus,
      latestJob: latestJob
        ? {
            jobId: latestJob.id,
            status: latestJob.status,
            totalPages: latestJob.totalPages,
            processedPages: latestJob.processedPages,
            highlightsCreated: latestJob.highlightsCreated,
            finishedAt: latestJob.finishedAt,
          }
        : null,
      pages: Array.from(byPage.values()).sort((a, b) => a.pageNumber - b.pageNumber),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
