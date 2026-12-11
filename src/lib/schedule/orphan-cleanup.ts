import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

const MAX_GRACE_MS = 120 * 60 * 1000; // 2 hours max late-start grace after startsAt
const MIN_GRACE_MS = 30 * 60 * 1000;  // 30 mins minimum late-start grace after startsAt

/** Reusable query filters ensuring soft-deleted chapters/lectures and orphaned schedules never surface. */
export const ACTIVE_CHAPTER_WHERE: Prisma.ChapterWhereInput = {
  isDeleted: false,
  deletedAt: null,
};

export const ACTIVE_LECTURE_WHERE: Prisma.LectureWhereInput = {
  isDeleted: false,
  deletedAt: null,
  chapter: ACTIVE_CHAPTER_WHERE,
};

export const NON_ORPHAN_SCHEDULE_WHERE: Prisma.BatchScheduleWhereInput = {
  AND: [
    // Exclude only rows explicitly tombstoned with notes = "Chapter deleted".
    // This MUST keep rows where notes IS NULL (the normal case): a bare
    // `NOT: { notes: "Chapter deleted" }` compiles to `NOT(notes = '...')`,
    // which is NULL — and therefore false — for every notes IS NULL row, so
    // it silently hid all normally-conducted classes from every schedule,
    // batch-home and team listing. Spell out the null case so they survive.
    { OR: [{ notes: null }, { notes: { not: "Chapter deleted" } }] },
    { OR: [{ chapterId: null }, { chapter: ACTIVE_CHAPTER_WHERE }] },
    {
      OR: [
        { lectureId: null },
        { lecture: { isDeleted: false, deletedAt: null, chapter: ACTIVE_CHAPTER_WHERE } },
      ],
    },
  ],
};

/**
 * Computes the authoritative late-start expiration cutoff for an unstarted class.
 * Matches `getScheduleWindowDates` in `src/lib/schedule/access-rules.ts`.
 */
export function computeClassGraceEndMs(startsAt: Date, endsAt: Date): number {
  const startMs = startsAt.getTime();
  const endMs = endsAt.getTime();
  return Math.min(Math.max(endMs, startMs + MIN_GRACE_MS), startMs + MAX_GRACE_MS);
}

/**
 * Cleans up ALL BatchSchedule rows associated with a chapter before the chapter
 * is deleted (hard or soft) so they never remain as orphaned schedules in any
 * batch timetable, lecture list, or student/teacher feed.
 * - Live classes block non-forced deletion.
 * - Clears any Test Attempt records on tests linked to those schedules first
 *   (Attempt.testId is Restrict), then deletes all linked BatchSchedule rows.
 */
export async function cleanupSchedulesForChapter(
  chapterId: string,
  options: { force?: boolean; tx?: Prisma.TransactionClient } = {}
): Promise<{ deletedCount: number; cancelledCount: number; liveConflictTitle?: string }> {
  const db = options.tx ?? prisma;

  const linked = await db.batchSchedule.findMany({
    where: {
      OR: [{ chapterId }, { lecture: { chapterId } }],
    },
    select: {
      id: true,
      title: true,
      status: true,
      liveWhiteboardSession: {
        select: { id: true, actualStartedAt: true, livePhase: true, youtubeBroadcastId: true },
      },
    },
  });

  if (linked.length === 0) {
    return { deletedCount: 0, cancelledCount: 0 };
  }

  const liveRow = linked.find(
    (s) => s.status === "LIVE" || s.liveWhiteboardSession?.livePhase === "LIVE"
  );
  if (liveRow && !options.force) {
    return { deletedCount: 0, cancelledCount: 0, liveConflictTitle: liveRow.title };
  }

  const allIds = linked.map((s) => s.id);

  // Preserve Attempt rows on any Test hanging off these schedules (Attempt.testId is Restrict):
  // detach Tests that have student Attempts instead of deleting historical Attempts.
  const linkedTestsWithAttempts = await db.test.findMany({
    where: { batchScheduleId: { in: allIds }, attempts: { some: {} } },
    select: { id: true },
  });
  if (linkedTestsWithAttempts.length > 0) {
    await db.test.updateMany({
      where: { id: { in: linkedTestsWithAttempts.map((t) => t.id) } },
      data: {
        batchScheduleId: null,
        chapterId: null,
        archived: true,
      },
    });
  }

  // Cancel any open YouTube broadcasts (best-effort, non-blocking)
  for (const s of linked) {
    if (s.liveWhiteboardSession?.youtubeBroadcastId) {
      import("@/lib/live-class/youtube-broadcast")
        .then(({ cancelYoutubeBroadcastForWhiteboard }) =>
          cancelYoutubeBroadcastForWhiteboard(s.liveWhiteboardSession!.id)
        )
        .catch(() => null);
    }
  }

  const deleted = await db.batchSchedule.deleteMany({
    where: { id: { in: allIds } },
  });

  // Cancel any pending scheduled notifications (best-effort)
  import("@/lib/notifications/scheduler")
    .then(async ({ cancelScheduledNotifications }) => {
      const { NotificationType } = await import("@/lib/notifications/types");
      for (const id of allIds) {
        await cancelScheduledNotifications(NotificationType.CLASS_REMINDER_15_MIN, id);
        await cancelScheduledNotifications(NotificationType.CLASS_STARTED, id);
      }
    })
    .catch(() => null);

  return {
    deletedCount: deleted.count,
    cancelledCount: 0,
  };
}

