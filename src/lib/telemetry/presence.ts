import "server-only";
import { prisma } from "@/lib/db";

const IST_TZ = "Asia/Kolkata";

export function toISTDateKey(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: IST_TZ });
}

export function getISTStartOfDay(date: Date = new Date()): Date {
  const istDateStr = toISTDateKey(date);
  return new Date(`${istDateStr}T00:00:00+05:30`);
}

/**
 * Updates `User.lastActiveAt` on every real activity/heartbeat, and also
 * refreshes `User.lastLoginAt` if the user's previous `lastLoginAt` was on
 * an earlier IST calendar day (handling 30-day persistent sessions cleanly).
 */
export async function touchUserPresence(userId: string, now: Date = new Date()): Promise<void> {
  try {
    const existing = await prisma.user.findUnique({
      where: { id: userId },
      select: { lastLoginAt: true },
    });
    if (!existing) return;

    const todayKey = toISTDateKey(now);
    const prevLoginKey = existing.lastLoginAt ? toISTDateKey(existing.lastLoginAt) : null;
    const isNewDayLogin = !prevLoginKey || prevLoginKey !== todayKey;

    await prisma.user.update({
      where: { id: userId },
      data: {
        lastActiveAt: now,
        ...(isNewDayLogin ? { lastLoginAt: now } : {}),
      },
    });
  } catch {
    // Non-blocking presence update
  }
}
