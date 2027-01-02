import { prisma } from "@/lib/db";
import { WhatsAppMessageType, WhatsAppQueueStatus } from "@prisma/client";
import { sendWhatsAppMessage, sanitizeIndianPhoneNumber } from "./provider";
import { getWhatsAppSettings } from "./settings";
import { evaluateSend, readAuthorization, type SendAuthorization } from "@/lib/messaging/send-gate";
import { refreshCampaignProgress } from "./campaign-runner";

/** Start of the current IST day, as a UTC Date (for the daily send cap). */
function istDayStart(now: Date): Date {
  const IST_OFFSET = 5.5 * 60 * 60 * 1000;
  const ist = new Date(now.getTime() + IST_OFFSET);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - IST_OFFSET);
}

export interface QueueMessageOptions {
  recipientPhone: string;
  recipientName?: string | null;
  messageType: WhatsAppMessageType;
  templateName?: string | null;
  templateData?: Record<string, any> | null;
  bodyText: string;
  idempotencyKey: string;
  scheduledFor?: Date;
  metadata?: Record<string, any> | null;
  /** Proof a staff member pressed Send. Absent => blocked & recorded SKIPPED. */
  sendAuthorization?: SendAuthorization | null;
}

/**
 * Enqueue a message with strict idempotency.
 * If a message with the same idempotency key already exists, returns the existing record.
 */
export async function queueWhatsAppMessage(options: QueueMessageOptions) {
  const { isValid, cleanPhone, formattedE164 } = sanitizeIndianPhoneNumber(options.recipientPhone);
  const targetPhone = isValid ? formattedE164 : options.recipientPhone;

  try {
    const existing = await prisma.whatsAppMessageQueue.findUnique({
      where: { idempotencyKey: options.idempotencyKey },
    });

    if (existing) {
      return { queueItem: existing, isNew: false };
    }

    // HUMAN-SEND GATE at enqueue time. Without a staff Send authorization the
    // message is never queued as PENDING; instead we store a SKIPPED row as an
    // audit trail, which the worker will never dispatch.
    const gate = await evaluateSend(options.sendAuthorization);
    const baseData = {
      recipientPhone: targetPhone,
      recipientName: options.recipientName || null,
      messageType: options.messageType,
      templateName: options.templateName || null,
      templateData: options.templateData || undefined,
      bodyText: options.bodyText,
      idempotencyKey: options.idempotencyKey,
      scheduledFor: options.scheduledFor || new Date(),
    };

    if (!gate.allowed) {
      const skippedItem = await prisma.whatsAppMessageQueue.create({
        data: {
          ...baseData,
          status: WhatsAppQueueStatus.SKIPPED,
          errorMessage: gate.message || gate.reason,
          metadata: options.metadata || undefined,
        },
      });
      return { queueItem: skippedItem, isNew: true, skipped: true as const };
    }

    const queueItem = await prisma.whatsAppMessageQueue.create({
      data: {
        ...baseData,
        status: WhatsAppQueueStatus.PENDING,
        // Persist the authorization so the worker can re-verify at dispatch.
        metadata: {
          ...(options.metadata || {}),
          sendAuthorization: options.sendAuthorization
            ? {
                pressedByUserId: options.sendAuthorization.pressedByUserId,
                pressedAt:
                  options.sendAuthorization.pressedAt instanceof Date
                    ? options.sendAuthorization.pressedAt.toISOString()
                    : options.sendAuthorization.pressedAt,
              }
            : null,
        } as Record<string, any>,
      },
    });

    // Also auto-upsert into WhatsAppContact for analytics & campaign mapping
    if (isValid) {
      await prisma.whatsAppContact.upsert({
        where: { phone: targetPhone },
        update: {
          cleanPhone,
          name: options.recipientName || undefined,
        },
        create: {
          phone: targetPhone,
          cleanPhone,
          name: options.recipientName || "Contact",
          source: "STUDENT_SYNC",
        },
      }).catch((e) => console.warn("[WHATSAPP_CONTACT_UPSERT_WARN]", e));
    }

    return { queueItem, isNew: true };
  } catch (error: any) {
    // Catch unique constraint race condition
    if (error?.code === "P2002") {
      const existing = await prisma.whatsAppMessageQueue.findUnique({
        where: { idempotencyKey: options.idempotencyKey },
      });
      return { queueItem: existing, isNew: false };
    }
    throw error;
  }
}

const LEASE_MS = 3 * 60_000; // a claimed row is re-claimable only after this

