import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedStudent } from "@/lib/ncert/auth-helper";

interface SanitizedEvidence {
  pyqYears: number[];
  why: string;
  citationCount: number;
}

/**
 * GET /api/ncert/chapter/[documentId]/page/[pageNumber]/highlights
 * Student-facing: only APPROVED highlights for the page, sanitized. The
 * response NEVER includes provider / model / confidence / budget internals or
 * raw sourceIds — students see the span, its colour (category), the PYQ years
 * and the short "why", nothing else.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: { documentId: string; pageNumber: string } }
) {
  try {
    const auth = await getAuthenticatedStudent();
    if (!auth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { documentId, pageNumber: rawPageNumber } = params;
    const pageNumber = parseInt(rawPageNumber, 10);
    if (isNaN(pageNumber) || pageNumber < 1) {
      return NextResponse.json({ error: "Invalid page number" }, { status: 400 });
    }

    const page = await prisma.ncertPage.findUnique({
      where: { documentId_pageNumber: { documentId, pageNumber } },
      select: { id: true },
    });
    if (!page) {
      return NextResponse.json({ highlights: [] });
    }

    const rows = await prisma.ncertHighlight.findMany({
      where: { pageId: page.id, reviewStatus: "APPROVED" },
      orderBy: { startOffset: "asc" },
      select: {
        id: true,
        category: true,
        quote: true,
        startOffset: true,
        endOffset: true,
        evidenceJson: true,
      },
    });

    const highlights = rows.map((r) => {
      const ev = (r.evidenceJson ?? {}) as {
        sourceIds?: unknown;
        pyqYears?: unknown;
        why?: unknown;
      };
      const pyqYears = Array.isArray(ev.pyqYears)
        ? ev.pyqYears.filter((y): y is number => typeof y === "number")
        : [];
      const citationCount = Array.isArray(ev.sourceIds) ? ev.sourceIds.length : 0;
      const evidence: SanitizedEvidence = {
        pyqYears,
        why: typeof ev.why === "string" ? ev.why : "",
        citationCount,
      };
      return {
        id: r.id,
        category: r.category,
        quote: r.quote,
        startOffset: r.startOffset,
        endOffset: r.endOffset,
        evidence,
      };
    });

    return NextResponse.json({ highlights });
  } catch (error: any) {
    console.error("[NCERT Highlights GET API] Error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to load highlights" },
      { status: 500 }
    );
  }
}
