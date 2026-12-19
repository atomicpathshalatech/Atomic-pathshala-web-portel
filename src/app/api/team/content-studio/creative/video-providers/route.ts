import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { VIDEO_PROVIDER_CAPABILITIES } from "@/lib/ai-studio/video/capabilities";
import { isVideoProviderConfigured } from "@/lib/ai-studio/video/providers";

export const runtime = "nodejs";

// Shared by the Creative Studio presenter + animation-motion UIs: which video
// providers exist and which are actually configured (have an API key).
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.CONTENT_STUDIO_AI_GENERATE);

    const providers = Object.values(VIDEO_PROVIDER_CAPABILITIES).map((cap) => ({
      provider: cap.provider,
      label: cap.label,
      configured: isVideoProviderConfigured(cap.provider),
      models: cap.models.map((m) => ({ id: m.id, label: m.label })),
      aspectRatios: cap.aspectRatios,
      durations: cap.durations,
      supportsImageToVideo: cap.supportsImageToVideo,
    }));
    return apiSuccess({ providers });
  } catch (err) {
    return handleApiError(err);
  }
}
