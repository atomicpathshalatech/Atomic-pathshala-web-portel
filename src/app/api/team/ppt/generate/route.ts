import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, handleApiError } from "@/lib/api/response";
import { DEFAULT_PPT_SETTINGS, type PptExportSettings } from "@/lib/questions/question-ppt-plan";
import { loadPptQuestionItems, resolveSourceQuestionIds, type PptSourceType } from "@/lib/questions/ppt-source";
import { renderQuestionsToPptx } from "@/lib/questions/ppt-render";
import { z } from "zod";

export const dynamic = "force-dynamic";

/**
 * §5 — Generate a one-question-per-slide PPT from ANY question set: a complete
 * Test, a DPP, an Exercise, or an Atomic Question Bank collection. Questions are
 * loaded live, so the deck always reflects the current (corrected) version.
 */
const bodySchema = z.object({
  sourceType: z.enum(["test", "dpp", "exercise", "bank"]),
  sourceId: z.string().min(1),
  // Optional subset — export only these question ids (kept in source order).
  questionIds: z.array(z.string().min(1)).optional(),
  settings: z
    .object({
      language: z.enum(["ENGLISH", "HINDI", "BILINGUAL"]).optional(),
      fontSizeMode: z.enum(["auto", "large", "compact"]).optional(),
      splitLongQuestions: z.boolean().optional(),
      includeSourceBadge: z.boolean().optional(),
    })
    .optional(),
  filename: z.string().max(200).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return apiError("Unauthorized", 401);
    const allowed = await hasPermission(session.user.id, PERMISSIONS.QUESTION_READ);
    if (!allowed) return apiError("Forbidden: Question Bank read permission required.", 403);

    const input = bodySchema.parse(await req.json());

    const orderedIds = await resolveSourceQuestionIds(
      input.sourceType as PptSourceType,
      input.sourceId,
      input.questionIds
    );
    if (orderedIds.length === 0) {
      return apiError("No questions found for the selected source.", 404);
    }

    const items = await loadPptQuestionItems(orderedIds);
    if (items.length === 0) {
      return apiError("The questions for this source could not be loaded.", 404);
    }

    const settings: PptExportSettings = { ...DEFAULT_PPT_SETTINGS, ...(input.settings ?? {}) };

    let buffer: Buffer;
    try {
      ({ buffer } = await renderQuestionsToPptx(items, settings));
    } catch {
      return apiError("Slide validation failed before export.", 422);
    }

    const base = input.filename || `Atomic_${input.sourceType}_${input.sourceId}`;
    const safeName = base.replace(/[^A-Za-z0-9._-]/g, "_").replace(/\.pptx$/i, "") + ".pptx";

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
