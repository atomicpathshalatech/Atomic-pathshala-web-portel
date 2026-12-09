import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { isSuperAdminUser } from "@/lib/rbac/guard";
import { pickPremiere, premiereState, RECORDED_CLASS_MODE, type PremiereState } from "./premiere";
import { allowedChapters, isAllowed } from "./viewers";

/**
 * Recorded lectures are private to the owner: only the Super Admin / Founder
 * sees, uploads, publishes and works on them in the team portal. No other
 * team member (Admin, teacher — not even the lecture's own teacher) sees
 * them; students see them only when chosen (see viewers.ts).
 */
export function canManageRecordedLectures(userId: string): Promise<boolean> {
  return isSuperAdminUser(userId);
}

/** The About and the summary / notes: the same owner-only rule. */
export async function canEditLectureContent(userId: string, _lecture: { teacherId: string }): Promise<boolean> {
  return isSuperAdminUser(userId);
}

/** Approve / publish a summary: the same owner-only rule. */
export function canApproveSummary(userId: string, lecture: { teacherId: string }): Promise<boolean> {
  return canEditLectureContent(userId, lecture);
}

/** What makes a recorded lecture watchable at all. */
export const WATCHABLE_MEDIA: Prisma.RecordedLectureMediaWhereInput = {
  uploadStatus: "READY",
  archivedAt: null,
};

/**
 * Lectures of the chapters a student was ticked for in a batch: published,
 * file ready, not archived — whichever batch the video was uploaded under
 * (the tick is the grant).
 */
export function recordedForChosenWhere(chapterIds: string[]): Prisma.LectureWhereInput {
  return { status: "PUBLISHED", chapterId: { in: chapterIds }, recordedMedia: { is: WATCHABLE_MEDIA } };
}

export type StudentPremiere = { scheduleId: string; startsAt: Date; endsAt: Date; state: PremiereState };

export type StudentLectureAccess =
  | { ok: true; batchId: string; premiere: StudentPremiere | null }
  | { ok: false; reason: "NOT_FOUND" | "NOT_PUBLISHED" | "NOT_ENROLLED" | "NOT_SELECTED" };

/**
 * The premiere slot of this lecture for one batch (null: not scheduled —
 * the lecture is watchable as soon as it is published).
 */
export async function premiereForBatch(lectureId: string, batchId: string, now: Date = new Date()): Promise<StudentPremiere | null> {
  const slots = await prisma.batchSchedule.findMany({
    where: { lectureId, batchId, classMode: RECORDED_CLASS_MODE, status: { not: "CANCELLED" } },
    select: { id: true, startsAt: true, endsAt: true },
  });
  const slot = pickPremiere(slots, now);
  return slot ? { scheduleId: slot.id, startsAt: slot.startsAt, endsAt: slot.endsAt, state: premiereState(slot, now) } : null;
}

/**
 * May this student watch this recorded lecture right now? Checked on the
 * server for every page load and every playback URL — never from anything
 * the client sends besides the lecture id. Losing the enrollment (dropped,
 * expired) ends access on the next check.
 */
export async function studentRecordedAccess(studentId: string, lectureId: string): Promise<StudentLectureAccess> {
  const lecture = await prisma.lecture.findUnique({
    where: { id: lectureId },
    select: {
      status: true,
      chapterId: true,
      recordedMedia: { select: { uploadStatus: true, archivedAt: true, batchId: true } },
    },
  });
  if (!lecture?.recordedMedia) return { ok: false, reason: "NOT_FOUND" };
  const media = lecture.recordedMedia;
  if (lecture.status !== "PUBLISHED" || media.uploadStatus !== "READY" || media.archivedAt) return { ok: false, reason: "NOT_PUBLISHED" };

  // Any batch the student is active in: if RecordedChapterViewer has rows for
  // (batchId, chapterId), only chosen students can watch; if no rows exist for
  // that (batchId, chapterId), it is open to all actively enrolled students.
  const enrollments = await prisma.batchEnrollment.findMany({
    where: { studentId, status: "ACTIVE" },
    select: { batchId: true },
    orderBy: { enrolledAt: "desc" },
  });
  if (!enrollments.length) return { ok: false, reason: "NOT_ENROLLED" };
  const batchIds = enrollments.map((e) => e.batchId);
  const [allowed, restrictedRows] = await Promise.all([
    allowedChapters(studentId, batchIds),
    prisma.recordedChapterViewer
      .findMany({
        where: { batchId: { in: batchIds }, chapterId: lecture.chapterId },
        select: { batchId: true },
        distinct: ["batchId"],
      })
      .catch(() => [] as Array<{ batchId: string }>),
  ]);
  const restrictedBatches = new Set(restrictedRows.map((r) => r.batchId));
  const canWatchInBatch = (batchId: string) =>
    !restrictedBatches.has(batchId) || isAllowed(allowed, batchId, lecture.chapterId);

  const enrollment =
    enrollments.find((e) => e.batchId === media.batchId && canWatchInBatch(e.batchId)) ??
    enrollments.find((e) => canWatchInBatch(e.batchId));
  if (!enrollment) return { ok: false, reason: "NOT_SELECTED" };
  return { ok: true, batchId: enrollment.batchId, premiere: await premiereForBatch(lectureId, enrollment.batchId) };
}

/** Is the student actively enrolled in this batch? */
export async function activeEnrollment(studentId: string, batchId: string) {
  return prisma.batchEnrollment.findFirst({
    where: { studentId, batchId, status: "ACTIVE" },
    select: { batch: { select: { id: true, name: true, courseId: true } } },
  });
}
