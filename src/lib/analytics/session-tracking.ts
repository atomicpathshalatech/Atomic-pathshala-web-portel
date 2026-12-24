import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getISTDayBounds, getISTDayBoundsFromKey } from "./ist-dates";
import type { RequestDeviceMeta } from "@/lib/security/device-session";

export const HEARTBEAT_INTERVAL_SEC = 60;
export const ACTIVE_THRESHOLD_SEC = 120; // Online / Active Now = heartbeat within 2 mins
export const IDLE_THRESHOLD_SEC = 300;   // Session expires if no heartbeat for 5 mins

export async function recordSuccessfulLogin(params: {
  userId: string;
  role: string | null;
  deviceSessionId: string;
  meta: RequestDeviceMeta;
}) {
  const now = new Date();
  const deviceInfo = {
    deviceName: params.meta.deviceName || null,
    deviceCategory: params.meta.deviceCategory || "DESKTOP",
    browser: params.meta.browser || "Unknown",
    os: params.meta.os || "Unknown",
  };

  const session = await prisma.userSession.create({
    data: {
      userId: params.userId,
      deviceSessionId: params.deviceSessionId,
      role: params.role,
      startedAt: now,
      lastHeartbeatAt: now,
      lastActiveAt: now,
      activeSeconds: 0,
      currentModule: "AUTH",
      deviceInfo: deviceInfo as Prisma.InputJsonValue,
      status: "ACTIVE",
    },
  });

  await Promise.all([
    prisma.user.update({
      where: { id: params.userId },
      data: { lastLoginAt: now, lastActiveAt: now },
    }),
    prisma.loginEvent.create({
      data: {
        userId: params.userId,
        role: params.role,
        loginAt: now,
        sessionId: session.id,
        deviceType: params.meta.deviceCategory || "DESKTOP",
        browser: params.meta.browser || null,
        operatingSystem: params.meta.os || null,
        ipAddress: params.meta.ip && params.meta.ip !== "unknown" ? params.meta.ip : null,
        loginStatus: "SUCCESS",
      },
    }),
    prisma.userActivityEvent.create({
      data: {
        userId: params.userId,
        sessionId: session.id,
        eventType: "LOGIN",
        module: "AUTH",
        action: "LOGIN_SUCCESS",
        metadata: deviceInfo as Prisma.InputJsonValue,
      },
    }),
  ]);

  if (params.role === "STUDENT") {
    try {
      const student = await prisma.student.findUnique({
        where: { userId: params.userId },
        select: { id: true },
      });
      if (student) {
        const { recordAppOpenAttendance } = await import("@/lib/attendance/streak-engine");
        await recordAppOpenAttendance({
          studentId: student.id,
          deviceType: deviceInfo.deviceCategory,
          incrementSession: true,
          occurredAt: now,
        });
      }
    } catch (err) {
      console.error("[attendance_login_sync_error]", err);
    }
  }

  return session;
}

export async function recordFailedLogin(params: {
  userId?: string | null;
  identifier: string;
  reason: string;
  meta: RequestDeviceMeta;
  status?: "FAILED" | "BLOCKED";
}) {
  await prisma.loginEvent
    .create({
      data: {
        userId: params.userId ?? null,
        identifier: params.identifier.slice(0, 120),
        loginAt: new Date(),
        deviceType: params.meta.deviceCategory || "DESKTOP",
        browser: params.meta.browser || null,
        operatingSystem: params.meta.os || null,
        ipAddress: params.meta.ip && params.meta.ip !== "unknown" ? params.meta.ip : null,
        loginStatus: params.status || "FAILED",
        failureReason: params.reason.slice(0, 200),
      },
    })
    .catch((err) => console.error("[login_event_failed_log_error]", err));
}

export async function expireStaleUserSessions(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - IDLE_THRESHOLD_SEC * 1000);
  const stale = await prisma.userSession.findMany({
    where: {
      status: { in: ["ACTIVE", "IDLE"] },
      lastHeartbeatAt: { lt: cutoff },
    },
    select: { id: true, lastHeartbeatAt: true },
    take: 500,
  });

  if (stale.length === 0) return 0;

  await prisma.$transaction(
    stale.map((s) =>
      prisma.userSession.update({
        where: { id: s.id },
        data: { status: "EXPIRED", endedAt: s.lastHeartbeatAt },
      })
    )
  );
  return stale.length;
}

