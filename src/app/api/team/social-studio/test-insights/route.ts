import { NextRequest } from "next/server";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import {
  getTestInsightsCatalog,
  getTestInsightsDetail,
} from "@/lib/social-studio/insights-test-service";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext();
    const sp = new URL(request.url).searchParams;
    const testId = sp.get("testId");

    if (!testId) {
      const catalog = await getTestInsightsCatalog(ctx);
      return apiSuccess(catalog);
    }

    const detail = await getTestInsightsDetail(ctx, testId, {
      batchId: sp.get("batchId") || undefined,
      studentClass: sp.get("class") || undefined,
      compareTestId: sp.get("compareTestId") || undefined,
    });

    if (!detail) {
      return apiError("Test not found", 404);
    }

    return apiSuccess(detail);
  } catch (error) {
    return handleApiError(error);
  }
}