/**
 * Background worker to dispatch pending messages from the WhatsApp queue.
 *
 * Phase 4 reliability:
 *  - lock + lease: a claimed row gets a leaseUntil; a PROCESSING row is only
 *    re-claimed once its lease expires (a crashed worker), so a healthy in-flight
 *    row is never dispatched twice (fixes the double-send on overlapping runs).
 *  - respects a paused/cancelled campaign at dispatch time.
 *  - stays under the per-IST-day account cap; leftover waits for the next day.
 *  - paces sends under the per-second limit.
 */
export async function processWhatsAppQueue(batchSize: number = 25) {
  const now = new Date();
  const settings = await getWhatsAppSettings();
  const dailyLimit = Math.max(0, settings.dailyMessageLimit ?? 1000);
  const perSecond = Math.max(1, settings.perSecondLimit ?? 10);
  const paceMs = Math.ceil(1000 / perSecond);

  // Daily cap: count what has actually been sent so far this IST day.
  const dayStart = istDayStart(now);
  const sentToday = await prisma.whatsAppMessageQueue.count({
    where: {
      sentAt: { gte: dayStart },
      status: { in: [WhatsAppQueueStatus.SENT, WhatsAppQueueStatus.DELIVERED, WhatsAppQueueStatus.READ] },
    },
  });
  let remainingToday = dailyLimit - sentToday;
  if (remainingToday <= 0) {
    return { processed: 0, succeeded: 0, failed: 0, dailyLimitReached: true, remainingToday: 0 };
  }

  // Claimable: PENDING now due, OR a PROCESSING row whose lease has expired.
  const items = await prisma.whatsAppMessageQueue.findMany({
    where: {
      attempts: { lt: 3 },
      OR: [
        { status: WhatsAppQueueStatus.PENDING, scheduledFor: { lte: now } },
        { status: WhatsAppQueueStatus.PROCESSING, leaseUntil: { lt: now } },
      ],
    },
    take: Math.min(batchSize, remainingToday),
    orderBy: { scheduledFor: "asc" },
  });

  if (items.length === 0) {
    return { processed: 0, succeeded: 0, failed: 0, remainingToday };
  }

  // Preload the status of every campaign referenced in this batch, so we can
  // honour Pause / Cancel without a query per row.
  const campaignIds = Array.from(
    new Set(
      items
        .map((it) => (it.metadata as any)?.campaignId)
        .filter((v): v is string => typeof v === "string")
    )
  );
  const campaignStatus = new Map<string, string>();
  if (campaignIds.length > 0) {
    const rows = await prisma.whatsAppCampaign.findMany({
      where: { id: { in: campaignIds } },
      select: { id: true, status: true },
    });
    for (const r of rows) campaignStatus.set(r.id, r.status);
  }

  let succeeded = 0;
  let failed = 0;
  const touchedCampaigns = new Set<string>();

  for (const item of items) {
    if (remainingToday <= 0) break;

    // Atomically claim with a lease. For a PROCESSING row we also require the
    // lease to still be expired, so two workers can never both claim it.
    const leaseUntil = new Date(Date.now() + LEASE_MS);
    const claim = await prisma.whatsAppMessageQueue.updateMany({
      where: {
        id: item.id,
        status: item.status,
        ...(item.status === WhatsAppQueueStatus.PROCESSING ? { leaseUntil: { lt: now } } : {}),
      },
      data: { status: WhatsAppQueueStatus.PROCESSING, leaseUntil, attempts: { increment: 1 } },
    });
    if (claim.count === 0) continue; // another worker got it

    const campaignId = (item.metadata as any)?.campaignId as string | undefined;

    // Respect a paused / cancelled campaign.
    if (campaignId) {
      const st = campaignStatus.get(campaignId);
      if (st === "PAUSED") {
        // Release the claim back to PENDING and refund the attempt.
        await prisma.whatsAppMessageQueue.update({
          where: { id: item.id },
          data: { status: WhatsAppQueueStatus.PENDING, leaseUntil: null, attempts: { decrement: 1 } },
        });
        continue;
      }
      if (st === "CANCELLED") {
        await prisma.whatsAppMessageQueue.update({
          where: { id: item.id },
          data: { status: WhatsAppQueueStatus.CANCELLED, leaseUntil: null },
        });
        await prisma.whatsAppCampaignRecipient.updateMany({
          where: { queueMessageId: item.id },
          data: { status: WhatsAppQueueStatus.CANCELLED },
        });
        touchedCampaigns.add(campaignId);
        continue;
      }
    }

    // Respect opt-outs: never message a contact who replied STOP.
    const optedOut = await prisma.whatsAppContact
      .findUnique({ where: { phone: item.recipientPhone }, select: { status: true } })
      .then((c) => c?.status === "OPTED_OUT")
      .catch(() => false);
    if (optedOut) {
      await prisma.whatsAppMessageQueue.update({
        where: { id: item.id },
        data: { status: WhatsAppQueueStatus.SKIPPED, leaseUntil: null, errorMessage: "Recipient opted out (STOP)" },
      });
      if (campaignId) {
        await prisma.whatsAppCampaignRecipient.updateMany({
          where: { queueMessageId: item.id },
          data: { status: WhatsAppQueueStatus.SKIPPED, errorMessage: "Recipient opted out (STOP)" },
        });
        touchedCampaigns.add(campaignId);
      }
      continue;
    }

    // Phase 5: the campaign image header + tracked button suffix ride in
    // metadata (they are not body params). Thread them to the provider.
    const md = (item.metadata as Record<string, any> | null) || {};
    try {
      const result = await sendWhatsAppMessage({
        to: item.recipientPhone,
        recipientName: item.recipientName || undefined,
        templateName: item.templateName || undefined,
        templateParams: item.templateData as any,
        bodyText: item.bodyText,
        mediaUrl: md.mediaUrl || undefined,
        headerFormat: md.headerFormat || undefined,
        buttonUrlSuffix: md.buttonUrlSuffix || undefined,
        templateLang: md.templateLang || undefined,
        idempotencyKey: item.idempotencyKey,
        metadata: item.metadata as any,
        // Re-verify at dispatch: rows queued before this deploy (and any
        // automatic row) carry no authorization and are blocked here, so they
        // never go out even though they sit in the queue as PENDING.
        sendAuthorization: readAuthorization(item.metadata),
      });

      // Blocked by the human-send gate — mark SKIPPED, never retry.
      if (result.skipped || result.status === "SKIPPED") {
        await prisma.whatsAppMessageQueue.update({
          where: { id: item.id },
          data: {
            status: WhatsAppQueueStatus.SKIPPED,
            leaseUntil: null,
            errorMessage: result.error || "Blocked by human-send gate",
          },
        });
        if (campaignId) {
          await prisma.whatsAppCampaignRecipient.updateMany({
            where: { queueMessageId: item.id },
            data: { status: WhatsAppQueueStatus.SKIPPED, errorMessage: result.error || "Blocked by human-send gate" },
          });
          touchedCampaigns.add(campaignId);
        }
        continue;
      }

      if (result.success) {
        const sentAt = new Date();
        await prisma.whatsAppMessageQueue.update({
          where: { id: item.id },
          data: {
            status: WhatsAppQueueStatus.SENT,
            sentAt,
            leaseUntil: null,
            providerResponse: {
              ...(result.rawResponse && typeof result.rawResponse === "object" ? result.rawResponse : {}),
              messageId: result.messageId,
            },
            errorMessage: null,
          },
        });
        if (campaignId) {
          await prisma.whatsAppCampaignRecipient.updateMany({
            where: { queueMessageId: item.id },
            data: { status: WhatsAppQueueStatus.SENT, sentAt, errorMessage: null },
          });
          touchedCampaigns.add(campaignId);
        }
        succeeded++;
        remainingToday--;
        await new Promise((r) => setTimeout(r, paceMs)); // per-second pacing
      } else {
        const isFinalAttempt = item.attempts + 1 >= item.maxAttempts;
        await prisma.whatsAppMessageQueue.update({
          where: { id: item.id },
          data: {
            status: isFinalAttempt ? WhatsAppQueueStatus.FAILED : WhatsAppQueueStatus.PENDING,
            failedAt: new Date(),
            leaseUntil: null,
            errorMessage: result.error || "Unknown dispatch failure",
            providerResponse: result.rawResponse || undefined,
            scheduledFor: new Date(Date.now() + (item.attempts + 1) * 2 * 60_000), // exponential retry
          },
        });
        if (campaignId && isFinalAttempt) {
          await prisma.whatsAppCampaignRecipient.updateMany({
            where: { queueMessageId: item.id },
            data: { status: WhatsAppQueueStatus.FAILED, errorMessage: result.error || "Unknown dispatch failure" },
          });
          touchedCampaigns.add(campaignId);
        }
        failed++;
      }
    } catch (err: any) {
      await prisma.whatsAppMessageQueue.update({
        where: { id: item.id },
        data: {
          status: WhatsAppQueueStatus.FAILED,
          failedAt: new Date(),
          leaseUntil: null,
          errorMessage: err.message || "Queue processor exception",
        },
      });
      if (campaignId) {
        await prisma.whatsAppCampaignRecipient.updateMany({
          where: { queueMessageId: item.id },
          data: { status: WhatsAppQueueStatus.FAILED, errorMessage: err.message || "Queue processor exception" },
        });
        touchedCampaigns.add(campaignId);
      }
      failed++;
    }
  }

  // Roll the results up into campaign counters + auto-complete / auto-pause.
  for (const cid of touchedCampaigns) {
    await refreshCampaignProgress(cid).catch((e) => console.warn("[CAMPAIGN_PROGRESS_WARN]", e));
  }

  return { processed: items.length, succeeded, failed, remainingToday };
}

