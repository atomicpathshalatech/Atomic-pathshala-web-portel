import { NextRequest, NextResponse } from "next/server";
import { renderHtmlPdf } from "@/lib/pdf/html-to-pdf";
import { buildExpectedPaperPdfHtml } from "@/lib/board-exam/expected-pdf-html";
import { brandLogoDataUrl } from "@/lib/pdf/brand-logo";
import type { BoardPaper } from "@/lib/ai-chat/boardExam";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { paper?: BoardPaper };
    if (!body.paper || !Array.isArray(body.paper.questions) || body.paper.questions.length === 0) {
      return NextResponse.json({ error: "Valid paper payload is required." }, { status: 400 });
    }

    const paper = body.paper;
    const logoUrl = brandLogoDataUrl();
    const html = buildExpectedPaperPdfHtml(paper, logoUrl);
    const boardShort = paper.boardLabel || paper.board;

    const headerTemplate = `<div style="font-size:8px;width:100%;display:flex;justify-content:space-between;padding:0 14mm;color:#64748b;font-family:'Times New Roman',serif;">
      <span>ATOMIC PATHSHALA — ${paper.mode === "most_expected" ? "Most Expected Paper" : "Model Paper"}</span>
      <span>${boardShort} | Class ${paper.className} | ${paper.subject}</span>
    </div>`;
    const footerTemplate = `<div style="font-size:8px;width:100%;display:flex;justify-content:space-between;padding:0 14mm;color:#64748b;font-family:'Times New Roman',serif;">
      <span>Prepared by Atomic Pathshala (Learn • Explore • Excel) — P.T.O. / Turn Over</span>
      <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
    </div>`;

    const pdfBuffer = await renderHtmlPdf(html, {
      timeoutMs: 90_000,
      headerTemplate,
      footerTemplate,
    });

    const safeSubject = paper.subject.replace(/[^a-zA-Z0-9]+/g, "_");
    const filename = `AtomicPathshala_${paper.board}_${paper.className}_${safeSubject}_${paper.mode}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error("[POST /api/board-exam/expected/pdf] error:", error);
    return NextResponse.json({ error: "Failed to render Board Paper PDF." }, { status: 500 });
  }
}
