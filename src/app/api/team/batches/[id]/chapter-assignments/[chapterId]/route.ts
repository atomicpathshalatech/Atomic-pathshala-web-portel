import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";

/**
 * Unassigns a chapter from a specific batch.
 * - Deletes only the BatchChapter association and unstarted/non-historical BatchSchedule
 *   rows for this (batchId, chapterId).
 * - Preserves historical BatchSchedules that have student Test.attempts, VideoWatch,
 *   or LiveSession attendance by detaching chapterId/lectureId so students can no
 *   longer access the removed chapter through this batch without corrupting analytics.
 * - Leaves the central Chapter, Lectures, DPPs, Tests, media, and all other batches
 *   completely untouched.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string; chapterId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.BATCH_UPDATE);

    const force = request.nextUrl.searchParams.get("force") === "1";
    const batchId = params.id;
    const chapterId = params.chapterId;

    const batchSchedules = await prisma.batchSchedule.findMany({
      where: { batchId, chapterId },
      select: {
        id: true,
        title: true,
        status: true,
        liveWhiteboardSession: { select: { id: true, livePhase: true } },
        _count: { select: { videoWatches: true, liveSessions: true } },
        test: { select: { id: true, _count: { select: { attempts: true } } } },
      },
    });

    const activeLive = batchSchedules.find(
      (s) => s.status === "LIVE" || s.liveWhiteboardSession?.livePhase === "LIVE"
    );
    if (activeLive && !force) {
      return apiError(
        `Class "${activeLive.title}" is currently LIVE in this batch. End the class or confirm force removal.`,
        409
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      await tx.batchChapter
        .delete({ where: { batchId_chapterId: { batchId, chapterId } } })
        .catch(() => null);

      const deletableIds: string[] = [];
      const preserveIds: string[] = [];

      for (const s of batchSchedules) {
        const hasHistory =
          s._count.videoWatches > 0 ||
          s._count.liveSessions > 0 ||
          (s.test?._count.attempts ?? 0) > 0;
        if (hasHistory) {
          preserveIds.push(s.id);
        } else {
          deletableIds.push(s.id);
        }
      }

      let schedulesDeleted = 0;
      if (deletableIds.length > 0) {
        const del = await tx.batchSchedule.deleteMany({
          where: { id: { in: deletableIds } },
        });
        schedulesDeleted = del.count;
      }

      let schedulesPreserved = 0;
      if (preserveIds.length > 0) {
        const upd = await tx.batchSchedule.updateMany({
          where: { id: { in: preserveIds } },
          data: {
            chapterId: null,
            lectureId: null,
          },
        });
        schedulesPreserved = upd.count;
      }

      return { schedulesDeleted, schedulesPreserved };
    });

    await prisma.auditLog
      .create({
        data: {
          userId: session.user.id,
          action: "CHAPTER_UNASSIGNED_FROM_BATCH",
          entityType: "BatchChapter",
          entityId: `${batchId}:${chapterId}`,
          metadata: {
            batchId,
            chapterId,
            force,
            schedulesDeleted: result.schedulesDeleted,
            schedulesPreserved: result.schedulesPreserved,
          },
        },
      })
      .catch(() => null);

    return apiSuccess({
      unassigned: true,
      schedulesDeleted: result.schedulesDeleted,
      schedulesPreserved: result.schedulesPreserved,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
