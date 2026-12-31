import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { listStoredTemplates, syncTemplatesFromMeta } from "@/lib/whatsapp/meta-templates";

export const dynamic = "force-dynamic";

// GET /api/team/whatsapp/templates?approvedOnly=1
// Returns the locally-synced copy of Meta templates (no hard-coded names).
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_READ);

    const approvedOnly = req.nextUrl.searchParams.get("approvedOnly") === "1";
    const templates = await listStoredTemplates({ approvedOnly });

    return apiSuccess({ templates });
  } catch (error) {
    return handleApiError(error);
  }
}

// POST /api/team/whatsapp/templates  { action: "sync" }
// Re-reads templates + statuses from Meta and stores a fresh synced copy.
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_MANAGE);

    const body = await req.json().catch(() => ({}));
    if (body?.action && body.action !== "sync") {
      return apiError("Unknown action", 400);
    }

    const result = await syncTemplatesFromMeta();
    if (!result.ok) {
      // Honest failure — do not pretend a sync happened.
      return apiError(result.error, 400);
    }

    return apiSuccess({ synced: result.synced, total: result.total });
  } catch (error) {
    return handleApiError(error);
  }
}
