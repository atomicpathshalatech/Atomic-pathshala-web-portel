import type { Metadata } from "next";
import { publishDueTests } from "@/lib/tests/scheduled-publish";
import { canAssignChapterBatches } from "@/lib/tests/chapter-test-batches";
import { lectureLiveLinks } from "@/lib/live-class/class-youtube-link";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { canAccessChapter, getChapterScope } from "@/lib/chapters/access";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { ChapterTeamViewWrapper } from "@/components/team-portal/ChapterTeamViewWrapper";
import { ChapterDetailData } from "@/components/chapter-detail/ChapterDetailView";
import { RoadmapTopicGroup } from "@/components/chapter-detail/ChapterRoadmapTimeline";
import { lecturesAsScheduled } from "@/lib/chapters/lecture-class-view";
import { teamRecordedLectureFilter } from "@/lib/recorded-lectures/visibility";

export const metadata: Metadata = {
  title: "Chapter Detail",
};

export default async function ChapterDetailPage({ params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  const canRead = await hasPermission(session.user.id, PERMISSIONS.CHAPTER_READ);
  const recordedLectures = await teamRecordedLectureFilter(session.user.id);
  if (!canRead) redirect("/team");

  // Another teacher's chapter can't be opened; editing needs it to be your own
  // (or the "manage all chapters" permission).
  const scope = await getChapterScope(session.user.id);
  if (!(await canAccessChapter(scope, params.id, "read"))) redirect("/team/chapters");
  const canUpdate =
    (await hasPermission(session.user.id, PERMISSIONS.CHAPTER_UPDATE)) && (await canAccessChapter(scope, params.id, "write"));
  const canReviewPermission = await hasPermission(session.user.id, PERMISSIONS.CHAPTER_REVIEW);
  // Old classes (from a YouTube link) are added by whoever manages the schedule.
  const canManageSchedule = await hasPermission(session.user.id, PERMISSIONS.BATCH_SCHEDULE_MANAGE);
  // Who may put this chapter (and its tests) into a batch, and the batches to choose from.
  const canAssignBatches = await canAssignChapterBatches(session.user.id);
  const batchOptions = canAssignBatches ? await prisma.batch.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];

  const chapter = await prisma.chapter.findUnique({
    where: { id: params.id },
    include: {
      subject: { include: { course: true } },
    },
  });
  if (!chapter || chapter.isDeleted) notFound();

  // Tests whose set time has come are published before the list is shown.
  await publishDueTests({ chapterId: chapter.id });

  const [user, lectures, dpps, tests, reviews, batchChapters, scheduledBatches] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      include: { role: true },
    }),
    prisma.lecture.findMany({
      where: { chapterId: chapter.id, isDeleted: false, ...recordedLectures },
      include: { teacher: { include: { user: { select: { name: true, photoUrl: true, email: true } } } } },
      orderBy: { order: "asc" },
    }),
    prisma.dpp.findMany({
      where: { chapterId: chapter.id },
      include: { _count: { select: { questions: true } } },
      orderBy: { level: "asc" },
    }),
    prisma.test.findMany({
      where: { chapterId: chapter.id },
      include: { _count: { select: { sections: true, attempts: true } }, sections: { select: { targetCount: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.chapterReview.findMany({
      where: { chapterId: chapter.id },
      include: {
        actor: { select: { name: true, email: true, photoUrl: true, role: { select: { name: true } } } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.batchChapter.findMany({
      where: { chapterId: chapter.id },
      include: {
        batch: { select: { id: true, name: true, code: true } },
      },
      orderBy: { assignedAt: "asc" },
    }),
    // Batches whose timetable actually has this chapter's classes.
    prisma.batchSchedule.findMany({
      where: { chapterId: chapter.id },
      distinct: ["batchId"],
      select: { batch: { select: { id: true, name: true } } },
    }),
  ]);

  // "Scheduled in": assigned batches plus any batch already running its classes.
  const scheduledInBatches = [
    ...batchChapters.map((bc) => ({ id: bc.batch.id, name: bc.batch.name })),
    ...scheduledBatches.map((s) => s.batch),
  ].filter((b, i, all) => all.findIndex((x) => x.id === b.id) === i);

  // Date, time and state of each lecture come from its class in the batch
  // timetable, so this page and My Schedule always agree.
  const scheduled = await lecturesAsScheduled(lectures, scheduledInBatches.map((b) => b.id), new Date(), chapter.id);
  const asScheduled = (l: (typeof lectures)[number]) => scheduled.byLecture.get(l.id)!;
  // Each lecture's YouTube live link saved on its classes (shown to whoever manages the schedule).
  const liveLinks = canManageSchedule ? await lectureLiveLinks(lectures.map((l) => l.id)) : new Map<string, string>();

  const isAdmin = user?.role?.name === "ADMIN" || user?.role?.name === "FOUNDER";
  const canReview = canReviewPermission && (isAdmin || chapter.createdById !== session.user.id);

  const mediumLabel =
    chapter.medium === "HINDI" ? "Hindi" : chapter.medium === "HINGLISH" ? "Hinglish" : "English";

  const firstLectureTeacher = lectures[0]?.teacher;
  const teacherName = firstLectureTeacher?.user?.name || session.user.name || "Senior Faculty";
  const teacherPhoto = firstLectureTeacher?.user?.photoUrl || null;

  // Build 1-to-1 Roadmap steps: exactly 1 lecture per step
  const roadmapGroups: RoadmapTopicGroup[] =
    lectures.length > 0
      ? lectures.map((l, idx) => ({
          id: `step-${l.id}`,
          stepNumber: l.order || idx + 1,
          title: l.title || `${chapter.title} Lec : ${String(idx + 1).padStart(2, "0")}`,
          lectures: [
            {
              id: l.id,
              title: l.title,
              order: l.order || idx + 1,
              videoUrl: l.videoUrl,
              notesUrl: l.slidesUrl,
              isCompleted: false,
              isLocked: false,
            },
          ],
          notes: [
            {
              id: `notes-${l.id}`,
              title: `${l.title} — Class Notes (PDF)`,
              pdfUrl: l.slidesUrl || undefined,
            },
          ],
        }))
      : [
          {
            id: "step-1",
            stepNumber: 1,
            title: `${chapter.title} Lec : 01`,
            lectures: [
              {
                id: "lec-demo-1",
                title: `${chapter.title} Lec : 01`,
                order: 1,
                videoUrl: "#",
                isCompleted: false,
                isLocked: false,
              },
            ],
            notes: [
              {
                id: "notes-demo-1",
                title: `${chapter.title} Lec : 01 — Class Notes (PDF)`,
              },
            ],
          },
        ];

  // totalDurationMin previously used `lectures.length * 45 || 180` — an
  // assumed 45 min/lecture (and a fake 180 fallback for zero lectures)
  // instead of summing each Lecture's own real `durationMin`. rating/
  // learnerCount/reviews previously were hardcoded fake data (4.9 stars,
  // 51,200 learners, 3 fabricated named reviews with fake relative
  // dates) — there is no student-rating data model for chapters in this
  // schema at all, so these are now omitted/empty rather than fabricated.
  const totalDurationMin = lectures.reduce((sum, l) => sum + (l.durationMin || 0), 0);

  const studentPreviewData: ChapterDetailData = {
    id: chapter.id,
    title: chapter.title,
    medium: mediumLabel,
    subjectName: chapter.subject.title,
    className: chapter.subject.course?.title?.includes("12") ? "Class 12" : "Class 11",
    courseTitle: chapter.subject.course?.title || "NEET / JEE / CBSE",
    totalDurationMin,
    totalLectures: lectures.length,
    totalDpps: dpps.length,
    totalTests: tests.length,
    averageRating: null,
    learnerCount: null,
    learningOutcomes: [
      `Understand fundamental principles and concepts of ${chapter.title}`,
      `Master core formulas, reactions, and analytical problem-solving techniques`,
      `High-yield previous years questions (PYQs) for NEET & JEE examination patterns`,
      `Line-by-line NCERT canonical coverage with visual demonstrations`,
      `Daily practice problems (DPPs) with timed chapter assessments`,
    ],
    teacher: {
      name: teacherName,
      designation: `Faculty in ${chapter.subject.title} · Atomic Pathshala`,
      photo: teacherPhoto,
      bio: `Dedicated academic mentor specializing in ${chapter.subject.title}, helping students achieve conceptual mastery and top scores in NEET and JEE.`,
    },
    roadmap: roadmapGroups,
    reviews: [],
    firstLectureId: lectures[0]?.id || null,
  };

  return (
    <div className="max-w-6xl">
      {/* Main View Wrapper with Teacher Overview and Unified Schedule */}
      <ChapterTeamViewWrapper
        chapterId={chapter.id}
        chapterCode={chapter.chapterId}
        chapterTitle={chapter.title}
        chapterMedium={chapter.medium}
        chapterStatus={chapter.status}
        subjectTitle={chapter.subject.title}
        courseTitle={chapter.subject.course?.title}
        teacherName={teacherName}
        teacherPhoto={teacherPhoto}
        initialLectures={[
          ...lectures.map((l) => ({
          id: l.id,
          title: l.title,
          videoUrl: l.videoUrl,
          liveYoutubeUrl: liveLinks.get(l.id) ?? null,
          educatorVideoUrl: l.educatorVideoUrl,
          slidesUrl: l.slidesUrl,
          ...asScheduled(l),
          language: l.language,
          order: l.order,
          createdAt: l.createdAt,
          teacher: l.teacher,
          })),
          // Classes added straight to the batch timetable for this chapter (no lecture of their own).
          ...scheduled.timetableOnly.map((c, i) => ({
            ...c,
            id: c.scheduleId,
            videoUrl: "",
            liveYoutubeUrl: null,
            educatorVideoUrl: null,
            slidesUrl: null,
            language: "",
            order: lectures.length + i + 1,
            createdAt: c.scheduledDate ?? new Date(),
            teacher: null,
            timetableOnly: true,
          })),
        ]}
        initialDpps={dpps.map((d) => ({
          id: d.id,
          code: d.code,
          name: d.name,
          level: d.level,
          difficulty: d.difficulty,
          estimatedTimeMin: d.estimatedTimeMin,
          correctMarks: d.correctMarks,
          incorrectMarks: d.incorrectMarks,
          status: d.status,
          createdAt: d.createdAt,
          _count: d._count,
        }))}
        initialTests={tests.map((t) => ({
          id: t.id,
          code: t.code,
          name: t.name,
          durationMin: t.durationMin,
          correctMarks: t.correctMarks,
          incorrectMarks: t.incorrectMarks,
          examType: t.examType,
          status: t.status,
          openTime: t.openTime,
          questionCount: t.sections.reduce((sum, s) => sum + (s.targetCount || 0), 0) || null,
          createdAt: t.createdAt,
          _count: t._count,
        }))}
        canEdit={canUpdate}
        canReview={canReview}
        canManageSchedule={canManageSchedule}
        chapterBatches={scheduledInBatches}
        batchOptions={batchOptions}
        canAssignBatches={canAssignBatches}
        reviews={reviews.map((r) => ({
          id: r.id,
          action: r.action,
          comment: r.comment,
          previousStatus: r.previousStatus,
          newStatus: r.newStatus,
          createdAt: r.createdAt,
          actor: {
            name: r.actor.name,
            email: r.actor.email,
            photoUrl: r.actor.photoUrl,
            role: r.actor.role ? { name: r.actor.role.name } : null,
          },
        }))}
        studentPreviewData={studentPreviewData}
        assignedBatches={scheduledInBatches}
      />
    </div>
  );
}