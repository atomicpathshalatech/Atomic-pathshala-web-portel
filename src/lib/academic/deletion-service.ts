import "server-only";
import { prisma } from "@/lib/db";
import { cleanupSchedulesForChapter, expireOverdueSchedules } from "@/lib/schedule/orphan-cleanup";
import {
  cleanupUnreferencedChapterStorage,
  collectChapterStorageCandidates,
} from "@/lib/storage/chapter-cleanup";

export interface DeleteChapterResult {
  ok: boolean;
  status?: number;
  error?: string;
  chapterId: string;
  softDeleted: boolean;
  lecturesArchived: number;
  schedulesDeleted: number;
  schedulesCancelled: number;
}

/**
 * Centralized Academic Deletion Service.
 *
 * Soft-deletes a Chapter and all dependent Lectures across every subject
 * (Physics, Chemistry, Biology, Maths, etc.), removes unstarted future
 * BatchSchedules, cancels any in-flight schedules, and preserves historical
 * attendance, watch logs, and student test attempts.
 */
export async function softDeleteChapter(
  chapterId: string,
  actorUserId: string,
  options: { force?: boolean } = {}
): Promise<DeleteChapterResult> {
  const existing = await prisma.chapter.findUnique({
    where: { id: chapterId },
    include: {
      _count: { select: { lectures: true, dpps: true, tests: true } },
    },
  });

  if (!existing || existing.isDeleted) {
    return {
      ok: false,
      status: 404,
      error: "Chapter not found or already deleted.",
      chapterId,
      softDeleted: false,
      lecturesArchived: 0,
      schedulesDeleted: 0,
      schedulesCancelled: 0,
    };
  }

  if (!options.force) {
    const NON_DELETABLE_STATUSES = ["PUBLISHED", "SUBMITTED", "UNDER_REVIEW", "APPROVED"];
    if (NON_DELETABLE_STATUSES.includes(existing.status)) {
      return {
        ok: false,
        status: 409,
        error: `Cannot delete a chapter that is ${existing.status.replace(/_/g, " ").toLowerCase()}. Move it back to DRAFT/ARCHIVED or use force delete.`,
        chapterId,
        softDeleted: false,
        lecturesArchived: 0,
        schedulesDeleted: 0,
        schedulesCancelled: 0,
      };
    }
  }

  const now = new Date();
  const txRes = await prisma.$transaction(async (tx) => {
    const storageCandidates = await collectChapterStorageCandidates(chapterId, tx);

    const cleanup = await cleanupSchedulesForChapter(chapterId, {
      force: options.force,
      tx,
    });
    if (cleanup.liveConflictTitle) {
      return {
        conflict: cleanup.liveConflictTitle,
        lecturesArchived: 0,
        deletedCount: 0,
        cancelledCount: 0,
        storageCandidates: null,
      };
    }

    await tx.batchChapter.deleteMany({ where: { chapterId } });

    const lecRes = await tx.lecture.updateMany({
      where: { chapterId, isDeleted: false },
      data: {
        isDeleted: true,
        deletedAt: now,
        deletedById: actorUserId,
        status: "DRAFT",
      },
    });

    await tx.chapter.update({
      where: { id: chapterId },
      data: {
        isDeleted: true,
        deletedAt: now,
        deletedById: actorUserId,
        status: "ARCHIVED",
      },
    });

    return {
      conflict: null,
      lecturesArchived: lecRes.count,
      deletedCount: cleanup.deletedCount,
      cancelledCount: cleanup.cancelledCount,
      storageCandidates,
    };
  });

  if (txRes.conflict) {
    return {
      ok: false,
      status: 409,
      error: `"${txRes.conflict}" is live right now — end the class before deleting the chapter.`,
      chapterId,
      softDeleted: false,
      lecturesArchived: 0,
      schedulesDeleted: 0,
      schedulesCancelled: 0,
    };
  }

  if (txRes.storageCandidates) {
    await cleanupUnreferencedChapterStorage(txRes.storageCandidates, actorUserId).catch((err) =>
      console.error("[chapter_storage_cleanup_error]", err)
    );
  }

  await prisma.auditLog
    .create({
      data: {
        userId: actorUserId,
        action: options.force ? "CHAPTER_FORCE_SOFT_DELETED" : "CHAPTER_SOFT_DELETED",
        entityType: "Chapter",
        entityId: chapterId,
        metadata: {
          title: existing.title,
          previousStatus: existing.status,
          lecturesArchived: txRes.lecturesArchived,
          schedulesDeleted: txRes.deletedCount,
          schedulesCancelled: txRes.cancelledCount,
        },
      },
    })
    .catch((err) => console.error("[chapter_soft_delete_audit_error]", err));

  return {
    ok: true,
    chapterId,
    softDeleted: true,
    lecturesArchived: txRes.lecturesArchived,
    schedulesDeleted: txRes.deletedCount,
    schedulesCancelled: txRes.cancelledCount,
  };
}

