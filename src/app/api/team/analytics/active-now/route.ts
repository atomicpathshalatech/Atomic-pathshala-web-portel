import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isSuperAdminUser } from "@/lib/rbac/guard";
import { getISTStartOfDay } from "@/lib/telemetry/presence";

export const dynamic = "force-dynamic";

const ACTIVE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const viewer = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: { select: { name: true } } },
    });
    const superAdmin = await isSuperAdminUser(session.user.id);
    const isAdmin =
      superAdmin || viewer?.role?.name === "ADMIN" || viewer?.role?.name === "FOUNDER";

    if (!isAdmin) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
    }

    const now = new Date();
    const istStartOfDay = getISTStartOfDay(now);
    const activeCutoff = new Date(now.getTime() - ACTIVE_WINDOW_MS);

    const users = await prisma.user.findMany({
      where: {
        OR: [
          { lastActiveAt: { gte: istStartOfDay } },
          { lastLoginAt: { gte: istStartOfDay } },
        ],
      },
      select: {
        id: true,
        name: true,
        email: true,
        photoUrl: true,
        lastLoginAt: true,
        lastActiveAt: true,
        role: { select: { name: true, label: true } },
        student: { select: { id: true, studentIdCode: true } },
        teacher: { select: { id: true, employeeCode: true, department: true } },
      },
      orderBy: [{ lastActiveAt: "desc" }, { lastLoginAt: "desc" }],
      take: 250,
    });

    const userIds = users.map((u) => u.id);
    const latestLogs =
      userIds.length > 0
        ? await prisma.pageActivityLog.findMany({
            where: {
              userId: { in: userIds },
              createdAt: { gte: istStartOfDay },
            },
            orderBy: { createdAt: "desc" },
            distinct: ["userId"],
            select: {
              userId: true,
              path: true,
              title: true,
              createdAt: true,
            },
          })
        : [];

    const latestByUser = new Map(
      latestLogs.filter((l) => l.userId).map((l) => [l.userId as string, l])
    );

    const items = users.map((u) => {
      const latest = latestByUser.get(u.id);
      const effectiveActive = u.lastActiveAt ?? latest?.createdAt ?? u.lastLoginAt;
      const isOnline = effectiveActive
        ? effectiveActive.getTime() >= activeCutoff.getTime()
        : false;
      const roleName = u.role?.name || (u.student ? "STUDENT" : "STAFF");
      const roleLabel = u.role?.label || (u.student ? "Student" : roleName);
      const profileHref = u.student
        ? `/team/students/${u.student.id}`
        : `/team/users/${u.id}`;

      return {
        userId: u.id,
        name: u.name,
        email: u.email,
        photoUrl: u.photoUrl,
        roleName,
        roleLabel,
        isStudent: Boolean(u.student),
        isTeacher: Boolean(u.teacher),
        profileHref,
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        lastActiveAt: effectiveActive ? effectiveActive.toISOString() : null,
        currentPath: latest?.path ?? null,
        currentTitle: latest?.title ?? null,
        isOnline,
      };
    });

    items.sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      const aTime = a.lastActiveAt ? new Date(a.lastActiveAt).getTime() : 0;
      const bTime = b.lastActiveAt ? new Date(b.lastActiveAt).getTime() : 0;
      return bTime - aTime;
    });

    const activeNowCount = items.filter((i) => i.isOnline).length;
    const loggedInTodayCount = items.length;

    return NextResponse.json({
      ok: true,
      serverTime: now.toISOString(),
      activeNowCount,
      loggedInTodayCount,
      users: items,
    });
  } catch (error) {
    console.error("[ActiveNow GET]", error);
    return NextResponse.json({ ok: false, error: "Failed to load active users" }, { status: 500 });
  }
}