export async function processHeartbeat(params: {
  userId: string;
  role: string | null;
  deviceSessionId?: string | null;
  currentModule?: string;
  isVisible?: boolean;
  meta?: RequestDeviceMeta;
}) {
  const now = new Date();
  await expireStaleUserSessions(now).catch(() => 0);

  let session = await prisma.userSession.findFirst({
    where: {
      userId: params.userId,
      status: { in: ["ACTIVE", "IDLE"] },
      ...(params.deviceSessionId ? { deviceSessionId: params.deviceSessionId } : {}),
    },
    orderBy: { lastHeartbeatAt: "desc" },
  });

  let wasNewSession = false;
  let creditSec = 0;

  if (!session) {
    wasNewSession = true;
    session = await prisma.userSession.create({
      data: {
        userId: params.userId,
        deviceSessionId: params.deviceSessionId ?? null,
        role: params.role,
        startedAt: now,
        lastHeartbeatAt: now,
        lastActiveAt: now,
        activeSeconds: 0,
        currentModule: params.currentModule || "APP",
        deviceInfo: params.meta
          ? ({
              deviceName: params.meta.deviceName || null,
              deviceCategory: params.meta.deviceCategory || "DESKTOP",
              browser: params.meta.browser || "Unknown",
              os: params.meta.os || "Unknown",
            } as Prisma.InputJsonValue)
          : undefined,
        status: "ACTIVE",
      },
    });
  } else {
    const deltaSec = Math.max(0, Math.round((now.getTime() - session.lastHeartbeatAt.getTime()) / 1000));
    const isVisible = params.isVisible !== false;
    creditSec =
      isVisible && deltaSec > 0 && deltaSec <= IDLE_THRESHOLD_SEC
        ? Math.min(deltaSec, HEARTBEAT_INTERVAL_SEC + 30)
        : 0;

    session = await prisma.userSession.update({
      where: { id: session.id },
      data: {
        lastHeartbeatAt: now,
        lastActiveAt: isVisible ? now : session.lastActiveAt,
        activeSeconds: session.activeSeconds + creditSec,
        ...(params.currentModule ? { currentModule: params.currentModule.slice(0, 100) } : {}),
        status: isVisible ? "ACTIVE" : "IDLE",
      },
    });
  }

  await prisma.user
    .update({
      where: { id: params.userId },
      data: { lastActiveAt: now },
    })
    .catch(() => {});

  const mod = params.currentModule || "";
  const isTeamModule =
    mod === "Team Portal" ||
    mod === "Content Studio" ||
    mod === "Student Management" ||
    mod === "Chapters" ||
    mod === "Batches" ||
    mod === "Teaching Schedule" ||
    mod === "Live Classroom" ||
    mod === "Analytics" ||
    mod === "Performance Board" ||
    mod.startsWith("/team");

  if (params.role === "STUDENT" || !isTeamModule) {
    try {
      const student = await prisma.student.findUnique({
        where: { userId: params.userId },
        select: { id: true },
      });
      if (student) {
        const { recordAppOpenAttendance } = await import("@/lib/attendance/streak-engine");
        await recordAppOpenAttendance({
          studentId: student.id,
          deviceType: params.meta?.deviceCategory || "DESKTOP",
          incrementSession: wasNewSession,
          activeSecondsDelta: creditSec,
          occurredAt: now,
        });
      }
    } catch (err) {
      console.error("[attendance_heartbeat_sync_error]", err);
    }
  }

  return session;
}

export async function recordLogout(params: {
  userId: string;
  deviceSessionId?: string | null;
}) {
  const now = new Date();
  const activeSessions = await prisma.userSession.findMany({
    where: {
      userId: params.userId,
      status: { in: ["ACTIVE", "IDLE"] },
      ...(params.deviceSessionId ? { deviceSessionId: params.deviceSessionId } : {}),
    },
    select: { id: true },
  });

  const ids = activeSessions.map((s) => s.id);
  if (ids.length > 0) {
    await Promise.all([
      prisma.userSession.updateMany({
        where: { id: { in: ids } },
        data: { status: "LOGGED_OUT", endedAt: now },
      }),
      prisma.loginEvent.updateMany({
        where: { sessionId: { in: ids }, logoutAt: null },
        data: { logoutAt: now },
      }),
      prisma.userActivityEvent.create({
        data: {
          userId: params.userId,
          sessionId: ids[0],
          eventType: "LOGOUT",
          module: "AUTH",
          action: "LOGOUT",
        },
      }),
    ]);
  }
}

