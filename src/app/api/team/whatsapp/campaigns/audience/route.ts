import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { computeAudience } from "@/lib/whatsapp/audience";

export const dynamic = "force-dynamic";

// POST /api/team/whatsapp/campaigns/audience
// { batchId?, studentClass?, tags?: string[], pastedNumbers?: string }
// -> honest counts (valid / duplicate / opted-out / invalid / no-permission).
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_CAMPAIGN_MANAGE);

    const body = await req.json().catch(() => ({}));
    const counts = await computeAudience({
      batchId: body.batchId || null,
      studentClass: body.studentClass || null,
      tags: Array.isArray(body.tags) ? body.tags : null,
      pastedNumbers: typeof body.pastedNumbers === "string" ? body.pastedNumbers : null,
    });

    return apiSuccess({ counts });
  } catch (error) {
    return handleApiError(error);
  }
}
