import { parseYouTubeVideoId } from "@/lib/youtube/video-link";
import { checkScheduleYouTubeLink } from "@/lib/youtube/schedule-link";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePermission, UnauthorizedError } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { batchScheduleUpdateSchema } from "@/lib/validation/batch";
import { apiSuccess, apiError, handleApiError } from "@/lib/api/response";
import { checkScheduleConflict } from "@/lib/batch/schedule-conflict";
import { applyLateReschedulePenaltyIfDue } from "@/lib/batch/reschedule-penalty";
import { clearAttemptsForSchedules } from "@/lib/team/resource-delete";

/** A pasted YouTube link is stored as its video id (the player embeds by id) — never the raw link. */
const ytIdOf = (v: string | null | undefined) => (v && v.trim() ? parseYouTubeVideoId(v) : null);

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string; scheduleId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.BATCH_SCHEDULE_MANAGE);

    const existing = await prisma.batchSchedule.findFirst({
      where: { id: params.scheduleId, batchId: params.id },
      include: { liveWhiteboardSession: { select: { actualStartedAt: true, livePhase: true } } },
    });
    if (!existing) return apiError("Schedule entry not found", 404);

    const input = batchScheduleUpdateSchema.parse(await request.json());

    // A class can only be moved while it's still ahead, and only to a future time.
    if (
      existing.type === "LIVE_CLASS" &&
      input.status !== "CANCELLED" &&
      (existing.startsAt.getTime() !== input.startsAt.getTime() || existing.endsAt.getTime() !== input.endsAt.getTime())
    ) {
      const { rescheduleBlockReason, newTimeBlockReason } = await import("@/lib/schedule/reschedule-guard");
      const blocked = rescheduleBlockReason(existing) ?? newTimeBlockReason(input.startsAt);
      if (blocked) return apiError(blocked, 409, { code: "RESCHEDULE_NOT_ALLOWED" });
    }

    if (input.teacherId) {
      const teacher = await prisma.teacher.findUnique({ where: { id: input.teacherId } });
      if (!teacher) return apiError("Teacher not found", 404);
    }

    // Only run conflict check if timings or teacher changed and status is not cancelled
    if (input.status !== "CANCELLED") {
      const conflict = await checkScheduleConflict({
        batchId: params.id,
        teacherId: input.teacherId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        excludeScheduleId: params.scheduleId,
      });

      if (conflict.hasConflict) {
        return apiError(conflict.message || "Schedule timing conflict detected.", 409);
      }
    }

    // A changed YouTube link is checked before saving (private / deleted /
    // embedding off never plays in the app). An unchanged link is only
    // normalised, so editing an old class never fails on its video.
    const rawLink = (input.youtubeUrl || input.youtubeVideoId || "").trim();
    let youtubeUrlToSave: string | null = null;
    if (rawLink) {
      const newId = parseYouTubeVideoId(rawLink);
      const oldId = existing.youtubeUrl ? parseYouTubeVideoId(existing.youtubeUrl) : null;
      if (newId && newId === oldId) {
        youtubeUrlToSave = `https://www.youtube.com/watch?v=${newId}`;
      } else {
        const checked = await checkScheduleYouTubeLink(rawLink);
        if (!checked.ok) return apiError(checked.error, 400, { code: "YOUTUBE_LINK_UNPLAYABLE" });
        youtubeUrlToSave = checked.url;
      }
    }

    // Editing an old class to add/keep its YouTube video makes it a recorded
    // (COMPLETED) class, the same as adding it that way — otherwise a past
    // SCHEDULED class reads as "Cancelled" to students.
    const linkAfterEdit = youtubeUrlToSave ?? existing.youtubeUrl;
    const isRecordedOldClass =
      existing.type === "LIVE_CLASS" &&
      Boolean(linkAfterEdit) &&
      input.status === "SCHEDULED" &&
      !existing.liveWhiteboardSession?.actualStartedAt &&
      input.endsAt.getTime() <= Date.now();
    const recordedVideoId = isRecordedOldClass && linkAfterEdit ? parseYouTubeVideoId(linkAfterEdit) : null;

    // A Live Class actually moving in time is a "reschedule" in the Phase D
    // sense (audit trail + notice-window penalty) — a same-time edit (just
    // the title/notes/teacher changing) or any non-LIVE_CLASS entry isn't.
    // This route is already admin-only (BATCH_SCHEDULE_MANAGE — held only
    // by ACADEMIC_HEAD/ADMIN/FOUNDER, see permissions.ts), matching
    // the spec's "admin-only reschedule" requirement without a new
    // permission code.
    const isTimeChange =
      existing.startsAt.getTime() !== input.startsAt.getTime() || existing.endsAt.getTime() !== input.endsAt.getTime();
    const isLiveClassReschedule = existing.type === "LIVE_CLASS" && isTimeChange;

    const schedule = await prisma.batchSchedule.update({
      where: { id: params.scheduleId },
      data: {
        title: input.title,
        subject: input.subject || null,
        topic: input.topic || null,
        durationMinutes: input.durationMinutes || null,
        // Kept unless the form sends a link: a video linked from the lecture
        // Sheet used to be wiped by any edit of the class.
        ...(youtubeUrlToSave ? { youtubeUrl: youtubeUrlToSave } : {}),
        ...(input.classMode !== undefined ? { classMode: input.classMode } : {}),
        type: input.type,
        status: isRecordedOldClass ? "COMPLETED" : input.status,
        teacherId: input.teacherId || null,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        notes: input.notes || null,
        ...(isLiveClassReschedule && {
          rescheduleCount: { increment: 1 },
          rescheduledAt: new Date(),
          rescheduledById: session.user.id,
          previousStartsAt: existing.startsAt,
          previousEndsAt: existing.endsAt,
        }),
      },
    });

    // Lifecycle row: a not-yet-live occurrence moves with the schedule or is
    // cancelled with it. A live/ended occurrence is never rewritten here — a
    // re-run of an ended class gets a brand-new occurrence (fresh YouTube and
    // recording state) the next time the teacher enters/starts it.
    if (existing.type === "LIVE_CLASS") {
      const { cancelOpenLiveSession, rescheduleOpenLiveSession } = await import("@/lib/live-session/service");
      if (input.status === "CANCELLED") {
        await cancelOpenLiveSession(schedule.id);
      } else if (isTimeChange) {
        await rescheduleOpenLiveSession(schedule.id, schedule.startsAt, schedule.endsAt);
      }
    }

    // Moved in the batch → the chapter's lecture (and its class in the
    // chapter's other batches) moves too.
    if (isLiveClassReschedule && input.status !== "CANCELLED" && existing.lectureId) {
      try {
        const { applyBatchRescheduleToLecture } = await import("@/lib/chapters/lecture-batch-sync");
        await applyBatchRescheduleToLecture(schedule.id, existing.lectureId, schedule.startsAt, schedule.endsAt);
      } catch (syncErr) {
        console.error("[batch_reschedule_lecture_sync_error]", syncErr);
      }
    }

    if (isLiveClassReschedule) {
      await applyLateReschedulePenaltyIfDue({
        scheduleId: schedule.id,
        teacherId: existing.teacherId,
        originalStartsAt: existing.startsAt,
        rescheduledByUserId: session.user.id,
      });
    }

    // Update WhiteboardSession videoTransport and youtubeVideoId when edited
    if (input.videoTransport || schedule.type === "LIVE_CLASS") {
      let resolvedTeacherId: string | null = input.teacherId || schedule.teacherId;
      if (!resolvedTeacherId) {
        const t = await prisma.teacher.findFirst({ where: { userId: session.user.id } });
        resolvedTeacherId = t?.id ?? null;
      }
      if (resolvedTeacherId) {
        const wb = await prisma.whiteboardSession.upsert({
          where: { batchScheduleId: schedule.id },
          update: {
            ...(input.videoTransport && { videoTransport: input.videoTransport }),
            ...(input.youtubeVideoId !== undefined && { youtubeVideoId: ytIdOf(input.youtubeVideoId) }),
            ...(recordedVideoId && !ytIdOf(input.youtubeVideoId) && { youtubeVideoId: recordedVideoId }),
          },
          create: {
            batchScheduleId: schedule.id,
            teacherId: resolvedTeacherId,
            title: schedule.title,
            videoTransport: input.videoTransport || "LIVEKIT",
            youtubeVideoId: ytIdOf(input.youtubeVideoId) ?? recordedVideoId,
          },
        });

        if (wb.youtubeBroadcastId) {
          const { updateYoutubeBroadcastForWhiteboard, cancelYoutubeBroadcastForWhiteboard } = await import(
            "@/lib/live-class/youtube-broadcast"
          );
          if (input.status === "CANCELLED") {
            cancelYoutubeBroadcastForWhiteboard(wb.id).catch((err) => {
              console.warn("[Schedule] Broadcast cancel warning:", err);
            });
          } else if (existing.title !== schedule.title || isTimeChange) {
            updateYoutubeBroadcastForWhiteboard(wb.id, schedule.title, schedule.startsAt).catch((err) => {
              console.warn("[Schedule] Broadcast update warning:", err);
            });
          }
        }
      }
    }

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "BATCH_SCHEDULE_UPDATED",
        entityType: "Batch",
        entityId: params.id,
        metadata: {
          scheduleId: schedule.id,
          title: schedule.title,
          startsAt: schedule.startsAt.toISOString(),
          endsAt: schedule.endsAt.toISOString(),
          rescheduled: isLiveClassReschedule,
        },
      },
    });

    // Central Notification Engine: Handle Reschedule & Cancellation
    try {
      const { triggerNotificationEvent } = await import("@/lib/notifications/engine");
      const { cancelScheduledNotifications } = await import("@/lib/notifications/scheduler");
      const { NotificationType } = await import("@/lib/notifications/types");

      if (input.status === "CANCELLED") {
        // Cancel all pending reminders and start alerts for this class
        await cancelScheduledNotifications(NotificationType.CLASS_REMINDER_15_MIN, schedule.id);
        await cancelScheduledNotifications(NotificationType.CLASS_STARTED, schedule.id);

        await triggerNotificationEvent({
          eventType: NotificationType.CLASS_CANCELLED,
          entityId: schedule.id,
          classId: schedule.id,
          batchId: params.id,
          title: `Class Cancelled: ${schedule.title}`,
          body: `Your class "${schedule.title}" has been cancelled. Please check your schedule for updates.`,
          deepLink: `/batches/${params.id}`,
          actionType: "VIEW_SCHEDULE",
          actionUrl: `/batches/${params.id}`,
        });

        // Trigger WhatsApp cancellation alert
        import("@/lib/whatsapp/engine")
          .then((m) => m.triggerClassCancelledWhatsApp(schedule.id))
          .catch((err) => console.warn("[WHATSAPP_CANCEL_ALERT_ERR]", err));
      } else if (isLiveClassReschedule) {
        // Invalidate old reminder and start jobs
        await cancelScheduledNotifications(NotificationType.CLASS_REMINDER_15_MIN, schedule.id);
        await cancelScheduledNotifications(NotificationType.CLASS_STARTED, schedule.id);

        const timeStr = schedule.startsAt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
        const dateStr = schedule.startsAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", month: "short", day: "numeric" });

        await triggerNotificationEvent({
          eventType: NotificationType.CLASS_RESCHEDULED,
          entityId: schedule.id,
          classId: schedule.id,
          batchId: params.id,
          title: `Class Rescheduled: ${schedule.title}`,
          body: `Your class has been rescheduled to ${dateStr} at ${timeStr}.`,
          deepLink: `/live-class/${schedule.id}`,
          actionType: "VIEW_CLASS",
          actionUrl: `/live-class/${schedule.id}`,
          metadata: {
            classId: schedule.id,
            className: schedule.title,
            startsAt: schedule.startsAt.toISOString(),
          },
        });

        // Trigger WhatsApp reschedule alert
        import("@/lib/whatsapp/engine")
          .then((m) => m.triggerClassRescheduledWhatsApp(schedule.id, existing.startsAt, existing.endsAt))
          .catch((err) => console.warn("[WHATSAPP_RESCHEDULE_ALERT_ERR]", err));

        // Re-enqueue new 15m reminder and start job based on new schedule
        const now = new Date();
        const reminderTime = new Date(schedule.startsAt.getTime() - 15 * 60 * 1000);
        const { enqueueScheduledNotification } = await import("@/lib/notifications/scheduler");
        const { NotificationCategory, NotificationPriority, NotificationTargetType } = await import("@/lib/notifications/types");

        if (reminderTime.getTime() > now.getTime()) {
          await enqueueScheduledNotification({
            eventType: NotificationType.CLASS_REMINDER_15_MIN,
            entityId: schedule.id,
            targetType: NotificationTargetType.BATCH,
            targetId: params.id,
            payload: {
              title: `Class starting in 15 minutes!`,
              body: `${schedule.title} starts in 15 minutes. Keep your notes ready.`,
              deepLink: `/live-class/${schedule.id}`,
              actionType: "JOIN_CLASS",
              actionUrl: `/live-class/${schedule.id}`,
              category: NotificationCategory.CLASSES,
              priority: NotificationPriority.HIGH,
              batchId: params.id,
              metadata: {
                classId: schedule.id,
                className: schedule.title,
                startsAt: schedule.startsAt.toISOString(),
              },
            },
            executeAt: reminderTime,
            idempotencyKey: `class-reminder-15m:${schedule.id}`,
          });
        }

        // Fresh 5-minute reminder for the new time. The old 15m/5m reminders
        // (both CLASS_REMINDER_15_MIN) were already cancelled above.
        const reminderTime5 = new Date(schedule.startsAt.getTime() - 5 * 60 * 1000);
        if (reminderTime5.getTime() > now.getTime()) {
          await enqueueScheduledNotification({
            eventType: NotificationType.CLASS_REMINDER_15_MIN,
            entityId: schedule.id,
            targetType: NotificationTargetType.BATCH,
            targetId: params.id,
            payload: {
              title: `Class starting in 5 minutes!`,
              body: `${schedule.title} starts in 5 minutes. Get ready!`,
              deepLink: `/live-class/${schedule.id}`,
              actionType: "JOIN_CLASS",
              actionUrl: `/live-class/${schedule.id}`,
              category: NotificationCategory.CLASSES,
              priority: NotificationPriority.HIGH,
              batchId: params.id,
              metadata: {
                classId: schedule.id,
                className: schedule.title,
                startsAt: schedule.startsAt.toISOString(),
              },
            },
            executeAt: reminderTime5,
            idempotencyKey: `class-reminder-5m:${schedule.id}`,
          });
        }

        if (schedule.startsAt.getTime() > now.getTime()) {
          await enqueueScheduledNotification({
            eventType: NotificationType.CLASS_STARTED,
            entityId: schedule.id,
            targetType: NotificationTargetType.BATCH,
            targetId: params.id,
            payload: {
              title: `Class started!`,
              body: `Your live class "${schedule.title}" has started. Join now!`,
              deepLink: `/live-class/${schedule.id}`,
              actionType: "JOIN_CLASS",
              actionUrl: `/live-class/${schedule.id}`,
              category: NotificationCategory.CLASSES,
              priority: NotificationPriority.HIGH,
              batchId: params.id,
              metadata: {
                classId: schedule.id,
                className: schedule.title,
                startsAt: schedule.startsAt.toISOString(),
              },
            },
            executeAt: schedule.startsAt,
            idempotencyKey: `class-started:${schedule.id}`,
          });
        }
      }
    } catch (notifErr) {
      console.warn("[Schedule Update Notification Warning]", notifErr);
    }

    return apiSuccess({ schedule });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: { id: string; scheduleId: string } }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) throw new UnauthorizedError();
    await requirePermission(session.user.id, PERMISSIONS.BATCH_SCHEDULE_MANAGE);

    // Deleting cascades onto the WhiteboardSession row (see onDelete:
    // Cascade on WhiteboardSession.batchSchedule in schema.prisma) — fine
    // for a schedule entry nobody has started class on yet, but deleting
    // one out from under a class that's currently live would yank the
    // room out from under everyone mid-session with no warning. Ended/
    // never-started sessions are still deletable, matching existing
    // behavior; only a session that's genuinely live right now blocks the
    // delete.
    //
    // `status: "ACTIVE"` alone isn't a reliable signal of that — the
    // end-of-class finalization (stopRoomRecording/finalizeWhiteboardSlides
    // in endWhiteboardSession) can fail to run to completion (a crashed
    // teacher tab, a dropped connection, a serverless function that got cut
    // off), leaving the row ACTIVE forever with nothing left to actually
    // end. Confirmed against real data: sessions for classes that ended
    // days ago were still sitting at status ACTIVE, permanently 409-ing
    // every delete attempt — exactly the "live class won't delete" symptom
    // reported. lastHeartbeatAt (sent by the teacher's client every 30s
    // while truly live, per its own schema comment: stale past 3 minutes
    // means the teacher is disconnected) is the actual signal of whether
    // anyone is still in the room.
    const STALE_SESSION_MS = 5 * 60 * 1000;
    const liveSession = await prisma.whiteboardSession.findFirst({
      where: { batchScheduleId: params.scheduleId, status: "ACTIVE" },
      select: { id: true, lastHeartbeatAt: true, actualStartedAt: true },
    });
    const genuinelyLive =
      liveSession &&
      (liveSession.lastHeartbeatAt
        ? Date.now() - liveSession.lastHeartbeatAt.getTime() < STALE_SESSION_MS
        : liveSession.actualStartedAt
          ? Date.now() - liveSession.actualStartedAt.getTime() < STALE_SESSION_MS
          : false);
    if (genuinelyLive) {
      return apiError("This class is currently live — end it before deleting the schedule entry.", 409);
    }

    // A schedule entry of type TEST cascades (onDelete: Cascade) into its
    // Test row, which is blocked by Attempt.testId's Restrict the moment
    // any student has a real attempt — clear those first so the cascade
    // below can actually complete instead of throwing a raw FK violation.
    const attemptsCleared = await clearAttemptsForSchedules([params.scheduleId]);

    // Check if there is an associated WhiteboardSession with a YouTube broadcast to cancel
    const wbToCancel = await prisma.whiteboardSession.findFirst({
      where: { batchScheduleId: params.scheduleId },
      select: { id: true, youtubeBroadcastId: true },
    });
    if (wbToCancel?.youtubeBroadcastId) {
      const { cancelYoutubeBroadcastForWhiteboard } = await import("@/lib/live-class/youtube-broadcast");
      cancelYoutubeBroadcastForWhiteboard(wbToCancel.id).catch((err) => {
        console.warn("[Schedule Delete] Broadcast cancel warning:", err);
      });
    }

    const deleted = await prisma.batchSchedule.deleteMany({
      where: { id: params.scheduleId, batchId: params.id },
    });
    if (deleted.count === 0) return apiError("Schedule entry not found", 404);

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: "BATCH_SCHEDULE_DELETED",
        entityType: "Batch",
        entityId: params.id,
        metadata: { scheduleId: params.scheduleId, attemptsCleared },
      },
    });

    try {
      const { cancelScheduledNotifications } = await import("@/lib/notifications/scheduler");
      const { NotificationType } = await import("@/lib/notifications/types");
      await cancelScheduledNotifications(NotificationType.CLASS_REMINDER_15_MIN, params.scheduleId);
    } catch (notifErr) {
      console.warn("[Schedule Delete Reminder Cancellation Warning]", notifErr);
    }

    return apiSuccess({ removed: true });
  } catch (error) {
    return handleApiError(error);
  }
}