export async function trackActivityEvent(params: {
  userId: string;
  sessionId?: string | null;
  eventType: string;
  module: string;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  durationSec?: number | null;
  metadata?: Record<string, unknown>;
}) {
  return prisma.userActivityEvent.create({
    data: {
      userId: params.userId,
      sessionId: params.sessionId ?? null,
      eventType: params.eventType,
      module: params.module,
      action: params.action,
      entityType: params.entityType ?? null,
      entityId: params.entityId ?? null,
      durationSec: params.durationSec ?? null,
      metadata: params.metadata ? (params.metadata as Prisma.InputJsonValue) : undefined,
    },
  });
}

export async function getActiveNowOverview() {
  const now = new Date();
  await expireStaleUserSessions(now).catch(() => 0);

  const activeCutoff = new Date(now.getTime() - ACTIVE_THRESHOLD_SEC * 1000);
  const { start: todayStart, end: todayEnd } = getISTDayBounds(now);

  const [activeSessions, todayLogins, totalStudents] = await Promise.all([
    prisma.userSession.findMany({
      where: {
        status: "ACTIVE",
        lastHeartbeatAt: { gte: activeCutoff },
      },
      select: { userId: true, role: true },
    }),
    prisma.loginEvent.findMany({
      where: {
        loginStatus: "SUCCESS",
        loginAt: { gte: todayStart, lte: todayEnd },
        userId: { not: null },
      },
      select: { userId: true, role: true },
    }),
    prisma.student.count(),
  ]);

  const activeUserIds = new Set(activeSessions.map((s) => s.userId));
  const todayUniqueUsers = new Map<string, string>();
  for (const l of todayLogins) {
    if (l.userId && !todayUniqueUsers.has(l.userId)) {
      todayUniqueUsers.set(l.userId, (l.role || "").toUpperCase());
    }
  }

  let studentsActiveToday = 0;
  let teachersActiveToday = 0;
  let staffActiveToday = 0;

  for (const [, role] of todayUniqueUsers.entries()) {
    if (role === "STUDENT") studentsActiveToday++;
    else if (role === "TEACHER" || role === "FACULTY") teachersActiveToday++;
    else staffActiveToday++;
  }

  return {
    activeNow: activeUserIds.size,
    todaysUniqueLogins: todayUniqueUsers.size,
    totalStudents,
    studentsActiveToday,
    teachersActiveToday,
    staffActiveToday,
    updatedAt: now.toISOString(),
  };
}