/**
 * Transitions expired unstarted LIVE_CLASS schedules (past T + grace period)
 * to CANCELLED so they cannot remain active or be started days later.
 * Recorded lectures (classMode = "RECORDED", recordedMedia, or pre-linked
 * youtubeUrl recordings) are NEVER expired/cancelled as missed live classes.
 * Also self-heals any recorded schedules that were previously mis-marked
 * as "Expired: ..." CANCELLED.
 */
export async function expireOverdueSchedules(now: Date = new Date()): Promise<number> {
  // Self-heal any recorded lectures previously marked Expired/Cancelled
  const misCancelledRecorded = await prisma.batchSchedule.findMany({
    where: {
      status: "CANCELLED",
      OR: [
        { classMode: "RECORDED" },
        { lecture: { recordedMedia: { isNot: null } } },
      ],
      notes: { startsWith: "Expired:" },
    },
    select: { id: true, endsAt: true },
    take: 500,
  });

  if (misCancelledRecorded.length > 0) {
    const completedIds = misCancelledRecorded.filter((s) => s.endsAt <= now).map((s) => s.id);
    const scheduledIds = misCancelledRecorded.filter((s) => s.endsAt > now).map((s) => s.id);
    if (completedIds.length > 0) {
      await prisma.batchSchedule.updateMany({
        where: { id: { in: completedIds } },
        data: { status: "COMPLETED", notes: "Recorded lecture — plays live at this time." },
      });
    }
    if (scheduledIds.length > 0) {
      await prisma.batchSchedule.updateMany({
        where: { id: { in: scheduledIds } },
        data: { status: "SCHEDULED", notes: "Recorded lecture — plays live at this time." },
      });
    }
  }

  const candidates = await prisma.batchSchedule.findMany({
    where: {
      type: "LIVE_CLASS",
      isTest: false,
      status: "SCHEDULED",
      OR: [{ classMode: null }, { classMode: { not: "RECORDED" } }],
      youtubeUrl: null,
      NOT: { lecture: { recordedMedia: { isNot: null } } },
      startsAt: { lt: new Date(now.getTime() - MIN_GRACE_MS) },
    },
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      liveWhiteboardSession: { select: { livePhase: true, actualStartedAt: true } },
    },
    take: 500,
  });

  const nowMs = now.getTime();
  const expiredIds = candidates
    .filter((s) => {
      if (s.liveWhiteboardSession?.livePhase === "LIVE" || s.liveWhiteboardSession?.actualStartedAt) {
        return false;
      }
      return nowMs > computeClassGraceEndMs(s.startsAt, s.endsAt);
    })
    .map((s) => s.id);

  if (expiredIds.length === 0) return 0;

  const res = await prisma.batchSchedule.updateMany({
    where: { id: { in: expiredIds }, status: "SCHEDULED" },
    data: {
      status: "CANCELLED",
      notes: "Expired: class was not started within the scheduled window.",
    },
  });

  return res.count;
}
