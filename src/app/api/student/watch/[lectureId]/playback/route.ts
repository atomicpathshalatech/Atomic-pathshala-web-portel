import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiError, apiSuccess, handleApiError } from "@/lib/api/response";
import { createPresignedDownloadUrl } from "@/lib/storage/r2-client";
import { reconcileRecordingStatus } from "@/lib/livekit/egress";
import { resolveBatchAccess } from "@/lib/batch/entitlement";

export const dynamic = "force-dynamic";

/**
 * Refreshes a signed playback URL for an authorized student watching a recorded
 * BatchSchedule or Lecture in AtomicVideoPlayer (e.g. when a 2h R2 presigned URL expires).
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: { lectureId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return apiError("Authentication required.", 401);
    }

    const targetId = params.lectureId;
    const schedule = await prisma.batchSchedule.findUnique({
      where: { id: targetId },
      include: {
        lecture: true,
        liveWhiteboardSession: true,
      },
    });

    if (schedule) {
      const access = await resolveBatchAccess(session.user.id, schedule.batchId);
      if (
        access.status !== "ACTIVE_ENROLLMENT" &&
        access.status !== "ACTIVE_SUBSCRIPTION" &&
        access.status !== "ADMIN_GRANTED"
      ) {
        return apiError("You do not have access to this class recording.", 403);
      }

      if (schedule.liveWhiteboardSession) {
        const updated = await reconcileRecordingStatus(schedule.liveWhiteboardSession);
        if (updated) {
          schedule.liveWhiteboardSession.recordingStatus = updated.recordingStatus;
          schedule.liveWhiteboardSession.recordingStorageKey = updated.recordingStorageKey;
        }
      }

      if (
        schedule.liveWhiteboardSession?.recordingStorageKey &&
        schedule.liveWhiteboardSession.recordingStatus === "READY"
      ) {
        const videoUrl = await createPresignedDownloadUrl({
          key: schedule.liveWhiteboardSession.recordingStorageKey,
          expiresInSeconds: 7200,
        });
        return apiSuccess({ videoUrl });
      }
      if (
        schedule.liveWhiteboardSession?.youtubeArchiveStatus === "COMPLETED" &&
        schedule.liveWhiteboardSession.youtubeArchiveVideoUrl
      ) {
        return apiSuccess({ videoUrl: schedule.liveWhiteboardSession.youtubeArchiveVideoUrl });
      }
      if (schedule.liveWhiteboardSession?.youtubeVideoId) {
        return apiSuccess({
          videoUrl: `https://www.youtube.com/watch?v=${schedule.liveWhiteboardSession.youtubeVideoId}`,
        });
      }
      if (schedule.youtubeUrl) return apiSuccess({ videoUrl: schedule.youtubeUrl });
      if (schedule.lecture?.videoUrl) return apiSuccess({ videoUrl: schedule.lecture.videoUrl });

      return apiError("Recording is not available yet.", 404);
    }

    const lecture = await prisma.lecture.findUnique({
      where: { id: targetId },
      include: {
        chapter: {
          include: { batchAssignments: { select: { batchId: true } } },
        },
        batchSchedules: {
          include: { liveWhiteboardSession: true },
        },
      },
    });

    if (!lecture || lecture.isDeleted || lecture.chapter.isDeleted) {
      return apiError("Lecture not found.", 404);
    }

    const candidateBatchIds = Array.from(
      new Set([
        ...lecture.chapter.batchAssignments.map((b) => b.batchId),
        ...lecture.batchSchedules.map((s) => s.batchId),
      ])
    );

    let allowed = false;
    for (const bid of candidateBatchIds) {
      const acc = await resolveBatchAccess(session.user.id, bid);
      if (
        acc.status === "ACTIVE_ENROLLMENT" ||
        acc.status === "ACTIVE_SUBSCRIPTION" ||
        acc.status === "ADMIN_GRANTED"
      ) {
        allowed = true;
        break;
      }
    }
    if (!allowed) {
      return apiError("You do not have access to this lecture.", 403);
    }

    for (const bs of lecture.batchSchedules) {
      const wb = bs.liveWhiteboardSession;
      if (wb?.recordingStatus === "READY" && wb.recordingStorageKey) {
        const videoUrl = await createPresignedDownloadUrl({
          key: wb.recordingStorageKey,
          expiresInSeconds: 7200,
        });
        return apiSuccess({ videoUrl });
      }
    }

    if (lecture.videoUrl) return apiSuccess({ videoUrl: lecture.videoUrl });
    return apiError("Video source is not available.", 404);
  } catch (error) {
    return handleApiError(error);
  }
}
