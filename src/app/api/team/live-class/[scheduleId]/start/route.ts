import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { assertCanControlLiveClass } from "@/lib/live-class/ownership";
import { syncLiveSessionOnStart } from "@/lib/live-session/service";
import { announceClassLive } from "@/lib/live-session/announce";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { checkYouTubeEmbeddable } from "@/lib/youtube/video-link";
import { canTeacherStartClass } from "@/lib/schedule/access-rules";
import { extractYouTubeVideoId } from "@/lib/live-class/youtube";
import { issueStageToken, stageUrl } from "@/lib/live-class/stage-session";
import { YOUTUBE_OAUTH_PRODUCTION_URL } from "@/lib/youtube/oauth-config";
import { appYoutubeAvailable, pickVideoTransport } from "@/lib/live-session/delivery-options";

export async function POST(
  request: NextRequest,
  { params }: { params: { scheduleId: string } }
) {
  try {
    const body = await request.json().catch(() => ({}));

    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.WHITEBOARD_ACCESS);

    let schedule = await prisma.batchSchedule.findUnique({
      where: { id: params.scheduleId },
      include: {
        liveWhiteboardSession: true,
        lecture: { select: { id: true, recordedMedia: { select: { id: true } } } },
      },
    });

    if (!schedule) {
      const lecture = await prisma.lecture.findUnique({
        where: { id: params.scheduleId },
        include: { chapter: true, teacher: true },
      });
      if (lecture) {
        schedule = await prisma.batchSchedule.findFirst({
          where: { OR: [{ id: lecture.id }, { lectureId: lecture.id }] },
          include: {
            liveWhiteboardSession: true,
            lecture: { select: { id: true, recordedMedia: { select: { id: true } } } },
          },
        });
      }
    }

    if (!schedule) return apiError("Scheduled class not found", 404);
    if (schedule.classMode === "RECORDED" || Boolean(schedule.lecture?.recordedMedia)) {
      return apiError(
        "Recorded lectures cannot be started as live classes. Use Watch / Play Recording instead.",
        400,
        { code: "RECORDED_CLASS_NOT_STARTABLE" }
      );
    }
    if (schedule.type !== "LIVE_CLASS") {
      return apiError("Only Live Class sessions can be transitioned to LIVE.", 400);
    }

    // App class = this class's own unlisted YouTube stream. The LiveKit room
    // is only a fallback while App YouTube isn't set up on this server (see
    // src/lib/live-session/delivery-options.ts).
    const requestedTransport = pickVideoTransport(
      body?.videoTransport,
      schedule.liveWhiteboardSession?.videoTransport,
      await appYoutubeAvailable().catch(() => false)
    );

    // WhiteboardSession is @unique on batchScheduleId - a rescheduled or
    // re-run class NEVER gets a new row, it's the same row reused across
    // every occurrence. Any livePhase other than LIVE reaching this point
    // with actualStartedAt set means a previous occurrence genuinely ran and
    // ended (a merely prepared, never-live session has no actualStartedAt -
    // see the "Prepare Slides" note further down).
    const existingSession = schedule.liveWhiteboardSession;
    const isNewOccurrence =
      Boolean(existingSession) &&
      existingSession!.livePhase !== "LIVE" &&
      Boolean(existingSession!.actualStartedAt);

    // A new occurrence must never inherit the previous run's YouTube video —
    // only an id sent with THIS request counts. (Falling back to the stored
    // id used to put students of a re-run class onto the old, finished
    // broadcast.)
    const bodyYouTubeId = body?.youtubeVideoId ? extractYouTubeVideoId(String(body.youtubeVideoId)) : null;
    // The YouTube stream saved on the schedule before class (by whoever
    // manages the schedule; or on another batch's class of the same lecture)
    // — the teacher only presses Start and is not asked for the link again.
    const { scheduledLiveYouTubeId } = await import("@/lib/live-class/class-youtube-link");
    const scheduledYouTubeId = await scheduledLiveYouTubeId(schedule);
    const requestedYouTubeId = bodyYouTubeId ?? scheduledYouTubeId ?? (isNewOccurrence ? null : existingSession?.youtubeVideoId ?? null);

    // Public class: the stream the team scheduled on YouTube themselves. Its
    // stream key (from YouTube Studio) lets the Teacher app send the class to
    // it with the same Start button. Stored sealed, like the pool keys.
    const manualStreamKey = typeof body?.youtubeStreamKey === "string" ? body.youtubeStreamKey.trim() : "";
    if (manualStreamKey && !/^[A-Za-z0-9_-]{8,200}$/.test(manualStreamKey)) {
      return apiError("That doesn't look like a YouTube stream key. Copy it from YouTube Studio → Go live → Stream key.", 400, { code: "BAD_STREAM_KEY" });
    }
    const manualIngestUrl =
      typeof body?.youtubeIngestUrl === "string" && /^rtmps?:\/\/[^\s]{4,300}$/i.test(body.youtubeIngestUrl.trim())
        ? body.youtubeIngestUrl.trim()
        : null;

    const now = new Date();

    // 1. Authoritative Server Time Validation (T-15 onwards)
    // Never auto-cancel a SCHEDULED class just because a teacher clicked Start
    // past the nominal grace window; only block if the class was explicitly
    // cancelled/completed in the DB or if it's still too early (< T-15).
    const evaluation = canTeacherStartClass(schedule, now);
    if (!evaluation.allowed) {
      const onlyExpiredGrace =
        evaluation.isCancelled &&
        schedule.status === "SCHEDULED" &&
        now.getTime() >= evaluation.opensAt.getTime();
      if (!onlyExpiredGrace) {
        return apiError(
          evaluation.reason || "Start Class is not available yet. Classes can be started from 15 minutes before scheduled start time.",
          403,
          {
            code: evaluation.code || "START_TOO_EARLY",
            details: {
              opensAt: evaluation.opensAt.toISOString(),
              startOpensAt: evaluation.startOpensAt.toISOString(),
              secondsUntilStartOpens: evaluation.secondsUntilStartOpens,
              serverTime: now.toISOString(),
            },
          }
        );
      }
      console.warn("[live_class_start_past_grace]", {
        scheduleId: schedule.id,
        startsAt: schedule.startsAt,
        now: now.toISOString(),
      });
    }

    // 2. Authoritative Teacher Authorization — the schedule's assigned
    // teacher or a LIVE_CLASS_ADMIN (see src/lib/live-class/ownership.ts).
    const { teacher } = await assertCanControlLiveClass(session.user.id, schedule.id);
    if (!teacher) return apiError("Teacher profile could not be resolved.", 403);

    // 3. Duplicate Start Protection / Idempotency Check
    const isAlreadyLive =
      schedule.status === "LIVE" &&
      schedule.liveWhiteboardSession?.livePhase === "LIVE" &&
      Boolean(schedule.liveWhiteboardSession?.actualStartedAt);

    if (isAlreadyLive && schedule.liveWhiteboardSession) {
      // A retry after a partial failure: make sure the lifecycle row caught up too.
      // (An APP_YOUTUBE class still connecting to YouTube stays connecting.)
      const [current] = await syncLiveSessionOnStart({
        schedule,
        wbSession: schedule.liveWhiteboardSession,
        teacherId: teacher.id,
        startedAt: schedule.liveWhiteboardSession.actualStartedAt ?? now,
      });
      const { youtubeStreamKey: _key, youtubeIngestUrl: _url, ...safeSession } = schedule.liveWhiteboardSession;
      return apiSuccess({
        message: current?.state === "LIVE" ? "Class is already LIVE." : "Class is starting — waiting for YouTube to receive the stream.",
        whiteboardSession: safeSession,
        serverTime: now.toISOString(),
        alreadyLive: current?.state === "LIVE",
        liveState: current?.state ?? "LIVE",
        youtubeConnecting: current?.state !== "LIVE",
      });
    }

    // 3.5. Simulcast group: one group = one room. If another member schedule
    // of this group is already running the room, this one must not open a
    // second room — its students are already watching that one.
    const { groupRoomRunByAnotherSchedule } = await import("@/lib/live-session/simulcast");
    const roomElsewhere = await groupRoomRunByAnotherSchedule(schedule.id);
    if (roomElsewhere) {
      return apiError(
        "This class is taught together with another batch's class that is already running. Open that class instead.",
        409,
        { code: "SIMULCAST_ROOM_ELSEWHERE", details: { scheduleId: roomElsewhere } }
      );
    }

    // 4. Atomic Transition to LIVE using Database Transaction
    //
    // WhiteboardSession is @unique on batchScheduleId (schema.prisma) - a
    // rescheduled or re-run class NEVER gets a new row, it's the same row
    // reused across every occurrence. The `update` branch below used to
    // just flip livePhase/status back to LIVE and leave `pages` (and every
    // recording/PDF/PPTX/YouTube-archive field) exactly as the PREVIOUS
    // occurrence left them - so starting a class that had already run once
    // silently opened with the old class's entire board still on it. Any
    // livePhase other than LIVE reaching this point means the previous
    // occurrence is over (isAlreadyLive above already returned early for a
    // genuinely still-live class), so it's safe - and correct per "every
    // class must start from a blank first slide" - to reset here.
    //
    // BUT: `livePhase !== "LIVE"` alone also matches "PREPARING" - the
    // state the preflight route sets the moment a teacher uploads slides in
    // advance via "Prepare Slides," before the class has ever gone live
    // even once. That session's `pages` already hold the just-converted,
    // real presentation - not leftovers from a previous occurrence - so
    // wiping them here (and every "Start Class" click after, since
    // presentationUrl survives the wipe and re-triggers client-side PDF
    // conversion from scratch every single time) is what caused "PDF
    // re-uploads page-by-page on every restart." The correct signal for "a
    // previous occurrence genuinely happened and ended" is whether the
    // session was EVER actually started before (actualStartedAt set) - a
    // merely-prepared, never-yet-live session has none. (existingSession /
    // isNewOccurrence are computed at the top of this handler.)
    if (isNewOccurrence && (existingSession!.pdfStatus === "GENERATING" || existingSession!.pptxStatus === "GENERATING")) {
      return apiError(
        "The previous class's recording/notes are still being finalized. Please try Start Class again in a minute.",
        409,
        { code: "PREVIOUS_OCCURRENCE_FINALIZING" }
      );
    }

    const scheduledStart = schedule.startsAt ? new Date(schedule.startsAt) : now;
    const scheduledEnd = schedule.endsAt ? new Date(schedule.endsAt) : new Date(now.getTime() + 60 * 60 * 1000);

    // Auto-generated first slide (chapter name, lecture number, the
    // teacher's own profile photo — no manual upload) — generated BEFORE
    // the transaction below and baked directly into page 1 at creation, so
    // there's no window where a client could load a still-blank page 1.
    // Only needed when page 1 is actually about to be (re)created — the
    // two branches below ("brand new session" and "isNewOccurrence" reset)
    // are the only places `pages: { create: ... } }` appears; reconnecting
    // to an already-live session touches no pages at all.
    // The same class started again keeps its board; only a class moved to a
    // later time begins with a clean one (see isSameClassRestart).
    const { isSameClassRestart } = await import("@/lib/whiteboard/occurrence");
    const existingPageCount = existingSession ? await prisma.whiteboardPage.count({ where: { sessionId: existingSession.id } }) : 0;
    const resetBoard = isNewOccurrence && !(existingPageCount > 0 && isSameClassRestart(schedule, existingSession!));
    const willCreatePage1 = !existingSession || resetBoard || (isNewOccurrence && existingPageCount === 0);
    let startSlideUrl: string | null = null;
    if (willCreatePage1) {
      try {
        const { generateCreative } = await import("@/lib/creative/engine");
        const result = await generateCreative("LECTURE_START_SLIDE", schedule.id);
        if (result.ok) startSlideUrl = result.assetUrl;
      } catch (slideErr) {
        console.error("[live_class_start_slide_error]", slideErr);
      }
    }

    const transactionOps: any[] = [
      prisma.batchSchedule.update({
        where: { id: schedule.id },
        data: { status: "LIVE" },
      }),
    ];
    if (resetBoard) {
      transactionOps.push(
        prisma.whiteboardPage.deleteMany({ where: { sessionId: existingSession!.id } })
      );
    }
    const willWaitForAppYoutube =
      (requestedTransport === "BOTH" || requestedTransport === "YOUTUBE") && !requestedYouTubeId && !existingSession?.youtubeVideoId;
    const initialLivePhase = willWaitForAppYoutube ? "WAITING_FOR_STREAM" : "LIVE";

    transactionOps.push(
      prisma.whiteboardSession.upsert({
        where: { batchScheduleId: schedule.id },
        update: {
          livePhase: initialLivePhase,
          status: "ACTIVE",
          videoTransport: requestedTransport,
          youtubeVideoId: requestedYouTubeId,
          actualStartedAt: schedule.liveWhiteboardSession?.actualStartedAt || now,
          startedAt: schedule.liveWhiteboardSession?.startedAt || now,
          // A restarted class resumes on the slide it stopped on.
          ...(!(isNewOccurrence && !resetBoard) && { activePageNumber: 1 }),
          // First start of a room that was opened earlier (e.g. before a
          // reschedule): its clock must follow the schedule as it is NOW,
          // or the room auto-ends the class against a stale end time.
          ...(!isNewOccurrence && !schedule.liveWhiteboardSession?.actualStartedAt && { scheduledStart, scheduledEnd }),
          ...(isNewOccurrence && {
            endedAt: null,
            actualEndedAt: null,
            recordingStatus: "NONE",
            recordingStorageKey: null,
            recordingEgressId: null,
            recordingDurationSeconds: null,
            pdfStatus: "NONE",
            pptxStatus: "NONE",
            pdfStorageKey: null,
            pptxStorageKey: null,
            pdfFileAssetId: null,
            pptxFileAssetId: null,
            pdfError: null,
            pptxError: null,
            finalizedAt: null,
            youtubeArchiveStatus: "NOT_ENABLED",
            youtubeArchiveVideoId: null,
            youtubeArchiveVideoUrl: null,
            youtubeArchiveUploadAttempts: 0,
            youtubeArchiveLastError: null,
            youtubeArchiveUploadStartedAt: null,
            youtubeArchiveUploadedAt: null,
            youtubeArchiveProcessedAt: null,
            youtubeArchiveUploadSessionUrl: null,
            youtubeArchiveUploadOffset: null,
            youtubeArchiveThumbnailStatus: "NOT_STARTED",
            youtubeArchiveThumbnailError: null,
            youtubeArchiveMetadataSnapshot: Prisma.JsonNull,
            // A new occurrence gets its own YouTube broadcast/stream and
            // recording — nothing from the previous run carries over.
            youtubeBroadcastId: null,
            youtubeStreamId: null,
            youtubeLiveChatId: null,
            youtubeStatus: null,
            youtubeIngestUrl: null,
            youtubeStreamKey: null,
            recordingVideoId: null,
            scheduledStart,
            scheduledEnd,
            totalExtendedMinutes: 0,
            extensionHistory: Prisma.JsonNull,
            ...(willCreatePage1 && { pages: { create: { pageNumber: 1, objects: [], ...(startSlideUrl && { background: startSlideUrl }) } } }),
          }),
        },
        create: {
          batchScheduleId: schedule.id,
          teacherId: teacher.id,
          title: schedule.title,
          status: "ACTIVE",
          livePhase: initialLivePhase,
          videoTransport: requestedTransport,
          youtubeVideoId: requestedYouTubeId,
          actualStartedAt: now,
          startedAt: now,
          scheduledStart,
          scheduledEnd,
          pages: {
            create: {
              pageNumber: 1,
              objects: [],
              ...(startSlideUrl && { background: startSlideUrl }),
            },
          },
        },
        include: {
          pages: { orderBy: { pageNumber: "asc" } },
        },
      })
    );

    // transactionOps is [batchSchedule.update, (whiteboardPage.deleteMany)?, whiteboardSession.upsert]
    // - length varies with isNewOccurrence, so pull by position (first/last)
    // rather than a fixed-arity destructure.
    const txResults = await prisma.$transaction(transactionOps);
    const updatedSchedule = txResults[0];
    const wbSession = txResults[txResults.length - 1];

    // Sibling batches are NOT flipped LIVE here any more. Each schedule has
    // its own lifecycle; schedules only move together when an admin put
    // them in the same simulcast group (handled by markLiveSessionLive
    // below). The old implicit "same lectureId → LIVE" sync also left those
    // siblings stuck LIVE forever, since End Class never completed them.

    // 4.5. Auto-create a YouTube broadcast when no manual youtubeVideoId was
    // supplied, for both YouTube-involving modes. BOTH and YOUTUBE now both
    // hand the teacher OBS credentials + an /obs-stage broadcast-page URL
    // (see BroadcastStage.tsx) instead of paying for LiveKit Egress — Egress
    // Room Composite only ever records LiveKit room tracks (camera/mic), and
    // the whiteboard/PPT canvas is 100% client-side and never becomes a
    // LiveKit track, so a BOTH-mode Egress recording never actually showed
    // the board. OBS capturing /obs-stage shows exactly what students see.
    // Idempotent — ensureYoutubeBroadcastForWhiteboard reuses an existing
    // broadcast on this same WhiteboardSession rather than creating a
    // second one on a re-start/restart. Failure here is surfaced as a
    // warning, not a hard error — the class still starts either way.
    let youtubeSimulcastWarning: string | null = null;
    let obsBroadcastUrl: string | undefined;
    let effectiveTransport = requestedTransport;

    // wbSession is the post-upsert row: for a new occurrence its YouTube
    // fields were just reset, so only this request's id (if any) counts.
    const existingYtId = requestedYouTubeId || wbSession.youtubeVideoId || null;

    // 4.5. APP_YOUTUBE: a per-class stream from the pool + this occurrence's
    // own unlisted broadcast (no shared master stream key any more). The
    // class is NOT live yet: it waits in YOUTUBE_CONNECTING until YouTube
    // actually receives the teacher's stream (see the stream-status route),
    // and only then do students see it live and get notified.
    let appYoutubeConnecting = false;
    if ((requestedTransport === "BOTH" || requestedTransport === "YOUTUBE") && !existingYtId) {
      // An App class whose YouTube broadcast cannot be created (quota used
      // up, no free stream slot, YouTube down) does NOT start: there is no
      // other way to run a class. The start is undone so the teacher can
      // press Start again, or enter a YouTube link + stream key instead.
      // When YouTube cannot be used (sign-in expired, quota used up, no
      // stream slot), the class still runs: in the app's own video room
      // (LiveKit) — students watch the teacher's camera and the board in the
      // app. Only when that room is not set up either is the start undone.
      const livekitReady = Boolean((process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL) && process.env.NEXT_PUBLIC_LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET);
      const runInAppRoom = async (reason: string) => {
        console.warn("[live_class_youtube_fallback_to_app_room]", reason);
        effectiveTransport = "LIVEKIT";
        wbSession.videoTransport = "LIVEKIT";
        wbSession.livePhase = "LIVE";
        await prisma.whiteboardSession.update({ where: { id: wbSession.id }, data: { videoTransport: "LIVEKIT", livePhase: "LIVE" } }).catch(() => null);
        youtubeSimulcastWarning = `YouTube could not be used for this class (${reason}). The class is running in the app's own video room instead — students see your camera and board in the app.`;
        return null;
      };
      const undoStart = async (reason: string) => {
        if (livekitReady) return runInAppRoom(reason);
        const neverRan = !existingSession?.actualStartedAt || isNewOccurrence;
        await prisma
          .$transaction([
            prisma.batchSchedule.update({ where: { id: schedule!.id }, data: { status: schedule!.status } }),
            prisma.whiteboardSession.update({
              where: { id: wbSession.id },
              data: {
                livePhase: "PREPARING",
                ...(neverRan && { actualStartedAt: null }),
              },
            }),
          ])
          .catch((err) => console.error("[live_class_start_undo_error]", err));
        return apiError(reason, 503, { code: "YOUTUBE_START_FAILED" });
      };
      try {
        const { youtubeLiveClassConfigured } = await import("@/lib/live-class/youtube-broadcast");
        const { appYoutubePoolConfigured, beginAppYoutubeStart } = await import("@/lib/live-session/app-youtube");
        if (!youtubeLiveClassConfigured() || !(await appYoutubePoolConfigured())) {
          const stopped = await undoStart(
            "The class could not start: the app cannot create a YouTube stream on this server, and this class has no YouTube link on its schedule. Ask whoever manages the schedule to add the class's YouTube live link (chapter page → the lecture), or enter it here."
          );
          if (stopped) return stopped;
        } else {
          const teacherName = (await prisma.user.findFirst({ where: { teacher: { id: teacher.id } }, select: { name: true } }))?.name;
          const began = await beginAppYoutubeStart({
            schedule: { id: schedule.id, title: schedule.title, startsAt: new Date(schedule.startsAt), endsAt: new Date(schedule.endsAt) },
            wbSession: { id: wbSession.id, scheduledEnd: wbSession.scheduledEnd ?? null },
            teacherId: teacher.id,
            broadcastTitle: `${schedule.title}${teacherName ? ` | ${teacherName}` : ""} | Atomic Pathshala`,
          });
          Object.assign(wbSession, {
            youtubeBroadcastId: began.youtubeBroadcastId,
            youtubeVideoId: began.youtubeBroadcastId,
            youtubeIngestUrl: null,
            youtubeStreamKey: null,
          });
          effectiveTransport = requestedTransport;
          appYoutubeConnecting = began.liveSession.state !== "LIVE";
        }
      } catch (youtubeError) {
        console.error("[live_class_youtube_broadcast_error]", {
          scheduleId: schedule.id,
          teacherId: teacher.id,
          userId: session.user.id,
          error: youtubeError instanceof Error ? youtubeError.message : String(youtubeError),
        });
        const { describeYoutubeError } = await import("@/lib/youtube/errors");
        const { NoIngestCapacityError } = await import("@/lib/youtube/stream-pool");
        const reason =
          youtubeError instanceof NoIngestCapacityError ? youtubeError.message : describeYoutubeError(youtubeError);
        const stopped = await undoStart(
          `The class could not start: the app could not create its YouTube stream (${reason}). Press Start again in a moment — or paste your YouTube Live link / Video ID and try again.`
        );
        if (stopped) return stopped;
      }
    }
    // Public class: the team's own YouTube video must allow embedding, or
    // students see "Video unavailable" in the app (no quota used for this check).
    if (existingYtId && !wbSession.youtubeBroadcastId) {
      const { youtubeEmbedAllowed, EMBED_OFF_WARNING } = await import("@/lib/youtube/embed-check");
      if ((await youtubeEmbedAllowed(existingYtId)) === false) youtubeSimulcastWarning = EMBED_OFF_WARNING;
    }
    if (existingYtId && manualStreamKey) {
      // Public class with the team's own stream key.
      const { sealSecret } = await import("@/lib/crypto/secret-box");
      await prisma.whiteboardSession.update({
        where: { id: wbSession.id },
        data: { youtubeStreamKey: sealSecret(manualStreamKey), youtubeIngestUrl: manualIngestUrl },
      });
    }

    // Late-start compliance penalty — only on the genuine first transition
    // to LIVE for this occurrence (existingSession.actualStartedAt was
    // unset going into this request; a reconnect/retry after that point
    // would already have it set and must never re-penalize the same
    // start). Compared against the schedule's own startsAt, not `now`
    // twice, so this reflects server-authoritative clocks only.
    if (!existingSession?.actualStartedAt && schedule.startsAt) {
      await import("@/lib/batch/late-start-penalty")
        .then(({ applyLateStartPenaltyIfDue }) =>
          applyLateStartPenaltyIfDue({
            scheduleId: schedule.id,
            teacherId: teacher.id,
            scheduledStartsAt: new Date(schedule.startsAt!),
            actualStartedAt: now,
            startedByUserId: session.user.id,
          })
        )
        .catch((err) => console.error("[late_start_penalty_error]", err));
    }


    // 5. Recording: YouTube's own archive of the live stream. (The LiveKit
    // room recording went away with the LiveKit class.)
    const recordingWarning: string | null = null;

    // 5.5 + 6 + 7. Lifecycle row, realtime state, "Live Now" notification.
    // APP_YOUTUBE classes skip all three here: they are still connecting to
    // YouTube, and the stream-status route does this once YouTube actually
    // receives the stream. Everything else is live right now.
    let liveState: string = "LIVE";
    if (appYoutubeConnecting) {
      liveState = "YOUTUBE_CONNECTING";
    } else {
      await syncLiveSessionOnStart({
        schedule,
        wbSession: { ...wbSession, videoTransport: effectiveTransport },
        teacherId: teacher.id,
        startedAt: wbSession.actualStartedAt ?? now,
      });
      await announceClassLive({
        schedule,
        whiteboardSessionId: wbSession.id,
        aliasChannelId: params.scheduleId,
        videoTransport: effectiveTransport,
        youtubeVideoId: requestedYouTubeId || wbSession.youtubeVideoId || null,
        startedAt: wbSession.actualStartedAt || now,
      });
    }

    // OBS Browser Source URL: a revocable stage token for this occurrence
    // (issued now that the occurrence's LiveSession row exists).
    if (requestedTransport === "BOTH" || requestedTransport === "YOUTUBE") {
      const stageToken = await issueStageToken({ batchScheduleId: schedule.id, issuedToUserId: session.user.id });
      if (stageToken) obsBroadcastUrl = stageUrl(YOUTUBE_OAUTH_PRODUCTION_URL, schedule.id, stageToken);
    }

    // Students watch inside the app: a video whose owner turned embedding off
    // plays only on YouTube (player error 101/150), and a Private one not at
    // all — tell the teacher now, not after students report it.
    if (wbSession.youtubeVideoId && !youtubeSimulcastWarning) {
      const embed = await checkYouTubeEmbeddable(wbSession.youtubeVideoId);
      if (embed === "not_embeddable") {
        youtubeSimulcastWarning =
          "YouTube does not allow this stream to play inside the app — students will only see “Watch on YouTube”. In YouTube Studio → the stream → Edit → Allow embedding, turn it on.";
      } else if (embed === "not_found") {
        youtubeSimulcastWarning =
          "YouTube says this video ID does not exist or is Private. Students can't watch a Private stream — check the ID and set the stream to Unlisted or Public in YouTube Studio.";
      }
    }

    // Stream credentials never travel in this response (see the stream-key route).
    const { youtubeStreamKey: _sk, youtubeIngestUrl: _iu, ...safeWbSession } = wbSession;
    return apiSuccess({
      message: "Class started successfully.",
      whiteboardSession: safeWbSession,
      hasManualStreamKey: Boolean(existingYtId && (manualStreamKey || wbSession.youtubeStreamKey)),
      schedule: updatedSchedule,
      serverTime: now.toISOString(),
      startSlideUrl,
      recordingWarning,
      youtubeSimulcastWarning,
      obsBroadcastUrl,
      liveState,
      youtubeConnecting: appYoutubeConnecting,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

