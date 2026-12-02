import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { ForbiddenError, hasPermission, isSuperAdminUser, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { getActiveNowOverview, getActiveNowUsers } from "@/lib/analytics/session-tracking";

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    const allowed =
      (await isSuperAdminUser(session.user.id)) ||
      (await hasPermission(session.user.id, PERMISSIONS.ANALYTICS_VIEW)) ||
      (await hasPermission(session.user.id, PERMISSIONS.FOUNDER_DASHBOARD_VIEW));
    if (!allowed) throw new ForbiddenError("Administrator analytics permission required.");

    const roleGroup = (req.nextUrl.searchParams.get("role") || "ALL").toUpperCase() as
      | "ALL"
      | "STUDENTS"
      | "TEACHERS"
      | "STAFF"
      | "ADMINS";
    const search = req.nextUrl.searchParams.get("q") || "";

    const [overview, users] = await Promise.all([
      getActiveNowOverview(),
      getActiveNowUsers({ roleGroup, search }),
    ]);

    return apiSuccess({ overview, users });
  } catch (err) {
    return handleApiError(err);
  }
}
