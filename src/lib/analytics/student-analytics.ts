import "server-only";
import { prisma } from "@/lib/db";
import { getStudentCompleteProfile, type StudentCompleteProfile } from "@/lib/student/profile";
import {
  getDateRangeBounds,
  getISTDateKey,
  getISTDayBounds,
  type DateRangePreset,
} from "@/lib/analytics/ist-dates";

export interface StudentIntelligenceProfile {
  range: DateRangePreset;
  base: StudentCompleteProfile;
  activitySummary: {
    lastLoginAt: Date | null;
    lastActiveAt: Date | null;
    isOnlineNow: boolean;
    totalLogins: number;
    failedLogins: number;
    totalTimeSpentSec: number;
    avgSessionDurationSec: number;
    todayActiveSec: number;
    weekActiveSec: number;
    monthActiveSec: number;
    mostActiveModule: string | null;
    dailyActivity: { dateKey: string; activeSeconds: number; eventsCount: number }[];
  };
  loginHistory: {
    id: string;
    type: "LOGIN" | "SESSION";
    success: boolean;
    failureReason: string | null;
    deviceType: string | null;
    browser: string | null;
    os: string | null;
    ipAddress: string | null;
    loginAt: Date;
    lastActiveAt: Date | null;
    logoutAt: Date | null;
    activeSeconds: number;
    status: string;
  }[];
  learningActivity: {
    moduleBreakdown: { module: string; count: number; totalSec: number }[];
    recentEvents: {
      id: string;
      eventType: string;
      module: string;
      path: string | null;
      durationSec: number;
      createdAt: Date;
    }[];
  };
  lectureAnalytics: {
    totalWatchSec: number;
    lecturesStarted: number;
    lecturesCompleted: number;
    subjectBreakdown: { subject: string; watchedSec: number; count: number }[];
    recentWatches: {
      id: string;
      title: string;
      chapter: string;
      subject: string;
      watchedSec: number;
      durationSec: number | null;
      lastWatchedAt: Date;
    }[];
  };
  questionPractice: {
    quizzesAttempted: number;
    questionsAttempted: number;
    correctCount: number;
    wrongCount: number;
    accuracyPercent: number | null;
    totalPracticeSec: number;
    subjectBreakdown: { subject: string; attempted: number; correct: number; accuracy: number }[];
    recentQuizzes: {
      id: string;
      subject: string;
      topic: string | null;
      totalQuestions: number;
      correct: number;
      wrong: number;
      accuracy: number;
      timeTakenSec: number | null;
      createdAt: Date;
    }[];
  };
  atomicGuru: {
    conversationCount: number;
    totalMessages: number;
    userQuestionsCount: number;
    assistantRepliesCount: number;
    lastActiveAt: Date | null;
    recentPrompts: {
      id: string;
      content: string;
      createdAt: Date;
    }[];
  };
  doubtAnalytics: {
    totalAsked: number;
    resolved: number;
    open: number;
    avgResolutionMinutes: number | null;
    subjectBreakdown: { subject: string; total: number; resolved: number }[];
    recentDoubts: {
      id: string;
      subject: string;
      body: string;
      status: string;
      createdAt: Date;
      resolvedAt: Date | null;
    }[];
  };
}

