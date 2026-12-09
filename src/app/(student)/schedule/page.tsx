import type { Metadata } from "next";
import { requireStudentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { HorizontalScheduleCalendar, type ScheduleItem, type BatchOption } from "@/components/schedule/HorizontalScheduleCalendar";
import { reconcileRecordingStatus } from "@/lib/livekit/egress";
import { publishDueTests } from "@/lib/tests/scheduled-publish";
import { chaptersToBatchIds, getMissingPublishedLectureSchedules } from "@/lib/batch/batch-chapters";
import { withoutUnchosenRecordedSlots } from "@/lib/recorded-lectures/viewers";
import { cleanupLegacyOrphanedSchedules } from "@/lib/academic/deletion-service";
import { NON_ORPHAN_SCHEDULE_WHERE } from "@/lib/schedule/orphan-cleanup";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "My Schedule",
};

export default async function SchedulePage({
  searchParams,
}: {
  searchParams?: { batch?: string; blocked?: string; reason?: string };
}) {
  const { student } = await requireStudentSession();
  const blockedReason = searchParams?.blocked === "1" ? searchParams?.reason || "That class isn't accessible right now." : null;
  await cleanupLegacyOrphanedSchedules().catch(() => ({ deletedOrphans: 0, expiredCount: 0 }));

  const [enrollments, doubtBookings] = await Promise.all([
    prisma.batchEnrollment.findMany({
      where: { studentId: student.id, status: "ACTIVE" },
      include: {
        batch: {
          include: {
            schedules: {
              where: NON_ORPHAN_SCHEDULE_WHERE,
              orderBy: { startsAt: "asc" },
              include: {
                batch: true,
                teacher: { include: { user: true } },
                lecture: {
                  select: { id: true, videoUrl: true, chapterId: true, recordedMedia: { select: { id: true } }, teacher: { select: { id: true, displayName: true, user: { select: { name: true, email: true } } } } },
                },
                test: { select: { id: true } },
                liveWhiteboardSession: {
                  select: {
                    id: true,
                    status: true,
                    livePhase: true,
                    recordingStatus: true,
                    recordingStorageKey: true,
                    recordingEgressId: true,
                    pdfStatus: true,
                    pdfStorageKey: true,
                    presentationUrl: true,
                    youtubeArchiveVideoUrl: true,
                    youtubeVideoId: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { enrolledAt: "desc" },
    }),
    prisma.doubtBooking.findMany({
      where: {
        studentId: student.id,
        status: { in: ["CONFIRMED", "COMPLETED"] },
      },
      include: {
        slot: true,
        teacher: {
          include: {
            user: { select: { name: true, email: true, photoUrl: true } },
          },
        },
      },
      orderBy: { slot: { startTime: "asc" } },
    }),
  ]);

  if (enrollments.length === 0 && doubtBookings.length === 0) {
    return (
      <div className="max-w-6xl mx-auto rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 md:p-10 shadow-sm">
        <header>
          <h1 className="text-2xl md:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            My Schedule
          </h1>
          <p className="text-slate-500 text-xs md:text-sm mt-1">
            Track your learning journey and classroom timetable.
          </p>
        </header>
        {blockedReason && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-4 py-3 text-xs md:text-sm text-amber-800 dark:text-amber-200">
            <span className="material-symbols-outlined text-base mt-0.5">info</span>
            <p>{blockedReason}</p>
          </div>
        )}
        <div className="mt-6 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-12 text-center text-slate-500 text-xs md:text-sm">
          You are not enrolled in a batch yet — once enrolled or after booking a 1:1 session, your live timetable, DPPs, tests, and doubt sessions will appear here.
        </div>
      </div>
    );
  }

  // Collect unique batches for filter
  const batches: BatchOption[] = enrollments.map((e) => ({
    id: e.batch.id,
    name: e.batch.name,
    code: e.batch.code,
  }));

  if (doubtBookings.length > 0) {
    batches.push({
      id: "doubt-sessions",
      name: "1:1 Doubt Sessions",
      code: "1:1",
    });
  }

  // Flatten all schedules WITHOUT filtering out past, completed or cancelled
  // Recorded-lecture slots: respect RecordedChapterViewer when configured for a chapter.
  const flatSchedules = await withoutUnchosenRecordedSlots(
    student.id,
    enrollments.flatMap((e) => e.batch.schedules)
  );

  // Self-heal any recording whose egress_ended webhook never landed (see
  // reconcileRecordingStatus) before rendering - otherwise a missed webhook
  // leaves the student staring at "Recording in Process" indefinitely even
  // though the class ended and the recording finished processing long ago.
  await Promise.all(
    flatSchedules.map(async (s) => {
      if (!s.liveWhiteboardSession) return;
      const updated = await reconcileRecordingStatus(s.liveWhiteboardSession);
      if (updated) {
        s.liveWhiteboardSession.recordingStatus = updated.recordingStatus;
        s.liveWhiteboardSession.recordingStorageKey = updated.recordingStorageKey;
      }
    })
  );

  const batchScheduleItems: ScheduleItem[] = flatSchedules.map((s) => ({
    id: s.id,
    title: s.title,
    subject: s.subject,
    type: s.type,
    status: s.status,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    batchId: s.batchId,
    batch: {
      id: s.batch.id,
      name: s.batch.name,
      code: s.batch.code,
    },
    teacher: s.teacher
      ? {
          id: s.teacher.id,
          user: {
            name: s.teacher.user.name,
            email: s.teacher.user.email,
          },
        }
      : s.lecture?.teacher
        ? // A scheduled recorded lecture has no class teacher: the lecture's teacher.
          { id: s.lecture.teacher.id, user: { name: s.lecture.teacher.displayName || s.lecture.teacher.user.name, email: s.lecture.teacher.user.email } }
        : null,
    testId: s.test?.id ?? null,
    classMode: s.classMode,
    lectureId: s.lecture?.id || null,
    lectureVideoUrl: s.lecture?.videoUrl || null,
    isRecorded: s.classMode === "RECORDED" || Boolean(s.lecture?.recordedMedia),
    liveWhiteboardSession: s.liveWhiteboardSession
      ? {
          id: s.liveWhiteboardSession.id,
          status: s.liveWhiteboardSession.status,
          livePhase: s.liveWhiteboardSession.livePhase,
          recordingStatus: s.liveWhiteboardSession.recordingStatus,
          recordingStorageKey: s.liveWhiteboardSession.recordingStorageKey,
          pdfStatus: s.liveWhiteboardSession.pdfStatus,
          pdfStorageKey: s.liveWhiteboardSession.pdfStorageKey,
          presentationUrl: s.liveWhiteboardSession.presentationUrl,
          youtubeArchiveVideoUrl: s.liveWhiteboardSession.youtubeArchiveVideoUrl,
          youtubeVideoId: s.liveWhiteboardSession.youtubeVideoId,
        }
      : null,
  }));

  const doubtScheduleItems: ScheduleItem[] = doubtBookings.map((b) => ({
    id: `doubt-booking-${b.id}`,
    title: `1:1 Doubt Session: ${b.teacher.user.name || "Atomic Faculty"}`,
    subject: "1:1 Doubt",
    type: "DOUBT_SESSION",
    status: b.status === "COMPLETED" ? "COMPLETED" : "SCHEDULED",
    startsAt: b.slot.startTime.toISOString(),
    endsAt: b.slot.endTime.toISOString(),
    batchId: "doubt-sessions",
    batch: {
      id: "doubt-sessions",
      name: "1:1 Doubt Sessions",
      code: "1:1",
    },
    teacher: {
      id: b.teacher.id,
      user: {
        name: b.teacher.user.name,
        email: b.teacher.user.email,
      },
    },
    bookingId: b.id,
  }));

  // Tests the student's batches cover — including Chapter practice tests
  // and all Mock / Minor / Major tests from the batch's Test Series (BatchTestSeries).
  // "Start Test" opens the test attempt room (or result if already submitted).
  await publishDueTests();
  const now = new Date();
  const batchById = new Map(enrollments.map((e) => [e.batch.id, e.batch]));
  const chapterBatchMap = await chaptersToBatchIds(Array.from(batchById.keys()));
  const chapterTests = chapterBatchMap.size
    ? await prisma.test.findMany({
        where: {
          archived: false,
          batchScheduleId: null,
          openTime: { not: null },
          chapterId: { in: Array.from(chapterBatchMap.keys()) },
          OR: [{ status: { in: ["PUBLISHED", "APPROVED"] } }, { status: "DRAFT", openTime: { not: null } }],
        },
        select: { id: true, name: true, openTime: true, closeTime: true, durationMin: true, chapterId: true, chapter: { select: { title: true, subject: { select: { title: true } } } } },
        orderBy: { openTime: "desc" },
        take: 500,
      })
    : [];
  const chapterTestItems: ScheduleItem[] = chapterTests.flatMap((t) => {
    const batchIdsForChapter = chapterBatchMap.get(t.chapterId!) ?? [];
    const startsAt = t.openTime!;
    const endsAt = t.closeTime ?? new Date(startsAt.getTime() + (t.durationMin || 60) * 60_000);
    return batchIdsForChapter
      .map((bid) => batchById.get(bid))
      .filter((b): b is NonNullable<typeof b> => Boolean(b))
      .map((b) => ({
        id: `chapter-test-${t.id}-${b.id}`,
        title: t.name,
        subject: t.chapter?.subject.title ?? null,
        type: "TEST",
        status: endsAt < now ? "COMPLETED" : startsAt <= now ? "LIVE" : "SCHEDULED",
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        batchId: b.id,
        batch: { id: b.id, name: b.name, code: b.code },
        teacher: null,
        testId: t.id,
      }));
  });

  // Test Series tests linked to the student's enrolled batches via BatchTestSeries
  const batchTestSeriesLinks = await prisma.batchTestSeries.findMany({
    where: { batchId: { in: Array.from(batchById.keys()) } },
    select: { batchId: true, testSeriesId: true },
  });

  const testSeriesBatchMap = new Map<string, string[]>();
  batchTestSeriesLinks.forEach((l) => {
    const list = testSeriesBatchMap.get(l.testSeriesId) ?? [];
    if (!list.includes(l.batchId)) {
      list.push(l.batchId);
      testSeriesBatchMap.set(l.testSeriesId, list);
    }
  });

  const testSeriesTests = batchTestSeriesLinks.length
    ? await prisma.test.findMany({
        where: {
          archived: false,
          batchScheduleId: null,
          testSeriesId: { in: batchTestSeriesLinks.map((l) => l.testSeriesId) },
          openTime: { not: null },
          OR: [
            { status: { in: ["PUBLISHED", "APPROVED"] } },
            { status: "DRAFT", openTime: { not: null } },
          ],
        },
        select: {
          id: true,
          name: true,
          openTime: true,
          closeTime: true,
          durationMin: true,
          testSeriesId: true,
          examType: true,
          status: true,
          testSeries: { select: { id: true, name: true, course: true } },
        },
        orderBy: { openTime: "desc" },
        take: 500,
      })
    : [];

  const testSeriesTestItems: ScheduleItem[] = testSeriesTests.flatMap((t) => {
    const bids = testSeriesBatchMap.get(t.testSeriesId!) ?? [];
    const startsAt = t.openTime!;
    const endsAt = t.closeTime ?? new Date(startsAt.getTime() + (t.durationMin || 180) * 60_000);
    return bids
      .map((bid) => batchById.get(bid))
      .filter((b): b is NonNullable<typeof b> => Boolean(b))
      .map((b) => ({
        id: `test-series-test-${t.id}-${b.id}`,
        title: t.name,
        subject: t.testSeries?.name || t.examType || "NEET Mock Test",
        type: "TEST",
        status: endsAt < now ? "COMPLETED" : startsAt <= now ? "LIVE" : "SCHEDULED",
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        batchId: b.id,
        batch: { id: b.id, name: b.name, code: b.code },
        teacher: null,
        testId: t.id,
      }));
  });

  const seenTestKeys = new Set(
    batchScheduleItems
      .filter((i) => i.testId && i.batchId)
      .map((i) => `${i.testId}:${i.batchId}`)
  );
  const allTestItems: ScheduleItem[] = [];
  for (const item of [...chapterTestItems, ...testSeriesTestItems]) {
    const key = `${item.testId}:${item.batchId}`;
    if (seenTestKeys.has(key)) continue;
    seenTestKeys.add(key);
    allTestItems.push(item);
  }

  // Tests the student already submitted: their schedule row offers the result.
  const testIds = [...batchScheduleItems, ...allTestItems].map((i) => i.testId).filter((id): id is string => Boolean(id));
  const submitted = testIds.length
    ? new Set(
        (
          await prisma.attempt.findMany({
            where: { studentId: student.id, testId: { in: testIds }, status: { in: ["SUBMITTED", "AUTO_SUBMITTED"] } },
            select: { testId: true },
          })
        ).map((a) => a.testId)
      )
    : new Set<string>();
  for (const item of [...batchScheduleItems, ...allTestItems]) {
    if (item.testId) item.testSubmitted = submitted.has(item.testId);
  }

  // Include any published, dated lectures linked to the student's batches that don't have a BatchSchedule row yet
  const missingLectures = await getMissingPublishedLectureSchedules(
    enrollments.map((e) => ({ id: e.batch.id, courseId: e.batch.courseId })),
    flatSchedules,
    { studentId: student.id, now }
  );
  const synthesizedLectureItems: ScheduleItem[] = missingLectures.map((m) => {
    const b = batchById.get(m.batchId);
    return {
      id: m.id,
      title: m.title,
      subject: m.subject,
      type: m.type,
      status: m.status,
      startsAt: m.startsAt.toISOString(),
      endsAt: m.endsAt.toISOString(),
      batchId: m.batchId,
      batch: { id: m.batchId, name: b?.name ?? "Batch", code: b?.code },
      teacher: m.teacher
        ? {
            id: m.teacher.id,
            user: {
              name: m.teacher.displayName || m.teacher.user.name,
              email: m.teacher.user.email,
            },
          }
        : null,
      classMode: m.classMode,
      lectureId: m.lectureId,
      lectureVideoUrl: m.lectureVideoUrl,
      isRecorded: m.isRecorded,
      liveWhiteboardSession: null,
    };
  });

  const allSchedules: ScheduleItem[] = [
    ...batchScheduleItems,
    ...synthesizedLectureItems,
    ...doubtScheduleItems,
    ...allTestItems,
  ].sort(
    (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()
  );

  return (
    <HorizontalScheduleCalendar
      schedules={allSchedules}
      batches={batches}
      role="STUDENT"
      title="My Schedule"
      subtitle={`${batches.length} Category${batches.length === 1 ? "" : "s"} • Live Classrooms, Tests & 1:1 Sessions`}
      blockedReason={blockedReason}
      initialBatchId={searchParams?.batch ?? null}
    />
  );
}