/**
 * Event Trigger: Reschedule Notification to enrolled students & assigned teacher
 */
export async function triggerClassRescheduledWhatsApp(
  scheduleId: string,
  oldStartsAt: Date,
  _oldEndsAt: Date
) {
  const settings = await getWhatsAppSettings();
  if (!settings.rescheduleAlertEnabled) return;

  const schedule = await prisma.batchSchedule.findUnique({
    where: { id: scheduleId },
    include: {
      batch: {
        include: {
          enrollments: {
            where: { status: "ACTIVE" },
            include: { student: { include: { user: true } } },
          },
        },
      },
      teacher: { include: { user: true } },
    },
  });

  if (!schedule) return;

  const dateFmt = (d: Date) =>
    d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
  const timeFmt = (d: Date) =>
    d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });

  const oldTimeStr = `${dateFmt(oldStartsAt)} at ${timeFmt(oldStartsAt)}`;
  const newTimeStr = `${dateFmt(schedule.startsAt)} at ${timeFmt(schedule.startsAt)}`;
  const teacherName = schedule.teacher?.user?.name || "Faculty";
  const classTitle = schedule.topic || schedule.title;

  const studentMessage = `*ATOMIC PATHSHALA — CLASS RESCHEDULED*\n\nDear Student,\nYour live class has been rescheduled.\n\n*Class:* ${classTitle}\n*Subject:* ${schedule.subject || "General"}\n*Teacher:* ${teacherName}\n*Old Time:* ${oldTimeStr}\n*New Time:* ${newTimeStr}\n*Batch:* ${schedule.batch.name}\n${schedule.youtubeUrl ? `*Join Link:* ${schedule.youtubeUrl}\n` : ""}\nPlease join 5 minutes prior to start time.\n\n_Team Atomic Pathshala_`;

  // 1. Queue message for all active students in batch
  for (const enrollment of schedule.batch.enrollments) {
    const studentUser = enrollment.student.user;
    if (!studentUser.phone) continue;

    const { isValid } = sanitizeIndianPhoneNumber(studentUser.phone);
    if (!isValid) continue;

    await queueWhatsAppMessage({
      recipientPhone: studentUser.phone,
      recipientName: studentUser.name,
      messageType: WhatsAppMessageType.CLASS_RESCHEDULED,
      bodyText: studentMessage,
      idempotencyKey: `student:${enrollment.studentId}:rescheduled:${schedule.id}:${schedule.startsAt.getTime()}`,
      metadata: { scheduleId: schedule.id, batchId: schedule.batchId },
    });
  }

  // 2. Queue message for Teacher
  if (schedule.teacher?.user?.phone) {
    const teacherMessage = `*ATOMIC PATHSHALA — CLASS RESCHEDULED*\n\nDear ${teacherName},\nYour class has been rescheduled:\n\n*Class:* ${classTitle}\n*Batch:* ${schedule.batch.name}\n*Old Time:* ${oldTimeStr}\n*New Time:* ${newTimeStr}\n${schedule.youtubeUrl ? `*YouTube Link:* ${schedule.youtubeUrl}\n` : ""}\nPlease ensure your teaching setup is ready.`;

    await queueWhatsAppMessage({
      recipientPhone: schedule.teacher.user.phone,
      recipientName: teacherName,
      messageType: WhatsAppMessageType.CLASS_RESCHEDULED,
      bodyText: teacherMessage,
      idempotencyKey: `teacher:${schedule.teacher.id}:rescheduled:${schedule.id}:${schedule.startsAt.getTime()}`,
      metadata: { scheduleId: schedule.id, teacherId: schedule.teacher.id },
    });
  }
}

