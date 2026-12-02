import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { UnauthorizedError } from "@/lib/rbac/guard";
import { trackActivityEvent } from "@/lib/analytics/session-tracking";

const eventSchema = z.object({
  eventType: z.string().min(2).max(50),
  module: z.string().min(2).max(80),
  action: z.string().min(2).max(120),
  entityType: z.string().max(60).optional(),
  entityId: z.string().max(120).optional(),
  durationSec: z.number().int().min(0).max(86400).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    const body = eventSchema.parse(await req.json());
    const ev = await trackActivityEvent({
      userId: session.user.id,
      eventType: body.eventType,
      module: body.module,
      action: body.action,
      entityType: body.entityType,
      entityId: body.entityId,
      durationSec: body.durationSec,
      metadata: body.metadata,
    });

    return apiSuccess({ id: ev.id });
  } catch (err) {
    return handleApiError(err);
  }
}
