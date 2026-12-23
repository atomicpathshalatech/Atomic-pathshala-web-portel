import { getPrisma } from "@/lib/ai-chat/prisma";
import { awardActivityXp } from "@/lib/gamification/xp-engine";
import {
  toISTDateKey,
  previousISTDateKey,
  recordAppOpenAttendance,
} from "@/lib/attendance/streak-engine";

const prisma = getPrisma();

export async function awardXp(
  userId: string,
  amount: number,
  options?: { sourceId?: string; activityName?: string; idempotencyKey?: string; metadata?: Record<string, any> }
) {
  if (amount <= 0) return;

  try {
    await prisma.userProfile.update({
      where: { userId },
      data: { xp: { increment: Math.round(amount) } },
    });
  } catch (err) {
    // User profile may not exist yet in test/seed environments
  }

  try {
    const student = await prisma.student.findUnique({ where: { userId }, select: { id: true } });
    if (student) {
      const activityName = options?.activityName || "CORRECT_ANSWER";
      const sourceEntityId = options?.sourceId || `quiz_${Date.now()}`;
      const idempotencyKey =
        options?.idempotencyKey ||
        (options?.sourceId ? `${activityName}:${options.sourceId}:${student.id}` : undefined);

      await awardActivityXp({
        studentId: student.id,
        activityName,
        sourceEntityId,
        idempotencyKey,
        payload: {
          userId,
          ...(options?.metadata || {}),
        },
        customXp: Math.round(amount),
      });
    }
  } catch (err) {
    console.warn("[ai-chat] student XP not awarded:", err);
  }
}

export async function registerDailyActivity(userId: string) {
  const now = new Date();
  const todayIST = toISTDateKey(now);
  const yesterdayIST = previousISTDateKey(todayIST);

  const profile = await prisma.userProfile.findUnique({ where: { userId } });
  if (profile) {
    const lastKey = profile.lastActiveDate ? toISTDateKey(profile.lastActiveDate) : null;
    if (lastKey !== todayIST) {
      const continuesStreak = lastKey === yesterdayIST;
      const nextStreak = continuesStreak ? profile.currentStreak + 1 : 1;
      const nextLongest = Math.max(profile.longestStreak, nextStreak);
      try {
        await prisma.userProfile.update({
          where: { userId },
          data: {
            currentStreak: nextStreak,
            longestStreak: nextLongest,
            lastActiveDate: now,
            xp: { increment: 5 },
          },
        });
      } catch (err) {
        console.warn("[ai-chat] userProfile daily update skipped:", err);
      }
    }
  }

  // Record authoritative student attendance & daily login XP in Asia/Kolkata
  try {
    const student = await prisma.student.findUnique({ where: { userId }, select: { id: true } });
    if (student) {
      await recordAppOpenAttendance({ studentId: student.id, occurredAt: now });
      await awardActivityXp({
        studentId: student.id,
        activityName: "DAILY_LOGIN",
        sourceEntityId: todayIST,
        idempotencyKey: `DAILY_LOGIN:${todayIST}:${student.id}`,
        payload: { userId, loginDate: todayIST },
      });
    }
  } catch (err) {
    console.warn("[ai-chat] daily login student XP award failed:", err);
  }
}

export function xpForQuizResult(scorePercent: number) {
  return 10 + Math.round(scorePercent * 0.5);
}