export async function bulkDeleteChapters(
  chapterIds: string[],
  actorUserId: string,
  options: { force?: boolean } = {}
) {
  const results: DeleteChapterResult[] = [];
  for (const id of chapterIds) {
    results.push(await softDeleteChapter(id, actorUserId, options));
  }
  return results;
}

export async function restoreChapter(chapterId: string, actorUserId: string) {
  const existing = await prisma.chapter.findUnique({ where: { id: chapterId } });
  if (!existing) return { ok: false as const, status: 404, error: "Chapter not found." };
  if (!existing.isDeleted) return { ok: false as const, status: 400, error: "Chapter is not deleted." };

  const restored = await prisma.$transaction(async (tx) => {
    await tx.lecture.updateMany({
      where: { chapterId, isDeleted: true },
      data: { isDeleted: false, deletedAt: null, deletedById: null },
    });
    return tx.chapter.update({
      where: { id: chapterId },
      data: { isDeleted: false, deletedAt: null, deletedById: null, status: "DRAFT" },
    });
  });

  await prisma.auditLog
    .create({
      data: {
        userId: actorUserId,
        action: "CHAPTER_RESTORED",
        entityType: "Chapter",
        entityId: chapterId,
        metadata: { title: existing.title },
      },
    })
    .catch(() => {});

  return { ok: true as const, chapter: restored };
}

/**
 * Cleans up any legacy orphaned BatchSchedule rows left behind by earlier hard
 * deletions (e.g., deleted GOC 2 chapter/lecture leaving "goc 2 — Lecture 03"
 * in schedules with chapterId=null or lectureId=null) plus soft-deleted chapters.
 */
export async function cleanupLegacyOrphanedSchedules(): Promise<{
  deletedOrphans: number;
  expiredCount: number;
}> {
  const now = new Date();
  const expiredCount = await expireOverdueSchedules(now);

  // 1. Any BatchSchedule rows whose chapter or lecture is soft-deleted (or marked "Chapter deleted")
  const softDeletedLinked = await prisma.batchSchedule.findMany({
    where: {
      status: { not: "LIVE" },
      OR: [
        { notes: "Chapter deleted" },
        { chapter: { isDeleted: true } },
        { chapter: { deletedAt: { not: null } } },
        { lecture: { isDeleted: true } },
        { lecture: { deletedAt: { not: null } } },
      ],
    },
    select: {
      id: true,
    },
  });

  const idsToDelete = softDeletedLinked.map((s) => s.id);

  // 2. Legacy synced lecture-batch rows (created with id = `${lectureId}-${batchId}`)
  // whose lectureId became null because the Lecture/Chapter was hard-deleted earlier.
  const orphanedSynced = await prisma.batchSchedule.findMany({
    where: {
      status: { not: "LIVE" },
      lectureId: null,
      chapterId: null,
      id: { contains: "-" },
    },
    select: {
      id: true,
      batchId: true,
    },
  });

  for (const s of orphanedSynced) {
    if (s.id.endsWith(`-${s.batchId}`)) {
      idsToDelete.push(s.id);
    }
  }

  let deletedOrphans = 0;
  const uniqueIds = Array.from(new Set(idsToDelete));
  if (uniqueIds.length > 0) {
    const linkedTests = await prisma.test.findMany({
      where: { batchScheduleId: { in: uniqueIds } },
      select: { id: true },
    });
    if (linkedTests.length > 0) {
      await prisma.attempt.deleteMany({
        where: { testId: { in: linkedTests.map((t) => t.id) } },
      });
    }
    const res = await prisma.batchSchedule.deleteMany({
      where: { id: { in: uniqueIds } },
    });
    deletedOrphans = res.count;
  }

  return { deletedOrphans, expiredCount };
}
