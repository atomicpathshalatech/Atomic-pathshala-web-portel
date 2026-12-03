import { apiSuccess, handleApiError } from "@/lib/api/response";
import { requireSocialStudioContext } from "@/lib/social-studio/auth";
import { VERIFIED_AI_FEATURES, VERIFIED_PRODUCT_FEATURES } from "@/lib/social-studio/showcase-catalog";

export async function GET() {
  try {
    await requireSocialStudioContext();
    return apiSuccess({
      productFeatures: VERIFIED_PRODUCT_FEATURES,
      aiFeatures: VERIFIED_AI_FEATURES,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
