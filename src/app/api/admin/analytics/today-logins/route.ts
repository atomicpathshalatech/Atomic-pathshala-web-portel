import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { apiSuccess, handleApiError } from "@/lib/api/response";
import { ForbiddenError, hasPermission, isSuperAdminUser, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { getLoginHistoryByDate } from "@/lib/analytics/session-tracking";
import { formatDurationSeconds } from "@/lib/analytics/ist-dates";

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();

    const allowed =
      (await isSuperAdminUser(session.user.id)) ||
      (await hasPermission(session.user.id, PERMISSIONS.ANALYTICS_VIEW)) ||
      (await hasPermission(session.user.id, PERMISSIONS.FOUNDER_DASHBOARD_VIEW));
    if (!allowed) throw new ForbiddenError("Administrator analytics permission required.");

    const dateKey = req.nextUrl.searchParams.get("date");
    const roleFilter = req.nextUrl.searchParams.get("role");
    const format = req.nextUrl.searchParams.get("format");

    const data = await getLoginHistoryByDate(dateKey, roleFilter);

    if (format === "csv") {
      const header = [
        "Name",
        "Email",
        "Role",
        "First Login (IST)",
        "Latest Login (IST)",
        "Sessions",
        "Active Duration",
        "Status",
        "Device",
      ].join(",");

      const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
      const fmtIst = (iso: string) =>
        new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

      const rows = data.users.map((u) =>
        [
          esc(u.name),
          esc(u.email),
          esc(u.role),
          esc(fmtIst(u.firstLoginAt)),
          esc(fmtIst(u.latestLoginAt)),
          u.sessionCount,
          esc(formatDurationSeconds(u.totalActiveSeconds)),
          esc(u.isOnline ? "Online" : "Offline"),
          esc(u.device),
        ].join(",")
      );

      return new NextResponse([header, ...rows].join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="login-history-${data.dayKey}.csv"`,
        },
      });
    }

    return apiSuccess(data);
  } catch (err) {
    return handleApiError(err);
  }
}
