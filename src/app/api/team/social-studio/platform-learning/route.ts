import { NextRequest } from "next/server";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import {
  getLearningActivityReport,
  getPlatformGrowthAnalytics,
} from "@/lib/social-studio/platform-learning-service";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext();
    const sp = new URL(request.url).searchParams;
    const mode = sp.get("mode") || "both";
    const period = (sp.get("period") as "monthly" | "quarterly" | "yearly") || "monthly";

    const [platformGrowth, learningActivity] = await Promise.all([
      mode === "learning" ? Promise.resolve(null) : getPlatformGrowthAnalytics(ctx, period),
      mode === "platform"
        ? Promise.resolve(null)
        : getLearningActivityReport(ctx, {
            preset: sp.get("preset") || "30d",
            from: sp.get("from") || undefined,
            to: sp.get("to") || undefined,
            batchId: sp.get("batchId") || undefined,
          }),
    ]);

    return apiSuccess({ platformGrowth, learningActivity });
  } catch (error) {
    return handleApiError(error);
  }
}