export async function getActiveNowUsers(filters?: {
  roleGroup?: "ALL" | "STUDENTS" | "TEACHERS" | "STAFF" | "ADMINS";
  search?: string;
}) {
  const now = new Date();
  await expireStaleUserSessions(now).catch(() => 0);
  const activeCutoff = new Date(now.getTime() - ACTIVE_THRESHOLD_SEC * 1000);

  const sessions = await prisma.userSession.findMany({
    where: {
      status: "ACTIVE",
      lastHeartbeatAt: { gte: activeCutoff },
    },
    orderBy: { lastHeartbeatAt: "desc" },
    take: 500,
  });

  const userIds = Array.from(new Set(sessions.map((s) => s.userId)));
  if (userIds.length === 0) return [];

  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      photoUrl: true,
      role: { select: { name: true, label: true } },
      student: { select: { id: true, studentIdCode: true } },
      teacher: { select: { id: true, subjects: true } },
    },
  });
  const userMap = new Map(users.map((u) => [u.id, u]));

  // Deduplicate by userId (keep most recent session per user)
  const seen = new Set<string>();
  const rows = [];
  for (const s of sessions) {
    if (seen.has(s.userId)) continue;
    const u = userMap.get(s.userId);
    if (!u) continue;
    seen.add(s.userId);

    const roleName = (u.role?.name || s.role || "USER").toUpperCase();
    const group =
      roleName === "STUDENT"
        ? "STUDENTS"
        : roleName === "TEACHER" || roleName === "FACULTY"
          ? "TEACHERS"
          : roleName === "ADMIN" || roleName === "FOUNDER" || roleName === "SUB_ADMIN"
            ? "ADMINS"
            : "STAFF";

    if (filters?.roleGroup && filters.roleGroup !== "ALL" && group !== filters.roleGroup) {
      continue;
    }

    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      const hay = `${u.name} ${u.email} ${u.phone || ""} ${u.teacher?.subjects?.join(" ") || ""}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const dev = (s.deviceInfo as Record<string, unknown> | null) || {};
    rows.push({
      userId: u.id,
      studentId: u.student?.id ?? null,
      teacherId: u.teacher?.id ?? null,
      name: u.name,
      email: u.email,
      phone: u.phone,
      photoUrl: u.photoUrl,
      role: roleName,
      roleLabel: u.role?.label || roleName,
      group,
      startedAt: s.startedAt.toISOString(),
      lastActiveAt: s.lastActiveAt.toISOString(),
      currentModule: s.currentModule || "Portal",
      device: `${dev.os || "Device"} • ${dev.browser || "Browser"}`,
      activeSeconds: s.activeSeconds,
      online: true,
    });
  }

  return rows;
}

export async function getLoginHistoryByDate(dateKey?: string | null, roleFilter?: string | null) {
  const bounds = dateKey ? getISTDayBoundsFromKey(dateKey) : getISTDayBounds(new Date());
  const events = await prisma.loginEvent.findMany({
    where: {
      loginStatus: "SUCCESS",
      loginAt: { gte: bounds.start, lte: bounds.end },
      userId: { not: null },
    },
    orderBy: { loginAt: "desc" },
    take: 2000,
  });

  const userIds = Array.from(new Set(events.map((e) => e.userId!).filter(Boolean)));
  const sessionIds = events.map((e) => e.sessionId).filter((x): x is string => Boolean(x));

  const [users, sessions] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: { select: { name: true, label: true } },
            student: { select: { id: true } },
            teacher: { select: { id: true } },
          },
        })
      : Promise.resolve([]),
    sessionIds.length
      ? prisma.userSession.findMany({
          where: { id: { in: sessionIds } },
          select: { id: true, activeSeconds: true, status: true, lastHeartbeatAt: true },
        })
      : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const sessionMap = new Map(sessions.map((s) => [s.id, s]));
  const activeCutoff = new Date(Date.now() - ACTIVE_THRESHOLD_SEC * 1000);

  const grouped = new Map<
    string,
    {
      userId: string;
      studentId: string | null;
      teacherId: string | null;
      name: string;
      email: string;
      role: string;
      firstLoginAt: Date;
      latestLoginAt: Date;
      sessionCount: number;
      totalActiveSeconds: number;
      isOnline: boolean;
      device: string;
      sessions: Array<{
        id: string;
        loginAt: string;
        logoutAt: string | null;
        device: string;
        activeSeconds: number;
      }>;
    }
  >();

  for (const ev of events) {
    if (!ev.userId) continue;
    const u = userMap.get(ev.userId);
    if (!u) continue;
    const roleName = (u.role?.name || ev.role || "USER").toUpperCase();
    if (roleFilter && roleFilter !== "ALL" && roleName !== roleFilter) continue;

    const sess = ev.sessionId ? sessionMap.get(ev.sessionId) : undefined;
    const activeSec = sess?.activeSeconds ?? 0;
    const isOnline = Boolean(sess && sess.status === "ACTIVE" && sess.lastHeartbeatAt >= activeCutoff);
    const deviceStr = `${ev.operatingSystem || ev.deviceType || "Device"} / ${ev.browser || "Browser"}`;

    const existing = grouped.get(ev.userId);
    if (!existing) {
      grouped.set(ev.userId, {
        userId: u.id,
        studentId: u.student?.id ?? null,
        teacherId: u.teacher?.id ?? null,
        name: u.name,
        email: u.email,
        role: roleName,
        firstLoginAt: ev.loginAt,
        latestLoginAt: ev.loginAt,
        sessionCount: 1,
        totalActiveSeconds: activeSec,
        isOnline,
        device: deviceStr,
        sessions: [
          {
            id: ev.id,
            loginAt: ev.loginAt.toISOString(),
            logoutAt: ev.logoutAt?.toISOString() ?? null,
            device: deviceStr,
            activeSeconds: activeSec,
          },
        ],
      });
    } else {
      if (ev.loginAt < existing.firstLoginAt) existing.firstLoginAt = ev.loginAt;
      if (ev.loginAt > existing.latestLoginAt) existing.latestLoginAt = ev.loginAt;
      existing.sessionCount++;
      existing.totalActiveSeconds += activeSec;
      if (isOnline) existing.isOnline = true;
      existing.sessions.push({
        id: ev.id,
        loginAt: ev.loginAt.toISOString(),
        logoutAt: ev.logoutAt?.toISOString() ?? null,
        device: deviceStr,
        activeSeconds: activeSec,
      });
    }
  }

  return {
    dayKey: bounds.dayKey,
    uniqueCount: grouped.size,
    totalLoginEvents: events.length,
    users: Array.from(grouped.values()).map((g) => ({
      ...g,
      firstLoginAt: g.firstLoginAt.toISOString(),
      latestLoginAt: g.latestLoginAt.toISOString(),
    })),
  };
}
