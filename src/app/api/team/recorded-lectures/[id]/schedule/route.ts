import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { apiSuccess, apiError } from "@/lib/api/response";
import { ForbiddenError } from "@/lib/rbac/guard";
import { canManageRecordedLectures } from "@/lib/recorded-lectures/access";
import { recordedScheduleSchema } from "@/lib/recorded-lectures/schemas";
import { recordedApiError, requireUserId } from "@/lib/recorded-lectures/api";
import { parseIstLocal, premiereEnd, RECORDED_CLASS_MODE } from "@/lib/recorded-lectures/premiere";

export const dynamic = "force-dynamic";

/**
 * A recorded lecture in the batches' live schedule. Each batch gets one
 * class slot (BatchSchedule, LIVE_CLASS, classMode RECORDED) as long as the
 * video: students see it in the schedule like any class, it plays live in
 * the slot (no skipping ahead) and is a normal recording after it.
 *
 *   GET            → the lecture's slots and the batches it can be scheduled in
 *   POST           → schedule / move to {startsAt}; publishes the lecture
 *   DELETE ?slot=  → remove one slot (the lecture stays published)
 */

async function lectureFor(id: string) {
  return prisma.lecture.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      status: true,
      chapter: { select: { title: true, subject: { select: { title: true } }, batchAssignments: { select: { batch: { select: { id: true, name: true } } } } } },
      recordedMedia: { select: { uploadStatus: true, archivedAt: true, durationSec: true, batchId: true, publishedAt: true } },
    },
  });
}

/** The batches a lecture is for: its own batch, or every batch of its chapter. */
async function lectureBatches(lecture: NonNullable<Awaited<ReturnType<typeof lectureFor>>>) {
  const own = lecture.recordedMedia?.batchId;
  if (own) {
    const b = await prisma.batch.findUnique({ where: { id: own }, select: { id: true, name: true } });
    return b ? [b] : [];
  }
  return lecture.chapter.batchAssignments.map((a) => a.batch);
}

