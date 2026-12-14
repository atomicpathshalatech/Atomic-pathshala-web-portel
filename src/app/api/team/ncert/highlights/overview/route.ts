import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { prisma } from "@/lib/prisma";
import {
  NCERT_HIGHLIGHT_ALGORITHM_VERSION,
  runHighlightBackfill,
} from "@/lib/ai-ncert-highlights";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Admin / Team NCERT Exam Intelligence Overview:
 * Returns chapter-level coverage, page processing status, and category breakdown.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW);

    const [docs, pageStatusGroups, categoryGroups, reviewGroups] = await Promise.all([
      prisma.ncertDocument.findMany({
        where: { status: "READY" },
        select: {
          id: true,
          language: true,
          totalPages: true,
          updatedAt: true,
          academicClass: { select: { name: true } },
          academicSubject: { select: { name: true } },
          academicChapter: { select: { title: true, chapterNumber: true } },
          pages: {
            select: {
              highlightStatus: true,
              highlightAlgorithmVersion: true,
              _count: { select: { highlights: true } },
            },
          },
        },
        orderBy: [{ academicClass: { numericValue: "asc" } }, { academicChapter: { chapterNumber: "asc" } }],
      }),
      prisma.ncertPage.groupBy({
        by: ["highlightStatus"],
        _count: { _all: true },
      }),
      prisma.ncertHighlight.groupBy({
        by: ["category"],
        _count: { _all: true },
      }),
      prisma.ncertHighlight.groupBy({
        by: ["reviewStatus"],
        _count: { _all: true },
      }),
    ]);

    const chapters = docs.map((d) => {
      const totalPages = d.pages.length;
      const processedPages = d.pages.filter(
        (p) =>
          p.highlightStatus === "HIGHLIGHTED" ||
          p.highlightStatus === "NO_HIGHLIGHTABLE_CONTENT" ||
          p.highlightStatus === "SKIPPED"
      ).length;
      const failedPages = d.pages.filter((p) => p.highlightStatus === "FAILED").length;
      const pendingPages = d.pages.filter((p) => p.highlightStatus === "PENDING").length;
      const highlightsCount = d.pages.reduce((s, p) => s + p._count.highlights, 0);
      const coveragePct = totalPages > 0 ? Math.round((processedPages / totalPages) * 100) : 0;

      return {
        documentId: d.id,
        className: d.academicClass.name,
        subjectName: d.academicSubject.name,
        chapterNumber: d.academicChapter.chapterNumber,
        chapterTitle: d.academicChapter.title,
        language: d.language,
        totalPages,
        processedPages,
        pendingPages,
        failedPages,
        highlightsCount,
        coveragePct,
        algorithmVersion:
          d.pages.find((p) => p.highlightAlgorithmVersion)?.highlightAlgorithmVersion || null,
      };
    });

    const totalDocs = chapters.length;
    const processedDocs = chapters.filter((c) => c.pendingPages === 0 && c.failedPages === 0 && c.totalPages > 0).length;
    const failedDocs = chapters.filter((c) => c.failedPages > 0).length;
    const pendingDocs = totalDocs - processedDocs - failedDocs;

    const pageStats = Object.fromEntries(pageStatusGroups.map((g) => [g.highlightStatus, g._count._all]));
    const categoryStats = Object.fromEntries(categoryGroups.map((g) => [g.category, g._count._all]));
    const reviewStats = Object.fromEntries(reviewGroups.map((g) => [g.reviewStatus, g._count._all]));

    const totalPages = Object.values(pageStats).reduce((s, n) => s + n, 0);
    const coveredPages =
      (pageStats.HIGHLIGHTED || 0) +
      (pageStats.NO_HIGHLIGHTABLE_CONTENT || 0) +
      (pageStats.SKIPPED || 0);

    return apiSuccess({
      algorithmVersion: NCERT_HIGHLIGHT_ALGORITHM_VERSION,
      summary: {
        totalDocs,
        processedDocs,
        pendingDocs,
        failedDocs,
        totalPages,
        coveredPages,
        coveragePct: totalPages > 0 ? Math.round((coveredPages / totalPages) * 100) : 0,
        totalHighlights: Object.values(categoryStats).reduce((s, n) => s + n, 0),
        byCategory: {
          PYQ_ASKED: categoryStats.PYQ_ASKED || 0,
          PREDICTION_2027: categoryStats.PREDICTION_2027 || 0,
          CORE_CONCEPT: categoryStats.CORE_CONCEPT || 0,
          FIGURE_TABLE: categoryStats.FIGURE_TABLE || 0,
        },
        byReviewStatus: reviewStats,
      },
      chapters,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Trigger automated backfill / retry-failed across pending NCERT chapters.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_GENERATE);

    const body = await request.json().catch(() => ({}));
    const limitDocs = Math.min(20, Math.max(1, Number(body?.limitDocs ?? 8)));
    const forceReprocess = Boolean(body?.forceReprocess);
    const useAi = Boolean(body?.useAi);

    const result = await runHighlightBackfill({
      userId: session.user.id,
      roleName: session.user.role ?? undefined,
      limitDocs,
      onlyFailedOrPending: !forceReprocess,
      forceReprocess,
      useAi,
    });

    return apiSuccess(result);
  } catch (error) {
    return handleApiError(error);
  }
}
