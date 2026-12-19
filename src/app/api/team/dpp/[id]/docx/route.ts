import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, handleApiError } from "@/lib/api/response";
import { prisma } from "@/lib/db";
import { ensureDppTest } from "@/lib/dpp/dpp-test";
import { fetchCanonicalTestData } from "@/lib/pdf/test-export-engine";
import { buildDppDocxBuffer } from "@/lib/dpp/dpp-docx";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Teacher / admin download of a DPP as an editable Microsoft Word (.docx) file
 * with Kokila Hindi font + native Word Math (OMML) equations + embedded images.
 *
 * GET /api/team/dpp/:id/docx
 */
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.DPP_READ);

    const dpp = await prisma.dpp.findUnique({
      where: { id: params.id },
      include: { createdBy: { select: { name: true } } },
    });
    if (!dpp) return apiError("DPP not found.", 404);

    const backing = await ensureDppTest(params.id);
    if (!backing) return apiError("Add questions to this DPP before downloading it.", 409);

    const testData = await fetchCanonicalTestData(backing.testId);
    if (!testData) return apiError("Could not load DPP questions.", 404);

    const docxBuffer = await buildDppDocxBuffer(testData, {
      name: dpp.name,
      subject: dpp.subject,
      className: dpp.className,
      exam: dpp.exam,
      chapter: dpp.chapter && dpp.chapter !== "Unclassified" ? dpp.chapter : dpp.name,
      teacher: dpp.facultyName || dpp.createdBy?.name || "Atomic Pathshala Faculty",
    });

    const safeName = (dpp.name || "DPP").replace(/[/\\?%*:|"<>]/g, "_").trim();
    const filename = `${safeName} - Bilingual - ATOMIC PATHSHALA.docx`;

    return new NextResponse(new Uint8Array(docxBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return apiError("Unauthorized", 401);
    }
    return handleApiError(error);
  }
}
