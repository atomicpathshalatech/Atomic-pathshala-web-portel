import "server-only";
import { Prisma, type AttendanceStatus, type LearningActivityCategory } from "@prisma/client";
import { prisma } from "@/lib/db";

export const ATTENDANCE_TIMEZONE = "Asia/Kolkata";

/**
 * Formats a Date into canonical YYYY-MM-DD in Asia/Kolkata (IST).
 */
export function toISTDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ATTENDANCE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Converts a YYYY-MM-DD key to a UTC midnight Date for backward-compatible
 * DateTime? fields (e.g. Student.lastActivityDate).
 */
export function istDateKeyToUtcMidnight(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

/**
 * Returns the exact UTC start/end Date bounds for a given IST calendar date.
 */
export function getISTDayBounds(dateKey: string): { start: Date; end: Date } {
  const start = new Date(`${dateKey}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

/**
 * Converts YYYY-MM-DD into a monotonic day integer for exact calendar arithmetic.
 */
export function dayNumberFromDateKey(dateKey: string): number {
  const parts = dateKey.split("-").map(Number);
  const y = parts[0] ?? 1970;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * Returns the previous IST calendar date key (YYYY-MM-DD).
 */
export function previousISTDateKey(dateKey: string): string {
  const parts = dateKey.split("-").map(Number);
  const y = parts[0] ?? 1970;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  return prev.toISOString().slice(0, 10);
}

export interface ComputedStreak {
  currentStreak: number;
  longestStreak: number;
  lastAttendanceDate: string | null;
  streakStartDate: string | null;
  totalPresentDays: number;
}

/**
 * Pure deterministic streak calculation from distinct PRESENT date keys (YYYY-MM-DD).
 */
export function computeStreaksFromDateKeys(
  dateKeys: Iterable<string>,
  todayIST: string = toISTDateKey(new Date())
): ComputedStreak {
  const sorted = Array.from(new Set(dateKeys)).filter(Boolean).sort();
  if (sorted.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      lastAttendanceDate: null,
      streakStartDate: null,
      totalPresentDays: 0,
    };
  }

  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prevKey = sorted[i - 1]!;
    const currKey = sorted[i]!;
    const prev = dayNumberFromDateKey(prevKey);
    const curr = dayNumberFromDateKey(currKey);
    if (curr - prev === 1) {
      run++;
      if (run > longest) longest = run;
    } else if (curr > prev) {
      run = 1;
    }
  }

  const lastKey = sorted[sorted.length - 1]!;
  const todayNum = dayNumberFromDateKey(todayIST);
  const lastNum = dayNumberFromDateKey(lastKey);

  // Active streak requires attendance today or yesterday in Asia/Kolkata.
  // If the student attended today or yesterday, walk backwards while consecutive.
  let current = 0;
  let streakStartDate: string | null = null;
  if (todayNum - lastNum <= 1) {
    current = 1;
    streakStartDate = lastKey;
    for (let i = sorted.length - 2; i >= 0; i--) {
      const nextKey = sorted[i + 1]!;
      const currKey = sorted[i]!;
      const curr = dayNumberFromDateKey(nextKey);
      const prev = dayNumberFromDateKey(currKey);
      if (curr - prev === 1) {
        current++;
        streakStartDate = currKey;
      } else {
        break;
      }
    }
  }

  return {
    currentStreak: current,
    longestStreak: longest,
    lastAttendanceDate: lastKey,
    streakStartDate,
    totalPresentDays: sorted.length,
  };
}

type DbClient = Prisma.TransactionClient | typeof prisma;

/**
 * Authoritative Centralized Streak Recalculation Engine.
 * Reads StudentAttendance (status = PRESENT) and updates Student & UserProfile caches.
 */
export async function recalculateStudentStreak(
  db: DbClient,
  studentId: string,
  options?: { now?: Date; preserveHigherLongest?: boolean }
): Promise<ComputedStreak & { preservedLongestStreak: number }> {
  const now = options?.now ?? new Date();
  const todayIST = toISTDateKey(now);
  const preserveHigherLongest = options?.preserveHigherLongest ?? true;

  const [student, presentRows] = await Promise.all([
    db.student.findUnique({
      where: { id: studentId },
      select: { id: true, userId: true, longestStreakDays: true },
    }),
    db.studentAttendance.findMany({
      where: { studentId, status: "PRESENT" },
      select: { attendanceDate: true, hasLearningActivity: true },
      orderBy: { attendanceDate: "asc" },
    }),
  ]);

  if (!student) {
    throw new Error(`Student ${studentId} not found`);
  }

  const computed = computeStreaksFromDateKeys(
    presentRows.map((r) => r.attendanceDate),
    todayIST
  );
  const preservedLongest = preserveHigherLongest
    ? Math.max(student.longestStreakDays, computed.longestStreak)
    : computed.longestStreak;
  const totalActiveDays = presentRows.filter((r) => r.hasLearningActivity).length;

  await db.student.update({
    where: { id: studentId },
    data: {
      currentStreakDays: computed.currentStreak,
      longestStreakDays: preservedLongest,
      lastAttendanceDate: computed.lastAttendanceDate,
      lastActivityDate: computed.lastAttendanceDate
        ? istDateKeyToUtcMidnight(computed.lastAttendanceDate)
        : null,
      streakStartDate: computed.streakStartDate,
      totalPresentDays: computed.totalPresentDays,
      totalActiveDays,
      lastStreakRecalculatedAt: now,
    },
  });

  // Keep optional AI-Chat UserProfile cache synchronized if it exists
  await db.userProfile
    .updateMany({
      where: { userId: student.userId },
      data: {
        currentStreak: computed.currentStreak,
        longestStreak: preservedLongest,
        lastActiveDate: computed.lastAttendanceDate
          ? istDateKeyToUtcMidnight(computed.lastAttendanceDate)
          : null,
      },
    })
    .catch(() => {});

  return {
    ...computed,
    preservedLongestStreak: preservedLongest,
  };
}

export interface RecordAppOpenParams {
  studentId: string;
  deviceType?: string | null;
  incrementSession?: boolean;
  activeSecondsDelta?: number;
  occurredAt?: Date;
}

/**
 * Primary Attendance Rule:
 * Whenever an authenticated student opens the Atomic Pathshala app,
 * atomically record/update today's PRESENT attendance in Asia/Kolkata and update streak.
 */
export async function recordAppOpenAttendance(params: RecordAppOpenParams) {
  const now = params.occurredAt ?? new Date();
  const attendanceDate = toISTDateKey(now);
  const deviceType = params.deviceType?.trim() || null;
  const incrementSession = params.incrementSession ?? false;
  const activeSecondsDelta = Math.max(0, Math.min(3600, Math.floor(params.activeSecondsDelta ?? 0)));

  const txResult = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.studentAttendance.findUnique({
        where: { studentId_attendanceDate: { studentId: params.studentId, attendanceDate } },
      });

      let attendance;
      if (!existing) {
        attendance = await tx.studentAttendance.create({
          data: {
            studentId: params.studentId,
            attendanceDate,
            status: "PRESENT",
            source: "APP_OPEN",
            firstAppOpenAt: now,
            lastActivityAt: now,
            sessionCount: 1,
            totalActiveSeconds: activeSecondsDelta,
            deviceTypes: deviceType ? [deviceType] : [],
          },
        });
      } else {
        const nextDevices =
          deviceType && !existing.deviceTypes.includes(deviceType)
            ? [...existing.deviceTypes, deviceType]
            : existing.deviceTypes;

        attendance = await tx.studentAttendance.update({
          where: { id: existing.id },
          data: {
            status: "PRESENT",
            firstAppOpenAt: existing.firstAppOpenAt ?? now,
            lastActivityAt: now,
            sessionCount: incrementSession ? { increment: 1 } : Math.max(1, existing.sessionCount),
            totalActiveSeconds: activeSecondsDelta > 0 ? { increment: activeSecondsDelta } : undefined,
            deviceTypes: nextDevices,
          },
        });
      }

      const streak = await recalculateStudentStreak(tx, params.studentId, { now });
      return { attendance, streak, created: !existing };
    },
    { timeout: 10000 }
  );

  // Award DAILY_LOGIN XP (10 XP, ONCE_PER_DAY) and WEEKLY_STUDY_STREAK XP (50 XP, ONCE_PER_WEEK)
  if (txResult.created) {
    try {
      const { awardActivityXp } = await import("@/lib/gamification/xp-engine");
      await awardActivityXp({
        studentId: params.studentId,
        activityName: "DAILY_LOGIN",
        sourceEntityId: attendanceDate,
        idempotencyKey: `DAILY_LOGIN:${attendanceDate}:${params.studentId}`,
        payload: { attendanceDate, source: "APP_OPEN" },
      });
      if (txResult.streak.currentStreak > 0 && txResult.streak.currentStreak % 7 === 0) {
        await awardActivityXp({
          studentId: params.studentId,
          activityName: "WEEKLY_STUDY_STREAK",
          sourceEntityId: attendanceDate,
          idempotencyKey: `WEEKLY_STUDY_STREAK:${attendanceDate}:${params.studentId}`,
          payload: { streakDays: txResult.streak.currentStreak },
        });
      }
    } catch (err) {
      console.error("[app_open_xp_award_error]", err);
    }
  }

  return txResult;
}

export interface RecordLearningActivityParams {
  studentId: string;
  category: LearningActivityCategory;
  action: string;
  title?: string | null;
  subject?: string | null;
  chapter?: string | null;
  topic?: string | null;
  teacherName?: string | null;
  sourceEntityType?: string | null;
  sourceEntityId?: string | null;
  idempotencyKey?: string | null;
  durationSeconds?: number;
  incrementDuration?: boolean;
  progressPercent?: number | null;
  questionsAttempted?: number;
  correctAnswers?: number;
  incorrectAnswers?: number;
  skippedQuestions?: number;
  score?: number | null;
  maxScore?: number | null;
  accuracyPercent?: number | null;
  isCompleted?: boolean;
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
}

/**
 * Records a normalized daily learning activity event and ensures the student
 * receives PRESENT attendance + updated streak for that Asia/Kolkata date.
 * Idempotent when idempotencyKey is provided.
 */
export async function recordLearningActivity(params: RecordLearningActivityParams) {
  const now = params.occurredAt ?? new Date();
  const attendanceDate = toISTDateKey(now);
  const durationSeconds = Math.max(0, Math.floor(params.durationSeconds ?? 0));
  const questionsAttempted = Math.max(0, Math.floor(params.questionsAttempted ?? 0));
  const correctAnswers = Math.max(0, Math.floor(params.correctAnswers ?? 0));
  const incorrectAnswers = Math.max(0, Math.floor(params.incorrectAnswers ?? 0));
  const skippedQuestions = Math.max(0, Math.floor(params.skippedQuestions ?? 0));

  const txResult = await prisma.$transaction(
    async (tx) => {
      let event;
      let isNewEvent = false;

      if (params.idempotencyKey) {
        const existingEvent = await tx.studentLearningEvent.findUnique({
          where: { idempotencyKey: params.idempotencyKey },
        });

        if (existingEvent) {
          event = await tx.studentLearningEvent.update({
            where: { id: existingEvent.id },
            data: {
              action: params.action,
              title: params.title ?? existingEvent.title,
              subject: params.subject ?? existingEvent.subject,
              chapter: params.chapter ?? existingEvent.chapter,
              topic: params.topic ?? existingEvent.topic,
              teacherName: params.teacherName ?? existingEvent.teacherName,
              durationSeconds: params.incrementDuration
                ? existingEvent.durationSeconds + durationSeconds
                : Math.max(existingEvent.durationSeconds, durationSeconds),
              progressPercent:
                params.progressPercent !== undefined && params.progressPercent !== null
                  ? Math.max(existingEvent.progressPercent ?? 0, params.progressPercent)
                  : existingEvent.progressPercent,
              questionsAttempted: Math.max(existingEvent.questionsAttempted, questionsAttempted),
              correctAnswers: Math.max(existingEvent.correctAnswers, correctAnswers),
              incorrectAnswers: Math.max(existingEvent.incorrectAnswers, incorrectAnswers),
              skippedQuestions: Math.max(existingEvent.skippedQuestions, skippedQuestions),
              score: params.score !== undefined ? params.score : existingEvent.score,
              maxScore: params.maxScore !== undefined ? params.maxScore : existingEvent.maxScore,
              accuracyPercent:
                params.accuracyPercent !== undefined ? params.accuracyPercent : existingEvent.accuracyPercent,
              isCompleted: existingEvent.isCompleted || Boolean(params.isCompleted),
              metadata: (params.metadata as Prisma.InputJsonValue) ?? existingEvent.metadata ?? undefined,
              occurredAt: now,
            },
          });
        } else {
          isNewEvent = true;
          event = await tx.studentLearningEvent.create({
            data: {
              studentId: params.studentId,
              attendanceDate,
              category: params.category,
              action: params.action,
              title: params.title ?? null,
              subject: params.subject ?? null,
              chapter: params.chapter ?? null,
              topic: params.topic ?? null,
              teacherName: params.teacherName ?? null,
              sourceEntityType: params.sourceEntityType ?? null,
              sourceEntityId: params.sourceEntityId ?? null,
              idempotencyKey: params.idempotencyKey,
              durationSeconds,
              progressPercent: params.progressPercent ?? null,
              questionsAttempted,
              correctAnswers,
              incorrectAnswers,
              skippedQuestions,
              score: params.score ?? null,
              maxScore: params.maxScore ?? null,
              accuracyPercent: params.accuracyPercent ?? null,
              isCompleted: Boolean(params.isCompleted),
              metadata: (params.metadata as Prisma.InputJsonValue) ?? undefined,
              occurredAt: now,
            },
          });
        }
      } else {
        isNewEvent = true;
        event = await tx.studentLearningEvent.create({
          data: {
            studentId: params.studentId,
            attendanceDate,
            category: params.category,
            action: params.action,
            title: params.title ?? null,
            subject: params.subject ?? null,
            chapter: params.chapter ?? null,
            topic: params.topic ?? null,
            teacherName: params.teacherName ?? null,
            sourceEntityType: params.sourceEntityType ?? null,
            sourceEntityId: params.sourceEntityId ?? null,
            durationSeconds,
            progressPercent: params.progressPercent ?? null,
            questionsAttempted,
            correctAnswers,
            incorrectAnswers,
            skippedQuestions,
            score: params.score ?? null,
            maxScore: params.maxScore ?? null,
            accuracyPercent: params.accuracyPercent ?? null,
            isCompleted: Boolean(params.isCompleted),
            metadata: (params.metadata as Prisma.InputJsonValue) ?? undefined,
            occurredAt: now,
          },
        });
      }

      const isLearningCategory = params.category !== "APP_OPEN";
      const existingAtt = await tx.studentAttendance.findUnique({
        where: { studentId_attendanceDate: { studentId: params.studentId, attendanceDate } },
      });

      if (!existingAtt) {
        await tx.studentAttendance.create({
          data: {
            studentId: params.studentId,
            attendanceDate,
            status: "PRESENT",
            source: isLearningCategory ? "ACTIVITY" : "APP_OPEN",
            firstAppOpenAt: now,
            lastActivityAt: now,
            sessionCount: 1,
            activityCount: isLearningCategory ? 1 : 0,
            hasLearningActivity: isLearningCategory,
          },
        });
      } else {
        await tx.studentAttendance.update({
          where: { id: existingAtt.id },
          data: {
            status: "PRESENT",
            firstAppOpenAt: existingAtt.firstAppOpenAt ?? now,
            lastActivityAt: now,
            activityCount: isNewEvent && isLearningCategory ? { increment: 1 } : undefined,
            hasLearningActivity: existingAtt.hasLearningActivity || isLearningCategory,
          },
        });
      }

      const streak = await recalculateStudentStreak(tx, params.studentId, { now });
      return { event, streak, isNewEvent };
    },
    { timeout: 10000 }
  );

  // Award DAILY_STUDY_STREAK (15 XP, ONCE_PER_DAY) on first learning activity of the IST day
  if (params.category !== "APP_OPEN") {
    try {
      const { awardActivityXp } = await import("@/lib/gamification/xp-engine");
      await awardActivityXp({
        studentId: params.studentId,
        activityName: "DAILY_STUDY_STREAK",
        sourceEntityId: attendanceDate,
        idempotencyKey: `DAILY_STUDY_STREAK:${attendanceDate}:${params.studentId}`,
        payload: { attendanceDate, category: params.category },
      });
    } catch (err) {
      console.error("[daily_study_streak_xp_error]", err);
    }
  }

  return txResult;
}

/**
 * Admin manual attendance correction with mandatory audit log & streak recalculation.
 */
export async function applyAdminAttendanceCorrection(params: {
  studentId: string;
  attendanceDate: string;
  newStatus: AttendanceStatus;
  adminId: string;
  reason: string;
}) {
  const now = new Date();
  return prisma.$transaction(
    async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: params.studentId },
        select: { id: true, currentStreakDays: true },
      });
      if (!student) throw new Error("Student not found");

      const existing = await tx.studentAttendance.findUnique({
        where: {
          studentId_attendanceDate: {
            studentId: params.studentId,
            attendanceDate: params.attendanceDate,
          },
        },
      });

      const previousStatus = existing?.status ?? null;

      await tx.studentAttendance.upsert({
        where: {
          studentId_attendanceDate: {
            studentId: params.studentId,
            attendanceDate: params.attendanceDate,
          },
        },
        create: {
          studentId: params.studentId,
          attendanceDate: params.attendanceDate,
          status: params.newStatus,
          source: "ADMIN_CORRECTION",
        },
        update: {
          status: params.newStatus,
          source: "ADMIN_CORRECTION",
        },
      });

      const streak = await recalculateStudentStreak(tx, params.studentId, {
        now,
        preserveHigherLongest: false,
      });

      const audit = await tx.attendanceCorrectionAudit.create({
        data: {
          studentId: params.studentId,
          attendanceDate: params.attendanceDate,
          previousStatus,
          newStatus: params.newStatus,
          adminId: params.adminId,
          actorType: "ADMIN",
          reason: params.reason.trim(),
          previousStreak: student.currentStreakDays,
          newStreak: streak.currentStreak,
        },
      });

      return { audit, streak };
    },
    { timeout: 10000 }
  );
}
