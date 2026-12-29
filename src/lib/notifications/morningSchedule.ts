import "server-only";
import { prisma } from "@/lib/db";
import { NotificationCategory, NotificationPriority, NotificationType } from "./types";
import { triggerNotificationEvent } from "./engine";
import { toISTDateKey, getISTDayBounds } from "@/lib/attendance/streak-engine";
import { withoutUnchosenRecordedSlots } from "@/lib/recorded-lectures/viewers";

/**
 * Part D — personalized "today's class schedule" push, sent every morning
 * (08:00 IST, see vercel.json). Built per student from their ACTIVE batch
 * enrollments and the real BatchSchedule rows for today:
 *  - rescheduled classes already carry their latest startsAt (the reschedule
 *    route updates the row in place), so they show at the new time;
 *  - recorded premieres ARE included, but filtered per student by the
 *    per-chapter tick (withoutUnchosenRecordedSlots), so each student sees only
 *    the recorded classes they can actually watch;
 *  - CANCELLED and test-lab slots are excluded;
 *  - each class carries its link — the YouTube URL for a YouTube class, the
 *    in-app path otherwise;
 *  - a line nudges the student toward their ready practice quizzes;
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
    },
    orderBy: { startsAt: "asc" },
    select: {
      id: true,
      batchId: true,
      title: true,
      subject: true,
      topic: true,
      startsAt: true,
      classMode: true,
      lectureId: true,
      youtubeUrl: true,
      teacher: { select: { displayName: true, user: { select: { name: true } } } },
    },
  });

  // How many ready-to-attempt practice quizzes each student has, for the
  // engagement nudge (one grouped query, not one per student).
  const quizCountByUser = new Map<string, number>();
  const userIds = students.map((s) => s.userId).filter((id): id is string => Boolean(id));
  if (userIds.length) {
    try {
      const grouped = await prisma.practiceQuiz.groupBy({
        by: ["userId"],
        where: { userId: { in: userIds }, status: "COMPLETED" },
        _count: { _all: true },
      });
      for (const g of grouped) quizCountByUser.set(g.userId, g._count._all);
    } catch {
      // practice_quizzes table not present in this environment — skip the nudge.
    }
  }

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
    // Hide recorded premieres this student is not a chosen viewer of; live and
    // open-recorded classes pass through unchanged.
    const visible = await withoutUnchosenRecordedSlots(student.id, mine);
    visible.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

    const quizCount = quizCountByUser.get(student.userId) ?? 0;
    const quizLine =
      quizCount > 0
        ? `\n\n📝 ${quizCount} practice ${quizCount === 1 ? "quiz is" : "quizzes are"} ready to attempt: /practice`
        : `\n\n📝 Tip: generate a quick practice quiz today to test yourself: /practice`;

    let body: string;
    if (visible.length === 0) {
      body =
        "You have no scheduled classes today. Use this time for revision and practice. ✏️" + quizLine;
    } else {
      const list = visible
        .map((slot, idx) => {
          const subject = slot.subject || slot.title || "Class";
          const teacher = slot.teacher?.displayName || slot.teacher?.user?.name || null;
          const recorded = slot.classMode === "RECORDED" && slot.lectureId;
          const parts = [`${idx + 1}. ${subject} — ${fmtTime(slot.startsAt)}${recorded ? " (recorded)" : ""}`];
          if (slot.topic) parts.push(`   Topic: ${slot.topic}`);
          if (teacher) parts.push(`   Teacher: ${teacher}`);
          // Link: a YouTube class gets its YouTube URL; everything else an
          // in-app path (recorded player, or the live classroom).
          if (recorded) parts.push(`   ▶ Watch in app: /recorded-lectures/${slot.lectureId}`);
          else if (slot.youtubeUrl) parts.push(`   ▶ YouTube: ${slot.youtubeUrl}`);
          else parts.push(`   ▶ Join in app: /live-class/${slot.id}`);
          return parts.join("\n");
        })
        .join("\n");
      body = `Your class schedule for today (${visible.length} ${visible.length === 1 ? "class" : "classes"}):\n\n${list}${quizLine}`;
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
