import { NextRequest } from "next/server";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { getStudentGrowthAnalytics } from "@/lib/social-studio/student-growth-service";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireSocialStudioContext();
    const sp = new URL(request.url).searchParams;
    const minTests = Number(sp.get("minTests") || "2");
    const data = await getStudentGrowthAnalytics(ctx, {
      batchId: sp.get("batchId") || undefined,
      studentId: sp.get("studentId") || undefined,
      minTests: Number.isFinite(minTests) && minTests >= 1 ? minTests : 2,
    });
    return apiSuccess(data);
  } catch (error) {
    return handleApiError(error);
  }
}