/**
 * Event Trigger: Class Cancellation notification to enrolled students
 */
export async function triggerClassCancelledWhatsApp(scheduleId: string) {
  const settings = await getWhatsAppSettings();
  if (!settings.cancelAlertEnabled) return;

  const schedule = await prisma.batchSchedule.findUnique({
    where: { id: scheduleId },
    include: {
      batch: {
        include: {
          enrollments: {
            where: { status: "ACTIVE" },
            include: { student: { include: { user: true } } },
          },
        },
      },
      teacher: { include: { user: true } },
    },
  });

  if (!schedule) return;

  const dateFmt = (d: Date) =>
    d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
  const timeFmt = (d: Date) =>
    d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });

  const scheduledTimeStr = `${dateFmt(schedule.startsAt)} at ${timeFmt(schedule.startsAt)}`;
  const teacherName = schedule.teacher?.user?.name || "Faculty";
  const classTitle = schedule.topic || schedule.title;

  const message = `*ATOMIC PATHSHALA — CLASS CANCELLED*\n\nDear Student,\nYour scheduled class has been cancelled.\n\n*Class:* ${classTitle}\n*Subject:* ${schedule.subject || "General"}\n*Teacher:* ${teacherName}\n*Scheduled Time:* ${scheduledTimeStr}\n*Batch:* ${schedule.batch.name}\n\nWe apologize for the inconvenience. Revised timetable will be updated soon.\n\n_Team Atomic Pathshala_`;

  for (const enrollment of schedule.batch.enrollments) {
    const studentUser = enrollment.student.user;
    if (!studentUser.phone) continue;

    const { isValid } = sanitizeIndianPhoneNumber(studentUser.phone);
    if (!isValid) continue;

    await queueWhatsAppMessage({
      recipientPhone: studentUser.phone,
      recipientName: studentUser.name,
      messageType: WhatsAppMessageType.CLASS_CANCELLED,
      bodyText: message,
      idempotencyKey: `student:${enrollment.studentId}:cancelled:${schedule.id}`,
      metadata: { scheduleId: schedule.id, batchId: schedule.batchId },
    });
  }
}

