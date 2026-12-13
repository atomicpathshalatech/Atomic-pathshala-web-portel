import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedStudent } from "@/lib/ncert/auth-helper";
import type { HighlightEvidence } from "@/lib/ai-ncert-highlights";

/**
 * Student Smart Reader overlay data: the page's text plus ONLY its APPROVED
 * highlights. Deliberately strips every authoring internal — provider, model,
 * confidence, createdById, reviewer, cost — so a student never sees budget /
 * quota / provider details or any unapproved span.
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
      select: { id: true, extractedText: true },
    });
    if (!page) {
      return NextResponse.json({ error: "NCERT Page not found" }, { status: 404 });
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
      const ev = (r.evidenceJson ?? {}) as Partial<HighlightEvidence>;
      return {
        id: r.id,
        category: r.category, // PYQ_ASKED | PREDICTION_2027 — drives the two colours
        quote: r.quote,
        startOffset: r.startOffset,
        endOffset: r.endOffset,
        // Student-safe evidence only: which PYQ years and a short "why".
        why: ev.why ?? "",
        pyqYears: Array.isArray(ev.pyqYears) ? ev.pyqYears : [],
      };
    });

    return NextResponse.json({
      pageId: page.id,
      pageNumber,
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
