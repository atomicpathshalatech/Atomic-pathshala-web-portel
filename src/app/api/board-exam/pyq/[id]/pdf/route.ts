import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { renderHtmlPdf } from "@/lib/pdf/html-to-pdf";
import { buildPyqPaperHtml } from "@/lib/board-exam/pyq-pdf-html";
import { brandLogoDataUrl } from "@/lib/pdf/brand-logo";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const pyq = await prisma.previousYearPaper.findFirst({
      where: { id, isPublished: true },
      include: {
        board: { select: { code: true, name: true, shortName: true } },
        boardClass: { select: { code: true, name: true } },
        boardSubject: { select: { code: true, name: true, stream: true, fullMarks: true } },
        sourcePaper: {
          include: {
            questions: {
              orderBy: [{ sectionCode: "asc" }, { questionNumber: "asc" }],
              include: {
                options: { orderBy: { orderIndex: "asc" } },
              },
            },
          },
        },
      },
    });

    if (!pyq) {
      return NextResponse.json({ error: "Paper not found or not published" }, { status: 404 });
    }

    const logoUrl = brandLogoDataUrl();
    const html = buildPyqPaperHtml(pyq, logoUrl);
    const headerTemplate = `<div style="font-size:8px;width:100%;text-align:right;padding:0 14mm;color:#64748b;font-family:'Times New Roman',serif;">
      Atomic Pathshala | ${pyq.board.shortName} Class 12 ${pyq.boardSubject.name} (${pyq.year})
    </div>`;
    const footerTemplate = `<div style="font-size:8px;width:100%;display:flex;justify-content:space-between;padding:0 14mm;color:#64748b;font-family:'Times New Roman',serif;">
      <span>Reproduction of Original BSEB Paper — For Student Practice Only</span>
      <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
    </div>`;

    const pdfBuffer = await renderHtmlPdf(html, {
      timeoutMs: 90_000,
      headerTemplate,
      footerTemplate,
    });

    await prisma.previousYearPaper
      .update({
        where: { id: pyq.id },
        data: { downloadCount: { increment: 1 } },
      })
      .catch(() => undefined);

    const safeSubj = pyq.boardSubject.name.replace(/[^a-zA-Z0-9]+/g, "_");
    const filename = `BSEB_Class12_${safeSubj}_${pyq.year}_Set${pyq.setCode || "A"}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (error) {
    console.error("[GET /api/board-exam/pyq/[id]/pdf] error:", error);
    return NextResponse.json({ error: "Failed to generate PDF" }, { status: 500 });
  }
}
