import "server-only";
import { prisma } from "@/lib/db";
import { computeTeachingStats } from "@/lib/teaching/stats";
import {
  getDateRangeBounds,
  getISTDateKey,
  type DateRangePreset,
} from "@/lib/analytics/ist-dates";

export interface TeacherIntelligenceProfile {
  range: DateRangePreset;
  teacher: {
    id: string;
    userId: string;
    name: string;
    email: string;
    employeeCode: string;
    department: string;
    subjects: string[];
    status: string;
    lastLoginAt: Date | null;
    lastActiveAt: Date | null;
    isOnlineNow: boolean;
  };
  activitySummary: {
    totalLogins: number;
    totalActiveSec: number;
    avgSessionSec: number;
    dailyActivity: { dateKey: string; activeSeconds: number; eventsCount: number }[];
  };
  teachingSummary: {
    classesScheduled: number;
    classesCompleted: number;
    classesCancelled: number;
    totalTeachingMinutes: number;
    totalViews: number;
    dppsCreated: number;
    testsCreated: number;
    lecturesCreated: number;
    doubtsSolved: number;
    avgDoubtResolutionMin: number | null;
    studentsReached: number;
  };
  recentSchedules: {
    id: string;
    title: string;
    subject: string | null;
    batchName: string;
    startsAt: Date;
    status: string;
  }[];
  recentSessions: {
    id: string;
    loginAt: Date;
    lastActiveAt: Date;
    activeSeconds: number;
    deviceType: string | null;
    browser: string | null;
    status: string;
  }[];
}

export async function getTeacherIntelligenceProfile(
  teacherId: string,
  range: DateRangePreset = "last_30_days",
  customFrom?: string,
  customTo?: string
): Promise<TeacherIntelligenceProfile | null> {
  const teacher = await prisma.teacher.findUnique({
    where: { id: teacherId },
    select: {
      id: true,
      employeeCode: true,
      department: true,
      subjects: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          status: true,
          lastLoginAt: true,
          lastActiveAt: true,
        },
      },
    },
  });
  if (!teacher) return null;

  const userId = teacher.user.id;
  const now = new Date();
  const { from, to } = getDateRangeBounds(range, customFrom, customTo);
  const activeThreshold = new Date(now.getTime() - 2 * 60 * 1000);

  const [
    teachingMap,
    schedules,
    dppsCount,
    testsCount,
    lecturesCount,
    resolvedDoubts,
    attendanceCount,
    loginCount,
    sessions,
    activityEvents,
  ] = await Promise.all([
    computeTeachingStats({ teacherIds: [teacher.id], from, to }),
    prisma.batchSchedule.findMany({
      where: {
        teacherId: teacher.id,
        startsAt: { gte: from, lte: to },
        NOT: [{ chapter: { isDeleted: true } }, { lecture: { isDeleted: true } }],
      },
      orderBy: { startsAt: "desc" },
      take: 30,
      include: { batch: { select: { name: true } } },
    }),
    prisma.dpp.count({ where: { createdById: userId, createdAt: { gte: from, lte: to } } }),
    prisma.test.count({ where: { createdById: userId, createdAt: { gte: from, lte: to } } }),
    prisma.lecture.count({
      where: {
        isDeleted: false,
        createdAt: { gte: from, lte: to },
        teacherId: teacher.id,
      },
    }),
    prisma.doubt.findMany({
      where: { resolvedById: userId, resolvedAt: { gte: from, lte: to } },
      select: { createdAt: true, resolvedAt: true },
    }),
    prisma.liveClassAttendance.count({
      where: {
        joinedAt: { gte: from, lte: to },
        whiteboardSession: { teacherId: teacher.id },
      },
    }),
    prisma.loginEvent.count({
      where: { userId, loginStatus: "SUCCESS", loginAt: { gte: from, lte: to } },
    }),
    prisma.userSession.findMany({
      where: { userId, startedAt: { gte: from, lte: to } },
      orderBy: { startedAt: "desc" },
      take: 30,
    }),
    prisma.userActivityEvent.findMany({
      where: { userId, createdAt: { gte: from, lte: to } },
      select: { createdAt: true },
      take: 250,
    }),
  ]);

  const tStats = teachingMap.get(teacher.id);
  const totalActiveSec = sessions.reduce((acc, s) => acc + (s.activeSeconds || 0), 0);

  let doubtMinSum = 0;
  let doubtMinCount = 0;
  for (const d of resolvedDoubts) {
    if (d.resolvedAt) {
      doubtMinSum += Math.max(1, Math.round((d.resolvedAt.getTime() - d.createdAt.getTime()) / 60000));
      doubtMinCount += 1;
    }
  }

  const dailyMap = new Map<string, { activeSeconds: number; eventsCount: number }>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    dailyMap.set(getISTDateKey(d), { activeSeconds: 0, eventsCount: 0 });
  }
  for (const s of sessions) {
    const cur = dailyMap.get(getISTDateKey(s.startedAt));
    if (cur) cur.activeSeconds += s.activeSeconds || 0;
  }
  for (const ev of activityEvents) {
    const cur = dailyMap.get(getISTDateKey(ev.createdAt));
    if (cur) cur.eventsCount += 1;
  }

  return {
    range,
    teacher: {
      id: teacher.id,
      userId,
      name: teacher.user.name,
      email: teacher.user.email,
      employeeCode: teacher.employeeCode,
      department: teacher.department,
      subjects: teacher.subjects,
      status: teacher.user.status,
      lastLoginAt: teacher.user.lastLoginAt,
      lastActiveAt: teacher.user.lastActiveAt,
      isOnlineNow: Boolean(teacher.user.lastActiveAt && teacher.user.lastActiveAt >= activeThreshold),
    },
    activitySummary: {
      totalLogins: loginCount,
      totalActiveSec,
      avgSessionSec: sessions.length > 0 ? Math.round(totalActiveSec / sessions.length) : 0,
      dailyActivity: Array.from(dailyMap.entries()).map(([dateKey, v]) => ({ dateKey, ...v })),
    },
    teachingSummary: {
      classesScheduled: schedules.length,
      classesCompleted: schedules.filter((s) => s.status === "COMPLETED").length,
      classesCancelled: schedules.filter((s) => s.status === "CANCELLED").length,
      totalTeachingMinutes: tStats?.totalMinutes ?? 0,
      totalViews: tStats?.totalViews ?? 0,
      dppsCreated: dppsCount,
      testsCreated: testsCount,
      lecturesCreated: lecturesCount,
      doubtsSolved: resolvedDoubts.length,
      avgDoubtResolutionMin: doubtMinCount > 0 ? Math.round(doubtMinSum / doubtMinCount) : null,
      studentsReached: attendanceCount,
    },
    recentSchedules: schedules.slice(0, 15).map((s) => ({
      id: s.id,
      title: s.title,
      subject: s.subject,
      batchName: s.batch.name,
      startsAt: s.startsAt,
      status: s.status,
    })),
    recentSessions: sessions.slice(0, 15).map((s) => {
      const info = (s.deviceInfo as { deviceCategory?: string; browser?: string } | null) ?? {};
      return {
        id: s.id,
        loginAt: s.startedAt,
        lastActiveAt: s.lastActiveAt,
        activeSeconds: s.activeSeconds,
        deviceType: info.deviceCategory || null,
        browser: info.browser || null,
        status: s.status,
      };
    }),
  };
}
