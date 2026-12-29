import "server-only";
import { prisma } from "@/lib/db";
import { PAST_DUE_GRACE_DAYS } from "@/lib/subscription/config";

/**
 * Shared notification audience resolver — the companion to the access gate.
 *
 * The bug this fixes: notifications used to target ONLY `BatchEnrollment`
 * (status ACTIVE), but the app's real access gate (`resolveBatchAccess` in
 * `lib/batch/entitlement.ts`) also grants class/content access through an
 * active platform **Subscription**, and recorded lectures are gated by the
 * per-chapter **tick** (`RecordedChapterViewer`) across *any* of a student's
 * batches — not just the batch a premiere happens to be scheduled under.
 * So students who genuinely had access received nothing.
 *
 * "Who gets notified" must equal "who can actually open it." These helpers are
 * that single definition, reused by the engine's recipient resolution.
 */

/**
 * Student userIds whose platform subscription currently entitles them to
 * access (mirrors `subscription/guard.ts isEntitled`, in bulk). An active
 * subscription has no per-batch scope in the schema, so — exactly like the
 * access gate — it is treated as covering every batch.
 */
export async function subscriberUserIds(): Promise<string[]> {
  const now = new Date();
  let subs: Array<{ status: string; currentPeriodEnd: Date; student: { userId: string | null } | null }>;
  try {
    subs = await prisma.subscription.findMany({
      where: { status: { not: "EXPIRED" } },
      select: { status: true, currentPeriodEnd: true, student: { select: { userId: true } } },
    });
  } catch {
    // Subscription table/feature not present in this environment — no-op.
    return [];
  }
  const entitled = subs.filter((s) => {
    if (s.currentPeriodEnd > now) return true;
    if (s.status === "PAST_DUE") {
      const graceEnd = new Date(s.currentPeriodEnd);
      graceEnd.setDate(graceEnd.getDate() + PAST_DUE_GRACE_DAYS);
      return graceEnd > now;
    }
    return false;
  });
  return entitled.map((s) => s.student?.userId).filter((id): id is string => Boolean(id));
}

/**
 * Every student userId who can access a batch's content right now:
 * ACTIVE batch enrollees + (by default) active-subscription students.
 * Pass `{ includeSubscribers: false }` for a strictly enrolled-only audience.
 */
export async function batchAudienceUserIds(
  batchId: string,
  opts: { includeSubscribers?: boolean } = {}
): Promise<string[]> {
  const includeSubscribers = opts.includeSubscribers ?? true;
  const ids = new Set<string>();

  const enrollments = await prisma.batchEnrollment.findMany({
    where: { batchId, status: "ACTIVE" },
    include: { student: { select: { userId: true } } },
  });
  for (const e of enrollments) {
    if (e.student?.userId) ids.add(e.student.userId);
  }

  if (includeSubscribers) {
    for (const uid of await subscriberUserIds()) ids.add(uid);
  }

  return Array.from(ids);
}

/**
 * Audience for a batch-less course-wide / chapter-wide event (DPPs, notices):
 * the union of every batch of the course, plus subscribers once.
 */
export async function batchesAudienceUserIds(batchIds: string[]): Promise<string[]> {
  const ids = new Set<string>();
  if (batchIds.length) {
    const enrollments = await prisma.batchEnrollment.findMany({
      where: { batchId: { in: batchIds }, status: "ACTIVE" },
      include: { student: { select: { userId: true } } },
    });
    for (const e of enrollments) if (e.student?.userId) ids.add(e.student.userId);
  }
  for (const uid of await subscriberUserIds()) ids.add(uid);
  return Array.from(ids);
}

/**
 * Exactly the students who can WATCH a recorded lecture — the notification
 * twin of `recorded-lectures/access.ts studentRecordedAccess`, in bulk.
 *
 * Scope = the batches where this chapter's recording is offered (its upload
 * batch + every batch its chapter is assigned to + any batch that has viewer
 * rows for the chapter). Within those: a batch with viewer rows for the
 * chapter is **restricted** (only ticked students), a batch without is open to
 * all its active enrollees. Deduped across batches, so a student enrolled in
 * two of the lecture's batches is counted once — and a student ticked in
 * *their* batch is included even when the premiere was scheduled under a
 * different (upload) batch. Subscribers are NOT added here because the recorded
 * watch gate itself requires enrollment.
 */
export async function recordedLectureAudienceUserIds(lectureId: string): Promise<string[]> {
  const lecture = await prisma.lecture.findUnique({
    where: { id: lectureId },
    select: {
      chapterId: true,
      recordedMedia: { select: { batchId: true } },
      chapter: { select: { batchAssignments: { select: { batch: { select: { id: true } } } } } },
    },
  });
  if (!lecture?.chapterId) return [];
  const chapterId = lecture.chapterId;

  let viewerRows: Array<{ batchId: string; studentId: string }> = [];
  try {
    viewerRows = await prisma.recordedChapterViewer.findMany({
      where: { chapterId },
      select: { batchId: true, studentId: true },
    });
  } catch {
    viewerRows = [];
  }

  const batchIds = new Set<string>();
  if (lecture.recordedMedia?.batchId) batchIds.add(lecture.recordedMedia.batchId);
  for (const a of lecture.chapter?.batchAssignments ?? []) if (a.batch?.id) batchIds.add(a.batch.id);
  for (const v of viewerRows) batchIds.add(v.batchId);
  if (!batchIds.size) return [];

  // A batch that has ANY viewer row for this chapter is restricted to the
  // ticked students; one with none is open to all its active enrollees.
  const restricted = new Set(viewerRows.map((v) => v.batchId));
  const tick = new Set(viewerRows.map((v) => `${v.batchId}:${v.studentId}`));

  const enrollments = await prisma.batchEnrollment.findMany({
    where: { status: "ACTIVE", batchId: { in: Array.from(batchIds) } },
    include: { student: { select: { id: true, userId: true } } },
  });

  const userIds = new Set<string>();
  for (const e of enrollments) {
    const uid = e.student?.userId;
    if (!uid) continue;
    const canWatch = !restricted.has(e.batchId) || tick.has(`${e.batchId}:${e.student.id}`);
    if (canWatch) userIds.add(uid);
  }
  return Array.from(userIds);
}
