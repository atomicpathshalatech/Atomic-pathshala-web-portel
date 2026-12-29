import "server-only";

/**
 * Shared "a live class was scheduled / rescheduled" notifications for the
 * chapter→lecture flows (the way teachers actually put classes on the
 * timetable). The dedicated `batches/[id]/schedule` routes already notify; the
 * chapter-lecture create/reschedule/submit paths did not, so neither the
 * "New Class" / "Rescheduled" alert nor the 15m/5m/started reminders were ever
 * sent for classes scheduled that way.
 *
 * Every idempotency key here matches the keys the central engine and the
 * batches schedule routes use (`class-scheduled:<slot>`, `class-reminder-15m/
 * 5m:<slot>`, `class-started:<slot>`), so the same class announced from two
 * entry points is de-duplicated, never doubled.
 *
 * `immediate` controls the one-time "New Class Scheduled" blast:
 *  - true  → a single class the teacher just added/moved: blast now.
 *  - false → bulk chapter submit (many classes at once): queue the timed
 *            reminders only, so students are not spammed with N blasts; the
 *            8 AM morning digest already lists the day's classes.
 */

export interface ClassSlotInfo {
  slotId: string;
  batchId: string;
  startsAt: Date;
  title: string;
  subject?: string | null;
}

function deepLinkFor(slotId: string): string {
  return `/live-class/${slotId}`;
}

/** Queue (upsert) the 15m + 5m + at-start alerts for one future class slot. */
export async function queueClassReminders(info: ClassSlotInfo): Promise<void> {
  const { enqueueScheduledNotification } = await import("./scheduler");
  const { NotificationType, NotificationCategory, NotificationPriority, NotificationTargetType } = await import("./types");

  const now = Date.now();
  const startMs = info.startsAt.getTime();
  const deepLink = deepLinkFor(info.slotId);
  const metadata = { classId: info.slotId, className: info.title, startsAt: info.startsAt.toISOString() };

  const base = (title: string, body: string, key: string, executeAtMs: number) =>
    enqueueScheduledNotification({
      eventType: NotificationType.CLASS_REMINDER_15_MIN,
      entityId: info.slotId,
      targetType: NotificationTargetType.BATCH,
      targetId: info.batchId,
      payload: {
        title,
        body,
        deepLink,
        actionType: "JOIN_CLASS",
        actionUrl: deepLink,
        category: NotificationCategory.CLASSES,
        priority: NotificationPriority.HIGH,
        batchId: info.batchId,
        metadata,
      },
      executeAt: new Date(executeAtMs),
      idempotencyKey: key,
    });

  const t15 = startMs - 15 * 60 * 1000;
  const t5 = startMs - 5 * 60 * 1000;

  if (t15 > now) {
    await base(`Class starting in 15 minutes!`, `${info.title} starts in 15 minutes. Keep your notes ready.`, `class-reminder-15m:${info.slotId}`, t15);
  }
  if (t5 > now) {
    await base(`Class starting in 5 minutes!`, `${info.title} starts in 5 minutes. Get ready!`, `class-reminder-5m:${info.slotId}`, t5);
  }
  if (startMs > now) {
    await enqueueScheduledNotification({
      eventType: NotificationType.CLASS_STARTED,
      entityId: info.slotId,
      targetType: NotificationTargetType.BATCH,
      targetId: info.batchId,
      payload: {
        title: `Class started!`,
        body: `Your live class "${info.title}" has started. Join now!`,
        deepLink,
        actionType: "JOIN_CLASS",
        actionUrl: deepLink,
        category: NotificationCategory.CLASSES,
        priority: NotificationPriority.HIGH,
        batchId: info.batchId,
        metadata,
      },
      executeAt: info.startsAt,
      idempotencyKey: `class-started:${info.slotId}`,
    });
  }
}

/**
 * Announce a newly scheduled class. `immediate` blasts the one-time "New Class
 * Scheduled" now (and the engine then auto-queues the companions); otherwise
 * only the timed reminders are queued (bulk submit).
 */
export async function notifyClassScheduled(info: ClassSlotInfo, opts: { immediate: boolean }): Promise<void> {
  try {
    if (!opts.immediate) {
      await queueClassReminders(info);
      return;
    }
    const { triggerNotificationEvent } = await import("./engine");
    const { NotificationType, NotificationCategory, NotificationPriority } = await import("./types");
    const subject = info.subject || "live";
    const timeStr = info.startsAt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
    const dateStr = info.startsAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", month: "short", day: "numeric" });
    await triggerNotificationEvent({
      eventType: NotificationType.CLASS_SCHEDULED,
      category: NotificationCategory.CLASSES,
      priority: NotificationPriority.NORMAL,
      entityId: info.slotId,
      classId: info.slotId,
      batchId: info.batchId,
      title: `New Class Scheduled: ${info.title}`,
      body: `Your ${subject} class is scheduled for ${dateStr} at ${timeStr}.`,
      deepLink: deepLinkFor(info.slotId),
      actionType: "VIEW_CLASS",
      actionUrl: deepLinkFor(info.slotId),
      metadata: { classId: info.slotId, className: info.title, startsAt: info.startsAt.toISOString() },
      idempotencyKey: `class-scheduled:${info.slotId}`,
    });
    // triggerNotificationEvent auto-queues the 15m/5m/started companions for
    // CLASS_SCHEDULED, so no explicit queueClassReminders call is needed here.
  } catch (err) {
    console.error("[notify_class_scheduled_error]", err);
  }
}

/** Announce a moved class: cancel the old companions, blast the new time, re-queue. */
export async function notifyClassRescheduled(info: ClassSlotInfo): Promise<void> {
  try {
    const { triggerNotificationEvent } = await import("./engine");
    const { cancelScheduledNotifications } = await import("./scheduler");
    const { NotificationType, NotificationCategory, NotificationPriority } = await import("./types");

    await cancelScheduledNotifications(NotificationType.CLASS_REMINDER_15_MIN, info.slotId).catch(() => {});
    await cancelScheduledNotifications(NotificationType.CLASS_STARTED, info.slotId).catch(() => {});

    const subject = info.subject || "live";
    const timeStr = info.startsAt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
    const dateStr = info.startsAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", month: "short", day: "numeric" });

    await triggerNotificationEvent({
      eventType: NotificationType.CLASS_RESCHEDULED,
      category: NotificationCategory.CLASSES,
      priority: NotificationPriority.NORMAL,
      entityId: info.slotId,
      classId: info.slotId,
      batchId: info.batchId,
      title: `Class Rescheduled: ${info.title}`,
      body: `Your ${subject} class has been rescheduled to ${dateStr} at ${timeStr}.`,
      deepLink: deepLinkFor(info.slotId),
      actionType: "VIEW_CLASS",
      actionUrl: deepLinkFor(info.slotId),
      metadata: { classId: info.slotId, className: info.title, startsAt: info.startsAt.toISOString() },
      idempotencyKey: `class-rescheduled:${info.slotId}:${info.startsAt.getTime()}`,
    });

    await queueClassReminders(info);
  } catch (err) {
    console.error("[notify_class_rescheduled_error]", err);
  }
}
