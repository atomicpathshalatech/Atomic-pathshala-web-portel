import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { NcertHighlightReviewStatus } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { prisma } from "@/lib/prisma";
import type { HighlightEvidence } from "@/lib/ai-ncert-highlights";

const STATUSES = new Set<string>(Object.values(NcertHighlightReviewStatus));

/** Teacher review queue: list highlights for a document, PENDING by default. */
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    await requirePermission(session.user.id, PERMISSIONS.NCERT_HIGHLIGHT_REVIEW);

    const documentId = params.id;
    const statusParam = (request.nextUrl.searchParams.get("status") || "PENDING").toUpperCase();
    const where: { documentId: string; reviewStatus?: NcertHighlightReviewStatus } = { documentId };
    if (statusParam !== "ALL") {
      if (!STATUSES.has(statusParam)) return apiError("Invalid status filter", 400);
      where.reviewStatus = statusParam as NcertHighlightReviewStatus;
    }

    const rows = await prisma.ncertHighlight.findMany({
      where,
      orderBy: [{ page: { pageNumber: "asc" } }, { startOffset: "asc" }],
      select: {
        id: true,
        category: true,
        quote: true,
        startOffset: true,
        endOffset: true,
        evidenceJson: true,
        confidence: true,
        reviewStatus: true,
        reviewedAt: true,
        createdAt: true,
        page: { select: { id: true, pageNumber: true } },
      },
    });

    const counts = await prisma.ncertHighlight.groupBy({
      by: ["reviewStatus"],
      where: { documentId },
      _count: { _all: true },
    });

    const highlights = rows.map((r) => {
      const ev = (r.evidenceJson ?? {}) as Partial<HighlightEvidence>;
      return {
        id: r.id,
        pageId: r.page.id,
        pageNumber: r.page.pageNumber,
        category: r.category,
        quote: r.quote,
        startOffset: r.startOffset,
        endOffset: r.endOffset,
        confidence: r.confidence,
        reviewStatus: r.reviewStatus,
        reviewedAt: r.reviewedAt,
        createdAt: r.createdAt,
        evidence: {
          why: ev.why ?? "",
          pyqYears: Array.isArray(ev.pyqYears) ? ev.pyqYears : [],
          sourceIds: Array.isArray(ev.sourceIds) ? ev.sourceIds : [],
        },
      };
    });

    return apiSuccess({
      documentId,
      counts: Object.fromEntries(counts.map((c) => [c.reviewStatus, c._count._all])),
      highlights,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
