import "server-only";
import { prisma } from "@/lib/db";
import { ACTIVE_CHAPTER_WHERE, NON_ORPHAN_SCHEDULE_WHERE } from "@/lib/schedule/orphan-cleanup";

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