export async function getStudentIntelligenceProfile(
  studentId: string,
  range: DateRangePreset = "last_30_days",
  customFrom?: string,
  customTo?: string
): Promise<StudentIntelligenceProfile | null> {
  const base = await getStudentCompleteProfile(studentId);
  if (!base) return null;

  const userId = base.student.userId;
  const now = new Date();
  const { from, to } = getDateRangeBounds(range, customFrom, customTo);
  const { start: todayStart, end: todayEnd } = getISTDayBounds(now);
  const { from: weekStart } = getDateRangeBounds("last_7_days");
  const { from: monthStart } = getDateRangeBounds("this_month");
  const activeThreshold = new Date(now.getTime() - 2 * 60 * 1000);

  const [
    userRow,
    loginEvents,
    sessions,
    allRangeSessions,
    activityEvents,
    videoWatches,
    quizAttempts,
    coachConversation,
    doubts,
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { lastLoginAt: true, lastActiveAt: true },
    }),
    prisma.loginEvent.findMany({
      where: { userId, loginAt: { gte: from, lte: to } },
      orderBy: { loginAt: "desc" },
      take: 50,
    }),
    prisma.userSession.findMany({
      where: { userId, startedAt: { gte: from, lte: to } },
      orderBy: { startedAt: "desc" },
      take: 40,
    }),
    prisma.userSession.findMany({
      where: { userId, startedAt: { gte: monthStart < weekStart ? monthStart : weekStart } },
      select: { startedAt: true, activeSeconds: true },
    }),
    prisma.userActivityEvent.findMany({
      where: { userId, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: "desc" },
      take: 250,
    }),
    prisma.videoWatch.findMany({
      where: { studentId, lastWatchedAt: { gte: from, lte: to } },
      orderBy: { lastWatchedAt: "desc" },
      take: 50,
      include: {
        lecture: {
          select: {
            title: true,
            chapter: {
              select: {
                title: true,
                subject: { select: { title: true } },
              },
            },
          },
        },
        batchSchedule: {
          select: {
            title: true,
            chapter: {
              select: {
                title: true,
                subject: { select: { title: true } },
              },
            },
          },
        },
      },
    }),
    prisma.quizAttempt.findMany({
      where: { userId, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.coachConversation.findUnique({
      where: { userId },
      include: {
        messages: {
          where: { createdAt: { gte: from, lte: to } },
          orderBy: { createdAt: "desc" },
          take: 60,
        },
      },
    }),
    prisma.doubt.findMany({
      where: { studentId, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        subject: true,
        body: true,
        status: true,
        createdAt: true,
        resolvedAt: true,
      },
    }),
  ]);

  const totalLogins = loginEvents.filter((e) => e.loginStatus === "SUCCESS").length;
  const failedLogins = loginEvents.filter((e) => e.loginStatus !== "SUCCESS").length;
  const totalTimeSpentSec = sessions.reduce((acc, s) => acc + (s.activeSeconds || 0), 0);
  const avgSessionDurationSec = sessions.length > 0 ? Math.round(totalTimeSpentSec / sessions.length) : 0;

  let todayActiveSec = 0;
  let weekActiveSec = 0;
  let monthActiveSec = 0;
  for (const s of allRangeSessions) {
    const sec = s.activeSeconds || 0;
    if (s.startedAt >= todayStart && s.startedAt <= todayEnd) todayActiveSec += sec;
    if (s.startedAt >= weekStart) weekActiveSec += sec;
    if (s.startedAt >= monthStart) monthActiveSec += sec;
  }

  // Daily activity for last 14 days in IST
  const dailyMap = new Map<string, { activeSeconds: number; eventsCount: number }>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    dailyMap.set(getISTDateKey(d), { activeSeconds: 0, eventsCount: 0 });
  }
  for (const s of sessions) {
    const key = getISTDateKey(s.startedAt);
    const cur = dailyMap.get(key);
    if (cur) cur.activeSeconds += s.activeSeconds || 0;
  }
  for (const ev of activityEvents) {
    const key = getISTDateKey(ev.createdAt);
    const cur = dailyMap.get(key);
    if (cur) cur.eventsCount += 1;
  }

  const moduleMap = new Map<string, { count: number; totalSec: number }>();
  for (const ev of activityEvents) {
    const mod = ev.module || "GENERAL";
    const cur = moduleMap.get(mod) || { count: 0, totalSec: 0 };
    cur.count += 1;
    cur.totalSec += ev.durationSec || 0;
    moduleMap.set(mod, cur);
  }
  const moduleBreakdown = Array.from(moduleMap.entries())
    .map(([module, val]) => ({ module, ...val }))
    .sort((a, b) => b.count - a.count);

  const mostActiveModule = moduleBreakdown[0]?.module ?? null;

  // Combine LoginEvents + UserSessions into unified loginHistory timeline
  const loginHistory: StudentIntelligenceProfile["loginHistory"] = [
    ...sessions.map((s) => {
      const info = (s.deviceInfo as { deviceCategory?: string; browser?: string; os?: string } | null) ?? {};
      return {
        id: s.id,
        type: "SESSION" as const,
        success: true,
        failureReason: null,
        deviceType: info.deviceCategory || null,
        browser: info.browser || null,
        os: info.os || null,
        ipAddress: null,
        loginAt: s.startedAt,
        lastActiveAt: s.lastActiveAt,
        logoutAt: s.endedAt,
        activeSeconds: s.activeSeconds,
        status: s.status,
      };
    }),
    ...loginEvents
      .filter((e) => e.loginStatus !== "SUCCESS")
      .map((e) => ({
        id: e.id,
        type: "LOGIN" as const,
        success: false,
        failureReason: e.failureReason,
        deviceType: e.deviceType,
        browser: e.browser,
        os: e.operatingSystem,
        ipAddress: e.ipAddress,
        loginAt: e.loginAt,
        lastActiveAt: null,
        logoutAt: null,
        activeSeconds: 0,
        status: e.loginStatus,
      })),
  ].sort((a, b) => b.loginAt.getTime() - a.loginAt.getTime());

  // Lecture watch analytics
  const subjectWatchMap = new Map<string, { watchedSec: number; count: number }>();
  const recentWatches = videoWatches.map((w) => {
    const subj =
      w.lecture?.chapter?.subject?.title ||
      w.batchSchedule?.chapter?.subject?.title ||
      "General";
    const chapter =
      w.lecture?.chapter?.title || w.batchSchedule?.chapter?.title || "Session";
    const title = w.lecture?.title || w.batchSchedule?.title || "Recorded Session";
    const cur = subjectWatchMap.get(subj) || { watchedSec: 0, count: 0 };
    cur.watchedSec += w.watchedSec || 0;
    cur.count += 1;
    subjectWatchMap.set(subj, cur);
    return {
      id: w.id,
      title,
      chapter,
      subject: subj,
      watchedSec: w.watchedSec,
      durationSec: w.durationSec,
      lastWatchedAt: w.lastWatchedAt,
    };
  });

  // Question practice analytics (strictly separated from Atomic Guru)
  const qSubjMap = new Map<string, { attempted: number; correct: number }>();
  let totalQAttempted = 0;
  let totalQCorrect = 0;
  let totalQWrong = 0;
  let totalPracticeSec = 0;
  for (const q of quizAttempts) {
    const attempted = q.correct + q.wrong;
    totalQAttempted += attempted;
    totalQCorrect += q.correct;
    totalQWrong += q.wrong;
    totalPracticeSec += q.timeTakenSec || 0;
    const cur = qSubjMap.get(q.subject) || { attempted: 0, correct: 0 };
    cur.attempted += attempted;
    cur.correct += q.correct;
    qSubjMap.set(q.subject, cur);
  }

  // Atomic Guru analytics (from CoachConversation / CoachMessage)
  const coachMessages = coachConversation?.messages || [];
  const userMsgs = coachMessages.filter((m) => m.role === "USER");
  const assistantMsgs = coachMessages.filter((m) => m.role === "ASSISTANT");

  // Doubt analytics
  const doubtSubjMap = new Map<string, { total: number; resolved: number }>();
  let resolvedCount = 0;
  let resolutionMinutesSum = 0;
  let resolutionSamples = 0;
  for (const d of doubts) {
    const subj = d.subject || "General";
    const cur = doubtSubjMap.get(subj) || { total: 0, resolved: 0 };
    cur.total += 1;
    if (d.status === "RESOLVED") {
      cur.resolved += 1;
      resolvedCount += 1;
      if (d.resolvedAt) {
        resolutionMinutesSum += Math.max(
          1,
          Math.round((d.resolvedAt.getTime() - d.createdAt.getTime()) / 60000)
        );
        resolutionSamples += 1;
      }
    }
    doubtSubjMap.set(subj, cur);
  }

  return {
    range,
    base,
    activitySummary: {
      lastLoginAt: userRow?.lastLoginAt ?? null,
      lastActiveAt: userRow?.lastActiveAt ?? null,
      isOnlineNow: Boolean(userRow?.lastActiveAt && userRow.lastActiveAt >= activeThreshold),
      totalLogins,
      failedLogins,
      totalTimeSpentSec,
      avgSessionDurationSec,
      todayActiveSec,
      weekActiveSec,
      monthActiveSec,
      mostActiveModule,
      dailyActivity: Array.from(dailyMap.entries()).map(([dateKey, v]) => ({
        dateKey,
        ...v,
      })),
    },
    loginHistory,
    learningActivity: {
      moduleBreakdown,
      recentEvents: activityEvents.slice(0, 40).map((ev) => ({
        id: ev.id,
        eventType: ev.eventType,
        module: ev.module,
        path: ev.action,
        durationSec: ev.durationSec ?? 0,
        createdAt: ev.createdAt,
      })),
    },
    lectureAnalytics: {
      totalWatchSec: videoWatches.reduce((acc, w) => acc + (w.watchedSec || 0), 0),
      lecturesStarted: videoWatches.length,
      lecturesCompleted: base.lectures.completedCount,
      subjectBreakdown: Array.from(subjectWatchMap.entries()).map(([subject, val]) => ({
        subject,
        ...val,
      })),
      recentWatches,
    },
    questionPractice: {
      quizzesAttempted: quizAttempts.length,
      questionsAttempted: totalQAttempted,
      correctCount: totalQCorrect,
      wrongCount: totalQWrong,
      accuracyPercent:
        totalQAttempted > 0 ? Math.round((totalQCorrect / totalQAttempted) * 100) : null,
      totalPracticeSec,
      subjectBreakdown: Array.from(qSubjMap.entries()).map(([subject, val]) => ({
        subject,
        attempted: val.attempted,
        correct: val.correct,
        accuracy: val.attempted > 0 ? Math.round((val.correct / val.attempted) * 100) : 0,
      })),
      recentQuizzes: quizAttempts.slice(0, 15).map((q) => ({
        id: q.id,
        subject: q.subject,
        topic: q.topic,
        totalQuestions: q.totalQuestions,
        correct: q.correct,
        wrong: q.wrong,
        accuracy: q.accuracy,
        timeTakenSec: q.timeTakenSec,
        createdAt: q.createdAt,
      })),
    },
    atomicGuru: {
      conversationCount: coachConversation ? 1 : base.atomicGuru.conversationCount,
      totalMessages: coachMessages.length,
      userQuestionsCount: userMsgs.length || base.atomicGuru.questionsAsked,
      assistantRepliesCount: assistantMsgs.length,
      lastActiveAt: coachConversation?.updatedAt || base.atomicGuru.lastActiveAt,
      recentPrompts: userMsgs.slice(0, 15).map((m) => ({
        id: m.id,
        content: m.content,
        createdAt: m.createdAt,
      })),
    },
    doubtAnalytics: {
      totalAsked: doubts.length,
      resolved: resolvedCount,
      open: doubts.length - resolvedCount,
      avgResolutionMinutes:
        resolutionSamples > 0 ? Math.round(resolutionMinutesSum / resolutionSamples) : null,
      subjectBreakdown: Array.from(doubtSubjMap.entries()).map(([subject, val]) => ({
        subject,
        ...val,
      })),
      recentDoubts: doubts.slice(0, 15).map((d) => ({
        id: d.id,
        subject: d.subject || "General",
        body: d.body,
        status: d.status,
        createdAt: d.createdAt,
        resolvedAt: d.resolvedAt,
      })),
    },
  };
}
