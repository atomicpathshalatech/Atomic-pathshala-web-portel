import "server-only";
import type { GlobalRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getDateRangeBounds, type DateRangePreset } from "@/lib/analytics/ist-dates";

const STAFF_EXCLUDED_ROLES: GlobalRole[] = ["STUDENT", "PARENT", "GUEST"];

export interface StaffMemberAnalytics {
  userId: string;
  name: string;
  email: string;
  role: string;
  status: string;
  isOnlineNow: boolean;
  lastLoginAt: Date | null;
  lastActiveAt: Date | null;
  loginCount: number;
  totalActiveSec: number;
  actionsCount: number;
  roleMetrics: {
    label: string;
    value: string;
  }[];
  topWork: { entityType: string; count: number }[];
}

export interface StaffAnalyticsOverview {
  range: DateRangePreset;
  totalStaff: number;
  onlineNow: number;
  totalActiveSec: number;
  totalActions: number;
  members: StaffMemberAnalytics[];
}

export async function getStaffIntelligenceOverview(
  range: DateRangePreset = "last_30_days",
  roleFilter?: string,
  customFrom?: string,
  customTo?: string
): Promise<StaffAnalyticsOverview> {
  const now = new Date();
  const { from, to } = getDateRangeBounds(range, customFrom, customTo);
  const activeThreshold = new Date(now.getTime() - 2 * 60 * 1000);

  const users = await prisma.user.findMany({
    where: {
      teacher: null,
      student: null,
      role: {
        name: roleFilter && roleFilter !== "ALL" ? (roleFilter as GlobalRole) : { notIn: STAFF_EXCLUDED_ROLES },
      },
    },
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      lastLoginAt: true,
      lastActiveAt: true,
      role: { select: { name: true } },
    },
    orderBy: { name: "asc" },
  });

  const ids = users.map((u) => u.id);
  if (ids.length === 0) {
    return {
      range,
      totalStaff: 0,
      onlineNow: 0,
      totalActiveSec: 0,
      totalActions: 0,
      members: [],
    };
  }

  const [loginCounts, sessionSums, auditCounts, auditByType, doubtCounts, contentTests, contentDpps] =
    await Promise.all([
      prisma.loginEvent.groupBy({
        by: ["userId"],
        where: { userId: { in: ids }, loginStatus: "SUCCESS", loginAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
      prisma.userSession.groupBy({
        by: ["userId"],
        where: { userId: { in: ids }, startedAt: { gte: from, lte: to } },
        _sum: { activeSeconds: true },
      }),
      prisma.auditLog.groupBy({
        by: ["userId"],
        where: { userId: { in: ids }, createdAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
      prisma.auditLog.groupBy({
        by: ["userId", "entityType"],
        where: { userId: { in: ids }, createdAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
      prisma.doubt.groupBy({
        by: ["resolvedById"],
        where: { resolvedById: { in: ids }, resolvedAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
      prisma.test.groupBy({
        by: ["createdById"],
        where: { createdById: { in: ids }, createdAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
      prisma.dpp.groupBy({
        by: ["createdById"],
        where: { createdById: { in: ids }, createdAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
    ]);

  const members: StaffMemberAnalytics[] = users.map((u) => {
    const roleName = u.role?.name || "STAFF";
    const logins = loginCounts.find((l) => l.userId === u.id)?._count._all ?? 0;
    const activeSec = sessionSums.find((s) => s.userId === u.id)?._sum.activeSeconds ?? 0;
    const actions = auditCounts.find((a) => a.userId === u.id)?._count._all ?? 0;
    const doubts = doubtCounts.find((d) => d.resolvedById === u.id)?._count._all ?? 0;
    const tests = contentTests.find((t) => t.createdById === u.id)?._count._all ?? 0;
    const dpps = contentDpps.find((d) => d.createdById === u.id)?._count._all ?? 0;

    const topWork = auditByType
      .filter((x) => x.userId === u.id && x.entityType)
      .map((x) => ({ entityType: x.entityType as string, count: x._count._all }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);

    // Role-specific KPIs
    const roleMetrics: { label: string; value: string }[] = [];
    if (roleName.includes("DOUBT")) {
      roleMetrics.push({ label: "Doubts Resolved", value: String(doubts) });
    } else if (roleName.includes("CONTENT") || roleName.includes("TYPIST")) {
      roleMetrics.push({ label: "Tests Created", value: String(tests) });
      roleMetrics.push({ label: "DPPs Created", value: String(dpps) });
    } else {
      roleMetrics.push({ label: "Audit Actions", value: String(actions) });
      if (doubts > 0) roleMetrics.push({ label: "Doubts Resolved", value: String(doubts) });
      if (tests + dpps > 0) roleMetrics.push({ label: "Content Items", value: String(tests + dpps) });
    }

    return {
      userId: u.id,
      name: u.name,
      email: u.email,
      role: roleName,
      status: u.status,
      isOnlineNow: Boolean(u.lastActiveAt && u.lastActiveAt >= activeThreshold),
      lastLoginAt: u.lastLoginAt,
      lastActiveAt: u.lastActiveAt,
      loginCount: logins,
      totalActiveSec: activeSec,
      actionsCount: actions,
      roleMetrics,
      topWork,
    };
  });

  members.sort((a, b) => b.totalActiveSec - a.totalActiveSec || b.actionsCount - a.actionsCount);

  return {
    range,
    totalStaff: members.length,
    onlineNow: members.filter((m) => m.isOnlineNow).length,
    totalActiveSec: members.reduce((acc, m) => acc + m.totalActiveSec, 0),
    totalActions: members.reduce((acc, m) => acc + m.actionsCount, 0),
    members,
  };
}