async function slotsOf(lectureId: string) {
  const slots = await prisma.batchSchedule.findMany({
    where: { lectureId, classMode: RECORDED_CLASS_MODE },
    orderBy: { startsAt: "asc" },
    select: { id: true, batchId: true, startsAt: true, endsAt: true, status: true, batch: { select: { name: true } } },
  });
  return slots.map((s) => ({ id: s.id, batchId: s.batchId, batchName: s.batch.name, startsAt: s.startsAt, endsAt: s.endsAt, status: s.status }));
}

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const userId = await requireUserId();
    if (!(await canManageRecordedLectures(userId))) throw new ForbiddenError();
    const lecture = await lectureFor(params.id);
    if (!lecture?.recordedMedia) return apiError("Recorded lecture not found.", 404);
    return apiSuccess({ slots: await slotsOf(lecture.id), batches: await lectureBatches(lecture) });
  } catch (error) {
    return recordedApiError(error);
  }
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const userId = await requireUserId();
    if (!(await canManageRecordedLectures(userId))) throw new ForbiddenError();
    const input = recordedScheduleSchema.parse(await request.json());
    const lecture = await lectureFor(params.id);
    const media = lecture?.recordedMedia;
    if (!lecture || !media) return apiError("Recorded lecture not found.", 404);
    if (media.uploadStatus !== "READY") return apiError("Upload and verify the video before scheduling it.", 409, { code: "VIDEO_NOT_READY" });
    if (media.archivedAt) return apiError("Restore the lecture from the archive before scheduling it.", 409);

    const startsAt = parseIstLocal(input.startsAt);
    if (!startsAt) return apiError("Choose a valid date and time.", 422);
    if (startsAt.getTime() < Date.now() - 60_000) return apiError("Choose a time that has not passed yet.", 422);
    const endsAt = premiereEnd(startsAt, media.durationSec);

    const allowed = await lectureBatches(lecture);
    const batches = input.batchIds ? allowed.filter((b) => input.batchIds!.includes(b.id)) : allowed;
    if (!batches.length) {
      return apiError("This lecture is not in any batch yet. Add its chapter to a batch first.", 409, { code: "NO_BATCH" });
    }

    const existing = await prisma.batchSchedule.findMany({
      where: { lectureId: lecture.id, classMode: RECORDED_CLASS_MODE, batchId: { in: batches.map((b) => b.id) } },
      select: { id: true, batchId: true, startsAt: true, endsAt: true },
    });
    const durationMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60000);
    await prisma.$transaction(async (tx) => {
      for (const b of batches) {
        const slot = existing.find((e) => e.batchId === b.id);
        if (slot) {
          // One slot per batch: scheduling again moves it (a slot already over is moved too — it becomes the new premiere).
          await tx.batchSchedule.update({
            where: { id: slot.id },
            data: {
              startsAt,
              endsAt,
              durationMinutes,
              status: "SCHEDULED",
              ...(slot.startsAt.getTime() !== startsAt.getTime()
                ? { rescheduledAt: new Date(), rescheduledById: userId, previousStartsAt: slot.startsAt, previousEndsAt: slot.endsAt }
                : {}),
            },
          });
        } else {
          await tx.batchSchedule.create({
            data: {
              batchId: b.id,
              title: lecture.title,
              subject: lecture.chapter.subject.title,
              topic: lecture.chapter.title,
              durationMinutes,
              type: "LIVE_CLASS",
              classMode: RECORDED_CLASS_MODE,
              status: "SCHEDULED",
              lectureId: lecture.id,
              startsAt,
              endsAt,
              notes: "Recorded lecture — plays live at this time.",
              createdById: userId,
            },
          });
        }
      }
      // Scheduled = released at that time: the lecture is published (students cannot play it before the slot).
      if (lecture.status !== "PUBLISHED") await tx.lecture.update({ where: { id: lecture.id }, data: { status: "PUBLISHED" } });
      if (!media.publishedAt) {
        await tx.recordedLectureMedia.update({ where: { lectureId: lecture.id }, data: { publishedAt: new Date(), updatedById: userId } });
      }
    });

    await prisma.auditLog
      .create({
        data: {
          userId,
          action: "RECORDED_LECTURE_SCHEDULE",
          entityType: "Lecture",
          entityId: lecture.id,
          metadata: { startsAt: startsAt.toISOString(), batches: batches.map((b) => b.id) },
        },
      })
      .catch(() => null);

    const finalSlots = await slotsOf(lecture.id);

    // Notify the eligible students of each batch that a recorded class is now
    // available in their schedule. A recorded lecture plays live in its slot,
    // so it is announced exactly like a live class (CLASS_SCHEDULED auto-queues
    // the 15m/5m reminders + the premiere "started" alert, keyed on the slot),
    // and a moved slot mirrors the live-class reschedule path. Failure here
    // never blocks scheduling.
    try {
      const { triggerNotificationEvent } = await import("@/lib/notifications/engine");
      const { enqueueScheduledNotification, cancelScheduledNotifications } = await import("@/lib/notifications/scheduler");
      const { NotificationType, NotificationCategory, NotificationPriority, NotificationTargetType } = await import("@/lib/notifications/types");

      const prevStartMsByBatch = new Map(existing.map((e) => [e.batchId, e.startsAt.getTime()]));
      const deepLink = `/recorded-lectures/${lecture.id}`;
      const subject = lecture.chapter.subject.title;
      const timeStr = startsAt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
      const dateStr = startsAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", month: "short", day: "numeric" });
      const nowTs = Date.now();

      for (const b of batches) {
        const slot = finalSlots.find((s) => s.batchId === b.id);
        if (!slot) continue;
        const prevMs = prevStartMsByBatch.get(b.id);
        const isNew = prevMs === undefined;
        const moved = prevMs !== undefined && prevMs !== startsAt.getTime();
        if (!isNew && !moved) continue; // same slot, same time — nothing to announce

        const baseMetadata = {
          classId: slot.id,
          className: lecture.title,
          batchName: b.name,
          startsAt: startsAt.toISOString(),
        };

        if (isNew) {
          await triggerNotificationEvent({
            eventType: NotificationType.CLASS_SCHEDULED,
            category: NotificationCategory.CLASSES,
            priority: NotificationPriority.NORMAL,
            entityId: slot.id,
            classId: slot.id,
            batchId: b.id,
            title: `New Recorded Class: ${lecture.title}`,
            body: `A recorded ${subject} class is scheduled for ${dateStr} at ${timeStr}. It plays live at that time.`,
            deepLink,
            actionType: "VIEW_CLASS",
            actionUrl: deepLink,
            metadata: baseMetadata,
            idempotencyKey: `recorded-class-scheduled:${slot.id}`,
          });
        } else {
          // Moved: invalidate the old reminder + start jobs, announce the new
          // time, and re-queue the companions for it (upsert keeps one row each).
          await cancelScheduledNotifications(NotificationType.CLASS_REMINDER_15_MIN, slot.id).catch(() => {});
          await cancelScheduledNotifications(NotificationType.CLASS_STARTED, slot.id).catch(() => {});

          await triggerNotificationEvent({
            eventType: NotificationType.CLASS_RESCHEDULED,
            category: NotificationCategory.CLASSES,
            priority: NotificationPriority.NORMAL,
            entityId: slot.id,
            classId: slot.id,
            batchId: b.id,
            title: `Recorded Class Rescheduled: ${lecture.title}`,
            body: `Your recorded ${subject} class has been rescheduled to ${dateStr} at ${timeStr}.`,
            deepLink,
            actionType: "VIEW_CLASS",
            actionUrl: deepLink,
            metadata: baseMetadata,
            idempotencyKey: `recorded-class-rescheduled:${slot.id}:${startsAt.getTime()}`,
          });

          const reminder15 = startsAt.getTime() - 15 * 60 * 1000;
          const reminder5 = startsAt.getTime() - 5 * 60 * 1000;
          if (reminder15 > nowTs) {
            await enqueueScheduledNotification({
              eventType: NotificationType.CLASS_REMINDER_15_MIN,
              entityId: slot.id,
              targetType: NotificationTargetType.BATCH,
              targetId: b.id,
              payload: {
                title: `Class starting in 15 minutes!`,
                body: `${lecture.title} starts in 15 minutes. Keep your notes ready.`,
                deepLink,
                actionType: "JOIN_CLASS",
                actionUrl: deepLink,
                category: NotificationCategory.CLASSES,
                priority: NotificationPriority.HIGH,
                batchId: b.id,
                metadata: baseMetadata,
              },
              executeAt: new Date(reminder15),
              idempotencyKey: `class-reminder-15m:${slot.id}`,
            });
          }
          if (reminder5 > nowTs) {
            await enqueueScheduledNotification({
              eventType: NotificationType.CLASS_REMINDER_15_MIN,
              entityId: slot.id,
              targetType: NotificationTargetType.BATCH,
              targetId: b.id,
              payload: {
                title: `Class starting in 5 minutes!`,
                body: `${lecture.title} starts in 5 minutes. Get ready!`,
                deepLink,
                actionType: "JOIN_CLASS",
                actionUrl: deepLink,
                category: NotificationCategory.CLASSES,
                priority: NotificationPriority.HIGH,
                batchId: b.id,
                metadata: baseMetadata,
              },
              executeAt: new Date(reminder5),
              idempotencyKey: `class-reminder-5m:${slot.id}`,
            });
          }
          if (startsAt.getTime() > nowTs) {
            await enqueueScheduledNotification({
              eventType: NotificationType.CLASS_STARTED,
              entityId: slot.id,
              targetType: NotificationTargetType.BATCH,
              targetId: b.id,
              payload: {
                title: `Class started!`,
                body: `Your recorded class "${lecture.title}" is now playing. Join now!`,
                deepLink,
                actionType: "JOIN_CLASS",
                actionUrl: deepLink,
                category: NotificationCategory.CLASSES,
                priority: NotificationPriority.HIGH,
                batchId: b.id,
                metadata: baseMetadata,
              },
              executeAt: startsAt,
              idempotencyKey: `class-started:${slot.id}`,
            });
          }
        }
      }
    } catch (notifyErr) {
      console.error("[recorded_lecture_schedule_notify_error]", notifyErr);
    }

    return apiSuccess({ slots: finalSlots, batches: allowed });
  } catch (error) {
    return recordedApiError(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const userId = await requireUserId();
    if (!(await canManageRecordedLectures(userId))) throw new ForbiddenError();
    const slotId = request.nextUrl.searchParams.get("slot");
    if (!slotId) return apiError("Choose the slot to remove.", 400);
    const slot = await prisma.batchSchedule.findFirst({ where: { id: slotId, lectureId: params.id, classMode: RECORDED_CLASS_MODE }, select: { id: true, startsAt: true } });
    if (!slot) return apiError("Slot not found.", 404);
    // Not started: removed from the timetable. Started or over (students may have watched it): marked cancelled.
    if (slot.startsAt.getTime() > Date.now()) await prisma.batchSchedule.delete({ where: { id: slot.id } });
    else await prisma.batchSchedule.update({ where: { id: slot.id }, data: { status: "CANCELLED" } });
    await prisma.auditLog
      .create({ data: { userId, action: "RECORDED_LECTURE_UNSCHEDULE", entityType: "Lecture", entityId: params.id, metadata: { slotId } } })
      .catch(() => null);
    const lecture = await lectureFor(params.id);
    return apiSuccess({ slots: await slotsOf(params.id), batches: lecture ? await lectureBatches(lecture) : [] });
  } catch (error) {
    return recordedApiError(error);
  }
}
