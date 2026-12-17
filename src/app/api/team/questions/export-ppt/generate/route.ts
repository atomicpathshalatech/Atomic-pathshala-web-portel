import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, handleApiError } from "@/lib/api/response";
import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";
import type { CustomPageItem, PptExportSettings } from "@/lib/questions/question-ppt-plan";
import { renderQuestionsToPptx } from "@/lib/questions/ppt-render";

/**
 * Renders a question set the client has already assembled (with any in-browser
 * CamDraw images) into a .pptx. The slide rendering itself lives in
 * lib/questions/ppt-render so the by-source /team/ppt/generate endpoint produces
 * identical decks.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return apiError("Unauthorized", 401);
    }
    const allowed = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
    if (!allowed) {
      return apiError("Forbidden: Question Bank read permission required.", 403);
    }

    const body = (await req.json().catch(() => ({}))) as {
      questions?: PptQuestionItem[];
      settings?: PptExportSettings;
      filename?: string;
      camDrawImages?: Record<string, string>;
      customPages?: CustomPageItem[];
    };

    const questions = Array.isArray(body.questions) ? body.questions : [];
    const settings = body.settings;
    const camDrawImages = body.camDrawImages ?? {};
    const customPages = Array.isArray(body.customPages) ? body.customPages : [];

    if (questions.length === 0 || !settings) {
      return apiError("Questions and export settings are required.", 400);
    }

    let buffer: Buffer;
    try {
      ({ buffer } = await renderQuestionsToPptx(questions, settings, { camDrawImages, customPages }));
    } catch {
      return apiError("Slide validation failed before export.", 422);
    }

    const safeName =
      (body.filename || "Atomic_Pathshala_Questions.pptx")
        .replace(/[^A-Za-z0-9._-]/g, "_")
        .replace(/\.pptx$/i, "") + ".pptx";

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