/**
 * Event Trigger: Doubt Booking confirmation to student & teacher
 */
export async function triggerDoubtBookingWhatsApp(bookingId: string) {
  const settings = await getWhatsAppSettings();
  if (!settings.doubtConfirmationEnabled) return;

  const booking = await prisma.doubtBooking.findUnique({
    where: { id: bookingId },
    include: {
      slot: true,
      student: { include: { user: true } },
      teacher: { include: { user: true } },
    },
  });

  if (!booking) return;

  const dateFmt = (d: Date) =>
    d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
  const timeFmt = (d: Date) =>
    d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });

  const slotTimeStr = `${dateFmt(booking.slot.startTime)} at ${timeFmt(booking.slot.startTime)}`;
  const studentName = booking.student.user.name || "Student";
  const teacherName = booking.teacher.user.name || "Faculty";

  // 1. Student Confirmation
  if (booking.student.user.phone) {
    const studentMsg = `*ATOMIC PATHSHALA — DOUBT SESSION CONFIRMED*\n\nDear ${studentName},\nYour 1-on-1 doubt session is confirmed.\n\n*Faculty:* ${teacherName}\n*Date & Time:* ${slotTimeStr}\n*Topic:* ${booking.topic || "General Academic Doubt"}\n\nPlease keep your questions ready.\n\n_Team Atomic Pathshala_`;

    await queueWhatsAppMessage({
      recipientPhone: booking.student.user.phone,
      recipientName: studentName,
      messageType: WhatsAppMessageType.DOUBT_CONFIRMATION,
      bodyText: studentMsg,
      idempotencyKey: `student:${booking.studentId}:doubt_booked:${booking.id}`,
      metadata: { bookingId: booking.id },
    });
  }

  // 2. Teacher Notification
  if (booking.teacher.user.phone) {
    const teacherMsg = `*ATOMIC PATHSHALA — NEW DOUBT SESSION*\n\nDear ${teacherName},\nA student has booked a doubt slot with you:\n\n*Student:* ${studentName}\n*Date & Time:* ${slotTimeStr}\n*Topic:* ${booking.topic || "General Doubt"}\n\nPlease check your faculty portal for details.`;

    await queueWhatsAppMessage({
      recipientPhone: booking.teacher.user.phone,
      recipientName: teacherName,
      messageType: WhatsAppMessageType.DOUBT_CONFIRMATION,
      bodyText: teacherMsg,
      idempotencyKey: `teacher:${booking.teacherId}:doubt_booked:${booking.id}`,
      metadata: { bookingId: booking.id },
    });
  }
}
