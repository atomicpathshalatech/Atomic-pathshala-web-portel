import { NextRequest } from "next/server";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { getSubjectChapterInsights } from "@/lib/social-studio/subject-chapter-service";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext();
    const sp = new URL(request.url).searchParams;
    const data = await getSubjectChapterInsights(ctx, {
      subject: sp.get("subject") || undefined,
      preset: sp.get("preset") || "30d",
      from: sp.get("from") || undefined,
      to: sp.get("to") || undefined,
    });
    return apiSuccess(data);
  } catch (error) {
    return handleApiError(error);
  }
}
