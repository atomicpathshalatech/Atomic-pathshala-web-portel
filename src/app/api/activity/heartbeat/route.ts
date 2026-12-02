import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { UnauthorizedError } from "@/lib/rbac/guard";
import { extractRequestMeta } from "@/lib/security/device-session";
import { processHeartbeat, recordLogout } from "@/lib/analytics/session-tracking";

const heartbeatSchema = z.object({
  currentModule: z.string().max(120).optional(),
  isVisible: z.boolean().optional(),
  closing: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    const body = heartbeatSchema.parse(await req.json().catch(() => ({})));
    const deviceSessionId = (session.user as { deviceSessionId?: string | null }).deviceSessionId ?? null;

    if (body.closing) {
      await recordLogout({ userId: session.user.id, deviceSessionId });
      return apiSuccess({ closed: true });
    }

    const updated = await processHeartbeat({
      userId: session.user.id,
      role: session.user.role ?? null,
      deviceSessionId,
      currentModule: body.currentModule,
      isVisible: body.isVisible,
      meta: extractRequestMeta(req.headers),
    });

    return apiSuccess({
      sessionId: updated.id,
      activeSeconds: updated.activeSeconds,
      status: updated.status,
      lastActiveAt: updated.lastActiveAt.toISOString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
