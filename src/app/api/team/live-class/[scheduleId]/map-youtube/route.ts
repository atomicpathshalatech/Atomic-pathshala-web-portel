import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { extractYouTubeVideoId } from "@/lib/live-class/youtube";
import { notifyLiveClassWentLive } from "@/lib/live-class/notify-students";
import { assertCanControlLiveClass } from "@/lib/live-class/ownership";
import { syncLiveSessionOnStart } from "@/lib/live-session/service";

export async function POST(
  request: NextRequest,
  { params }: { params: { scheduleId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHITEBOARD_ACCESS);

    const { scheduleId, teacher } = await assertCanControlLiveClass(session.user.id, params.scheduleId);
    if (!scheduleId || !teacher) return apiError("Scheduled class not found", 404);

    const schedule = await prisma.batchSchedule.findUnique({
      where: { id: scheduleId },
      include: { liveWhiteboardSession: true, lecture: true },
    });

    if (!schedule) return apiError("Scheduled class not found", 404);

    const body = await request.json().catch(() => ({}));
    const youtubeInput = body?.youtubeUrlOrId || body?.youtubeVideoId;
    if (!youtubeInput || typeof youtubeInput !== "string") {
      return apiError("Please provide a valid YouTube URL or Video ID.", 400);
    }

    const videoId = extractYouTubeVideoId(youtubeInput);
    if (!videoId) {
      return apiError("Could not extract a valid 11-character YouTube video ID.", 400);
    }

    const fullYouTubeUrl = `https://www.youtube.com/watch?v=${videoId}`;

    // MAIN_YOUTUBE: the video must really belong to the MAIN channel (checked
    // with MAIN's own read-only credentials), and the class only goes LIVE
    // once YouTube says the broadcast is live — an upcoming broadcast is
    // mapped but stays not-live. Anything else is EXTERNAL_YOUTUBE: stored
    // and played, with no ownership claim.
    const mainChannel = body?.youtubeChannel === "MAIN";
    if (mainChannel) {
      const { assertVideoBelongsToChannel } = await import("@/lib/youtube/client");
      const { describeYoutubeError, classifyYoutubeError } = await import("@/lib/youtube/errors");
      try {
        const info = await assertVideoBelongsToChannel("MAIN", videoId);
        if (info.liveBroadcastContent !== "live") {
          return apiError(
            info.liveBroadcastContent === "upcoming"
              ? "This MAIN-channel broadcast hasn't gone live on YouTube yet. Map it again once it is live."
              : "This MAIN-channel video is not a live broadcast.",
            409,
            { code: "MAIN_BROADCAST_NOT_LIVE" }
          );
        }
      } catch (err) {
        const kind = classifyYoutubeError(err);
        return apiError(
          kind === "CONFIG" || kind === "NOT_FOUND"
            ? "This video is not on the Atomic MAIN YouTube channel (or the MAIN channel isn't configured)."
            : describeYoutubeError(err),
          kind === "CONFIG" || kind === "NOT_FOUND" ? 400 : 502,
          { code: "MAIN_CHANNEL_VERIFICATION_FAILED" }
        );
      }
    }

    const now = new Date();

    // 1. Update WhiteboardSession & Schedule Status
    const [wbSession] = await Promise.all([
      prisma.whiteboardSession.upsert({
        where: { batchScheduleId: scheduleId },
        update: {
          status: "ACTIVE",
          livePhase: "LIVE",
          videoTransport: "YOUTUBE",
          youtubeVideoId: videoId,
          // A mapped video replaces any auto-created APP broadcast for this class.
          youtubeBroadcastId: null,
          youtubeStreamId: null,
          actualStartedAt: schedule.liveWhiteboardSession?.actualStartedAt || now,
          startedAt: schedule.liveWhiteboardSession?.startedAt || now,
        },
        create: {
          batchScheduleId: scheduleId,
          teacherId: schedule.teacherId || teacher.id,
          title: schedule.title,
          status: "ACTIVE",
          livePhase: "LIVE",
          videoTransport: "YOUTUBE",
          youtubeVideoId: videoId,
          actualStartedAt: now,
          startedAt: now,
          scheduledStart: schedule.startsAt,
          scheduledEnd: schedule.endsAt,
          pages: {
            create: {
              pageNumber: 1,
              objects: [],
            },
          },
        },
      }),
      prisma.batchSchedule.update({
        where: { id: scheduleId },
        data: { status: "LIVE" },
      }),
    ]);

    // 1.5. Lifecycle row: this occurrence is LIVE on MAIN_YOUTUBE / EXTERNAL_YOUTUBE.
    await syncLiveSessionOnStart({
      schedule,
      wbSession,
      teacherId: wbSession.teacherId,
      startedAt: wbSession.actualStartedAt ?? now,
      verifiedMainChannel: mainChannel,
    });

    // 2. Invalidate cache so polling students see live state immediately
    const { cache } = await import("@/lib/cache/redis");
    await cache.del(`wb:schedule:${scheduleId}`);

    // 3. If connected to a Lecture curriculum record, update videoUrl & status
    if (schedule.lectureId) {
      await prisma.lecture.update({
        where: { id: schedule.lectureId },
        data: {
          videoUrl: fullYouTubeUrl,
          status: "PUBLISHED",
        },
      }).catch((err) => console.warn("[map-youtube] Lecture update notice:", err));
    }

    // 4. Real-time broadcast — on BOTH the schedule channel (students who were
    // waiting before this session existed) and the session channel (students
    // who joined after). Firing only on the session channel was why a mapped
    // MAIN/second-channel class showed chat but no video for waiting students.
    try {
      await notifyLiveClassWentLive({
        scheduleId,
        whiteboardSessionId: wbSession.id,
        phase: "LIVE",
        videoTransport: "YOUTUBE",
        youtubeVideoId: videoId,
        actualStartedAt: now,
      });
    } catch (pushErr) {
      console.warn("[map-youtube] Pusher broadcast warning:", pushErr);
    }

    return apiSuccess({
      message: "YouTube live class mapped successfully.",
      videoId,
      youtubeUrl: fullYouTubeUrl,
      whiteboardSession: wbSession,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
