import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { getConnectionChecklist } from "@/lib/whatsapp/connection-info";

export const dynamic = "force-dynamic";

/**
 * Phase 8 — live connection checklist read straight from Meta (sender name,
 * quality, daily limit, templates, webhook) plus env-vs-DB source for each
 * secret (point 18). Tokens are always masked.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_READ);

    const checklist = await getConnectionChecklist();
    return apiSuccess(checklist);
  } catch (err) {
    return handleApiError(err);
  }
}
