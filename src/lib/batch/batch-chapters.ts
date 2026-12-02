import "server-only";
import { prisma } from "@/lib/db";
import { ACTIVE_CHAPTER_WHERE, ACTIVE_LECTURE_WHERE, NON_ORPHAN_SCHEDULE_WHERE } from "@/lib/schedule/orphan-cleanup";
import { computeISTScheduleDates } from "@/lib/date-utils";

/**
 * The chapters a batch covers, worked out the same way the student's batch
 * page does (src/lib/batch/student-batch-home.ts): chapters assigned to the
 * batch, the chapters of its course, and the chapters of its classes / DPPs —
 * by the class's chapter, or by its topic / title ("Isomerism — Part 1").
 * Many batches have no course set and no assigned chapters, so the classes
 * are often the only link.
 *
 * Returns, for each chapter id, the first of the given batches that covers it.
 */
/**
 * Returns, for each chapter id, all of the given batches that cover it.
 */
export async function chaptersToBatchIds(batchIds: string[]): Promise<Map<string, string[]>> {
  const byChapter = new Map<string, string[]>();
  if (batchIds.length === 0) return byChapter;

  const [batches, assigned, schedules] = await Promise.all([
    prisma.batch.findMany({ where: { id: { in: batchIds } }, select: { id: true, courseId: true } }),
    prisma.batchChapter.findMany({ where: { batchId: { in: batchIds }, chapter: ACTIVE_CHAPTER_WHERE }, select: { batchId: true, chapterId: true } }),
    prisma.batchSchedule.findMany({
      where: { batchId: { in: batchIds }, type: { in: ["LIVE_CLASS", "DPP", "TEST"] }, ...NON_ORPHAN_SCHEDULE_WHERE },
      select: { batchId: true, chapterId: true, topic: true, title: true, chapter: { select: { title: true } } },
    }),
  ]);

  const add = (chapterId: string, batchId: string) => {
    const list = byChapter.get(chapterId) ?? [];
    if (!list.includes(batchId)) {
      list.push(batchId);
      byChapter.set(chapterId, list);
    }
  };
  for (const a of assigned) add(a.chapterId, a.batchId);

  const courseToBatches = new Map<string, string[]>();
  for (const b of batches) {
    if (!b.courseId) continue;
    const list = courseToBatches.get(b.courseId) ?? [];
    list.push(b.id);
    courseToBatches.set(b.courseId, list);
  }
  if (courseToBatches.size) {
    const courseChapters = await prisma.chapter.findMany({
      where: { subject: { courseId: { in: Array.from(courseToBatches.keys()) } }, ...ACTIVE_CHAPTER_WHERE },
      select: { id: true, subject: { select: { courseId: true } } },
    });
    for (const c of courseChapters) {
      for (const bid of courseToBatches.get(c.subject.courseId) ?? []) {
        add(c.id, bid);
      }
    }
  }

  const titleToBatches = new Map<string, string[]>();
  for (const s of schedules) {
    if (s.chapterId) add(s.chapterId, s.batchId);
    for (const t of [s.topic, s.chapter?.title, s.title.includes("—") ? s.title.split("—")[0]?.trim() : null]) {
      if (!t) continue;
      const list = titleToBatches.get(t) ?? [];
      if (!list.includes(s.batchId)) {
        list.push(s.batchId);
        titleToBatches.set(t, list);
      }
    }
  }
  if (titleToBatches.size) {
    const byTitle = await prisma.chapter.findMany({
      where: { title: { in: Array.from(titleToBatches.keys()) }, ...ACTIVE_CHAPTER_WHERE },
      select: { id: true, title: true },
    });
    for (const c of byTitle) {
      for (const bid of titleToBatches.get(c.title) ?? []) {
        add(c.id, bid);
      }
    }
  }
  return byChapter;
}

export async function chaptersOfBatches(batchIds: string[]): Promise<Map<string, string>> {
  const multi = await chaptersToBatchIds(batchIds);
  const single = new Map<string, string>();
  for (const [chapterId, bids] of multi.entries()) {
    if (bids[0]) single.set(chapterId, bids[0]);
  }
  return single;
}

export interface SynthesizedLectureSchedule {
  id: string;
  batchId: string;
  title: string;
  subject: string | null;
  topic: string | null;
  type: "LIVE_CLASS";
  status: "SCHEDULED" | "COMPLETED";
  classMode: "RECORDED" | null;
  startsAt: Date;
  endsAt: Date;
  lectureId: string;
  lectureVideoUrl: string;
  chapterId: string;
  chapterTitle: string;
  slidesUrl: string | null;
  isRecorded: boolean;
  teacher: {
    id: string;
    displayName: string | null;
    user: { name: string; email: string; photoUrl: string | null };
  } | null;
}

/**
 * Finds all PUBLISHED, non-deleted lectures belonging to chapters linked to the
 * given batches (via BatchChapter or Batch.courseId) that have a valid schedule
 * date (scheduledDate or recordedMedia.publishedAt) but do NOT yet have a
 * BatchSchedule row for that batch. Ensures published lectures (e.g. GOC or
 * uploaded recorded lectures) always appear in date-wise and batch schedules.
 */
