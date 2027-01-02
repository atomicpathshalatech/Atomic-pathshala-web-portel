import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { getConnectionInfo } from "@/lib/whatsapp/connection-info";
import { getWhatsAppSettings } from "@/lib/whatsapp/settings";

export const dynamic = "force-dynamic";

// GET /api/team/whatsapp/connection-info
// Live sender name / quality / daily-limit (best-effort from Meta) + the
// admin-editable billing rate, so the builder can show an honest preview + cost.
export async function GET(_req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHATSAPP_READ);

    const [connection, settings] = await Promise.all([getConnectionInfo(), getWhatsAppSettings()]);

    return apiSuccess({
      connection,
      rate: {
        marketingRatePaise: settings.marketingRatePaise,
        utilityRatePaise: settings.utilityRatePaise,
        gstPercent: settings.gstPercent,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
