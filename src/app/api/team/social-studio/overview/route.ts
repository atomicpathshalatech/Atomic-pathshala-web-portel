import { NextRequest } from "next/server";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { getOverviewAnalytics } from "@/lib/social-studio/overview-service";
import type { StudioDatePreset } from "@/lib/social-studio/types";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext();
    const sp = new URL(request.url).searchParams;
    const data = await getOverviewAnalytics(ctx, {
      preset: (sp.get("preset") as StudioDatePreset) || "30d",
      from: sp.get("from") || undefined,
      to: sp.get("to") || undefined,
      batchId: sp.get("batchId") || undefined,
      courseId: sp.get("courseId") || undefined,
      subject: sp.get("subject") || undefined,
      studentClass: sp.get("class") || undefined,
      category: sp.get("category") || undefined,
    });
    return apiSuccess(data);
  } catch (error) {
    return handleApiError(error);
  }
}