export async function getMissingPublishedLectureSchedules(
  batches: Array<{ id: string; courseId: string | null }>,
  existingSchedules: Array<{ id: string; batchId: string; lectureId?: string | null }>,
  options: { studentId?: string; now?: Date } = {}
): Promise<SynthesizedLectureSchedule[]> {
  if (batches.length === 0) return [];
  const now = options.now ?? new Date();
  const batchIds = batches.map((b) => b.id);
  const courseIds = Array.from(new Set(batches.map((b) => b.courseId).filter((id): id is string => Boolean(id))));

  const [assignedRows, courseChapters] = await Promise.all([
    prisma.batchChapter.findMany({
      where: { batchId: { in: batchIds }, chapter: ACTIVE_CHAPTER_WHERE },
      select: { batchId: true, chapterId: true },
    }),
    courseIds.length > 0
      ? prisma.chapter.findMany({
          where: { subject: { courseId: { in: courseIds } }, ...ACTIVE_CHAPTER_WHERE },
          select: { id: true, subject: { select: { courseId: true } } },
        })
      : Promise.resolve([]),
  ]);

  const chaptersByBatch = new Map<string, Set<string>>();
  for (const b of batches) chaptersByBatch.set(b.id, new Set());
  for (const a of assignedRows) {
    chaptersByBatch.get(a.batchId)?.add(a.chapterId);
  }
  for (const b of batches) {
    if (!b.courseId) continue;
    for (const c of courseChapters) {
      if (c.subject.courseId === b.courseId) {
        chaptersByBatch.get(b.id)?.add(c.id);
      }
    }
  }

  const allChapterIds = Array.from(
    new Set(Array.from(chaptersByBatch.values()).flatMap((s) => Array.from(s)))
  );
  if (allChapterIds.length === 0) return [];

  const lectures = await prisma.lecture.findMany({
    where: {
      chapterId: { in: allChapterIds },
      status: "PUBLISHED",
      ...ACTIVE_LECTURE_WHERE,
    },
    orderBy: [{ scheduledDate: "asc" }, { order: "asc" }],
    select: {
      id: true,
      chapterId: true,
      title: true,
      videoUrl: true,
      slidesUrl: true,
      scheduledDate: true,
      startTime: true,
      durationMin: true,
      chapter: { select: { id: true, title: true, subject: { select: { title: true } } } },
      teacher: {
        select: {
          id: true,
          displayName: true,
          user: { select: { name: true, email: true, photoUrl: true } },
        },
      },
      recordedMedia: {
        select: { uploadStatus: true, archivedAt: true, durationSec: true, publishedAt: true, batchId: true },
      },
    },
  });

  if (lectures.length === 0) return [];

  // Check if any (batchId, chapterId) has explicit RecordedChapterViewer restrictions
  let restrictedSet = new Set<string>();
  let allowedSet = new Set<string>();
  if (options.studentId) {
    const [allViewerPairs, myViewerPairs] = await Promise.all([
      prisma.recordedChapterViewer.findMany({
        where: { batchId: { in: batchIds }, chapterId: { in: allChapterIds } },
        select: { batchId: true, chapterId: true },
        distinct: ["batchId", "chapterId"],
      }),
      prisma.recordedChapterViewer.findMany({
        where: { studentId: options.studentId, batchId: { in: batchIds }, chapterId: { in: allChapterIds } },
        select: { batchId: true, chapterId: true },
      }),
    ]);
    restrictedSet = new Set(allViewerPairs.map((v) => `${v.batchId}:${v.chapterId}`));
    allowedSet = new Set(myViewerPairs.map((v) => `${v.batchId}:${v.chapterId}`));
  }

  const existingKeys = new Set<string>();
  for (const s of existingSchedules) {
    if (s.lectureId) existingKeys.add(`${s.batchId}:${s.lectureId}`);
    existingKeys.add(`${s.batchId}:${s.id}`);
  }

  const results: SynthesizedLectureSchedule[] = [];
  for (const batch of batches) {
    const chSet = chaptersByBatch.get(batch.id);
    if (!chSet || chSet.size === 0) continue;

    for (const lec of lectures) {
      if (!chSet.has(lec.chapterId)) continue;
      if (existingKeys.has(`${batch.id}:${lec.id}`) || existingKeys.has(`${batch.id}:${lec.id}-${batch.id}`)) {
        continue;
      }

      const rec = lec.recordedMedia;
      if (rec) {
        if (rec.uploadStatus !== "READY" || rec.archivedAt) continue;
        if (rec.batchId && rec.batchId !== batch.id) continue;
        const pairKey = `${batch.id}:${lec.chapterId}`;
        if (options.studentId && restrictedSet.has(pairKey) && !allowedSet.has(pairKey)) {
          continue;
        }
      }

      const baseDate = lec.scheduledDate ?? rec?.publishedAt ?? null;
      if (!baseDate) continue;

      const durMin =
        lec.durationMin ||
        (rec?.durationSec ? Math.max(1, Math.round(rec.durationSec / 60)) : 60);
      const { startsAt, endsAt } = computeISTScheduleDates(baseDate, lec.startTime || "10:00", durMin);
      const isRecorded = Boolean(rec) || Boolean(lec.videoUrl && lec.videoUrl.trim() && !lec.videoUrl.startsWith("/live-class"));

      results.push({
        id: `lec-${lec.id}-${batch.id}`,
        batchId: batch.id,
        title: lec.title,
        subject: lec.chapter.subject.title,
        topic: lec.chapter.title,
        type: "LIVE_CLASS",
        status: endsAt.getTime() <= now.getTime() ? "COMPLETED" : "SCHEDULED",
        classMode: isRecorded ? "RECORDED" : null,
        startsAt,
        endsAt,
        lectureId: lec.id,
        lectureVideoUrl: lec.videoUrl,
        chapterId: lec.chapterId,
        chapterTitle: lec.chapter.title,
        slidesUrl: lec.slidesUrl,
        isRecorded,
        teacher: lec.teacher,
      });
    }
  }

  return results;
}
