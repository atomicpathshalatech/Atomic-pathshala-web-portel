import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedStudent } from "@/lib/ncert/auth-helper";
import type { ExpectedQuestionItem, HighlightEvidence } from "@/lib/ai-ncert-highlights";

/**
 * Student Smart Reader overlay data: the page's text plus ONLY its APPROVED
 * highlights across all 4 categories (PYQ_ASKED, PREDICTION_2027, CORE_CONCEPT,
 * FIGURE_TABLE). Strips internal authoring metadata (provider/model/cost/userIds).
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
      select: {
        id: true,
        extractedText: true,
        highlightStatus: true,
        highlightAlgorithmVersion: true,
      },
    });
    if (!page) {
      return NextResponse.json({ error: "NCERT Page not found" }, { status: 404 });
    }

    const rows = await prisma.ncertHighlight.findMany({
      where: { pageId: page.id, reviewStatus: "APPROVED" },
      orderBy: [{ startOffset: "asc" }, { importanceTier: "asc" }],
      select: {
        id: true,
        category: true,
        quote: true,
        startOffset: true,
        endOffset: true,
        evidenceJson: true,
        importanceTier: true,
        importanceScore: true,
        expectedQuestionsJson: true,
      },
    });

    const highlights = rows.map((r) => {
      const ev = (r.evidenceJson ?? {}) as Partial<HighlightEvidence>;
      const expectedQuestions = Array.isArray(r.expectedQuestionsJson)
        ? (r.expectedQuestionsJson as unknown as ExpectedQuestionItem[])
        : [];
      return {
        id: r.id,
        category: r.category,
        quote: r.quote,
        startOffset: r.startOffset,
        endOffset: r.endOffset,
        importanceTier: r.importanceTier,
        importanceScore: r.importanceScore,
        why: ev.why ?? "",
        pyqYears: Array.isArray(ev.pyqYears) ? ev.pyqYears : [],
        pyqMatches: Array.isArray(ev.pyqMatches) ? ev.pyqMatches : [],
        evidenceLabel: ev.evidenceLabel ?? null,
        expectedQuestions,
      };
    });

    return NextResponse.json({
      pageId: page.id,
      pageNumber,
      highlightStatus: page.highlightStatus,
      algorithmVersion: page.highlightAlgorithmVersion,
      extractedText: page.extractedText,
      highlights,
    });
  } catch (error: any) {
    console.error("[NCERT Highlights GET API] Error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to load highlights" },
      { status: 500 }
    );
  }
}
