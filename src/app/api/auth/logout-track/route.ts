import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { recordLogout } from "@/lib/analytics/session-tracking";

export async function POST() {
  try {
    const session = await getServerSession(authOptions);
    if (session?.user?.id) {
      const deviceSessionId = (session.user as { deviceSessionId?: string | null }).deviceSessionId ?? null;
      await recordLogout({ userId: session.user.id, deviceSessionId });
    }
    return apiSuccess({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
