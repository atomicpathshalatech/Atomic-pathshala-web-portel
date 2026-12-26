import "server-only";
import { prisma } from "@/lib/db";
import { NotificationCategory, NotificationPriority, NotificationType } from "./types";
import { triggerNotificationEvent } from "./engine";
import { toISTDateKey, getISTDayBounds } from "@/lib/attendance/streak-engine";
import { NOT_RECORDED_SLOT } from "@/lib/recorded-lectures/visibility";

/**
 * Part D — personalized "today's class schedule" push, sent every morning
 * (08:00 IST, see vercel.json). Built per student from their ACTIVE batch
 * enrollments and the real BatchSchedule rows for today:
 *  - rescheduled classes already carry their latest startsAt (the reschedule
 *    route updates the row in place), so they show at the new time;
 *  - CANCELLED and recorded/test-lab slots are excluded;
 *  - a student with no classes today gets the honest "no classes" message.
 *
 * Delivered as NotificationType.GENERAL (NOT CLASS_SCHEDULED — that would make
 * the engine auto-queue reminder jobs) with the CLASSES category.
 */
function fmtTime(d: Date): string {
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export async function sendMorningScheduleForAllActiveStudents(
  refDate: Date = new Date()
): Promise<{ sent: number; students: number }> {
  const dateKey = toISTDateKey(refDate);
  const { start, end } = getISTDayBounds(dateKey);

  const students = await prisma.student.findMany({
    where: {
      user: { status: "ACTIVE" },
      batchEnrollments: { some: { status: "ACTIVE" } },
    },
    select: {
      id: true,
      userId: true,
      batchEnrollments: { where: { status: "ACTIVE" }, select: { batchId: true } },
    },
  });
  if (students.length === 0) return { sent: 0, students: 0 };

  const allBatchIds = Array.from(
    new Set(students.flatMap((s) => s.batchEnrollments.map((e) => e.batchId)))
  );
  if (allBatchIds.length === 0) return { sent: 0, students: students.length };

  const slots = await prisma.batchSchedule.findMany({
    where: {
      batchId: { in: allBatchIds },
      startsAt: { gte: start, lte: end },
      status: { not: "CANCELLED" },
      isTest: false,
      ...NOT_RECORDED_SLOT,
    },
    orderBy: { startsAt: "asc" },
    select: {
      id: true,
      batchId: true,
      title: true,
      subject: true,
      topic: true,
      startsAt: true,
      teacher: { select: { displayName: true, user: { select: { name: true } } } },
    },
  });

  type Slot = (typeof slots)[number];
  const byBatch = new Map<string, Slot[]>();
  for (const s of slots) {
    const arr = byBatch.get(s.batchId) || [];
    arr.push(s);
    byBatch.set(s.batchId, arr);
  }

  let sent = 0;
  for (const student of students) {
    if (!student.userId) continue;

    // Gather this student's classes across all their active batches, de-duped
    // by schedule id, ordered by start time.
    const seen = new Set<string>();
    const mine: Slot[] = [];
    for (const e of student.batchEnrollments) {
      for (const slot of byBatch.get(e.batchId) || []) {
        if (!seen.has(slot.id)) {
          seen.add(slot.id);
          mine.push(slot);
        }
      }
    }
    mine.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

    let body: string;
    if (mine.length === 0) {
      body =
        "You have no scheduled classes today. Use this time for revision and practice. ✏️";
    } else {
      const list = mine
        .map((slot, idx) => {
          const subject = slot.subject || slot.title || "Class";
          const teacher = slot.teacher?.displayName || slot.teacher?.user?.name || null;
          const parts = [`${idx + 1}. ${subject} — ${fmtTime(slot.startsAt)}`];
          if (slot.topic) parts.push(`   Topic: ${slot.topic}`);
          if (teacher) parts.push(`   Teacher: ${teacher}`);
          return parts.join("\n");
        })
        .join("\n");
      body = `Your class schedule for today (${mine.length} ${mine.length === 1 ? "class" : "classes"}):\n\n${list}`;
    }

    const res = await triggerNotificationEvent({
      eventType: NotificationType.GENERAL,
      category: NotificationCategory.CLASSES,
      priority: NotificationPriority.NORMAL,
      recipientUserIds: [student.userId],
      title: "Good Morning! ☀️",
      body,
      deepLink: "/schedule",
      actionType: "VIEW_SCHEDULE",
      actionUrl: "/schedule",
      metadata: {
        reportType: "DAILY_MORNING_SCHEDULE",
        date: dateKey,
        totalClasses: mine.length,
      },
      idempotencyKey: `morning-schedule:${student.userId}:${dateKey}`,
    });
    if (!res.skipped) sent++;
  }

  return { sent, students: students.length };
}
