import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

const MAX_GRACE_MS = 120 * 60 * 1000; // 2 hours max late-start grace after startsAt
const MIN_GRACE_MS = 30 * 60 * 1000;  // 30 mins minimum late-start grace after startsAt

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
 * Cleans up all BatchSchedule rows associated with a chapter before the chapter
 * is deleted so they never remain as orphaned active schedules.
 * - Unstarted SCHEDULED classes with no watch/session history are deleted.
 * - Live classes block non-forced deletion.
 * - Classes with historical recordings/watches are preserved as COMPLETED/CANCELLED.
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
      liveWhiteboardSession: { select: { actualStartedAt: true, livePhase: true } },
      _count: { select: { videoWatches: true } },
    },
  });

  const liveRow = linked.find(
    (s) => s.status === "LIVE" || s.liveWhiteboardSession?.livePhase === "LIVE"
  );
  if (liveRow && !options.force) {
    return { deletedCount: 0, cancelledCount: 0, liveConflictTitle: liveRow.title };
  }

  const toDeleteIds: string[] = [];
  const toCancelIds: string[] = [];

  for (const s of linked) {
    const hasHistory =
      Boolean(s.liveWhiteboardSession?.actualStartedAt) ||
      s._count.videoWatches > 0 ||
      s.status === "COMPLETED";

    if (!hasHistory && s.status === "SCHEDULED") {
      toDeleteIds.push(s.id);
    } else if (s.status === "SCHEDULED" || s.status === "LIVE") {
      toCancelIds.push(s.id);
    }
  }

  if (toDeleteIds.length > 0) {
    await db.batchSchedule.deleteMany({
      where: { id: { in: toDeleteIds } },
    });
  }

  if (toCancelIds.length > 0) {
    await db.batchSchedule.updateMany({
      where: { id: { in: toCancelIds } },
      data: {
        status: "CANCELLED",
        notes: "Chapter deleted",
      },
    });
  }

  return {
    deletedCount: toDeleteIds.length,
    cancelledCount: toCancelIds.length,
  };
}

/**
 * Transitions expired unstarted LIVE_CLASS schedules (past T + grace period)
 * to CANCELLED so they cannot remain active or be started days later.
 */
export async function expireOverdueSchedules(now: Date = new Date()): Promise<number> {
  const candidates = await prisma.batchSchedule.findMany({
    where: {
      type: "LIVE_CLASS",
      isTest: false,
      status: "SCHEDULED",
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
