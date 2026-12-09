import type { Metadata } from "next";
import { redirect, notFound } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac/guard";
import { PERMISSIONS } from "@/lib/rbac/permissions";
import { BatchDetailClient } from "@/components/team-portal/BatchDetailClient";
import { extractYouTubeVideoId } from "@/lib/live-class/youtube";
import { isSuperAdminUser } from "@/lib/rbac/guard";
import { teamRecordedSlotFilter } from "@/lib/recorded-lectures/visibility";
import { NON_ORPHAN_SCHEDULE_WHERE } from "@/lib/schedule/orphan-cleanup";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Batch Management & Course Flow",
};

export default async function BatchDetailPage({ params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  const canRead = await hasPermission(session.user.id, PERMISSIONS.BATCH_READ);
  const recordedSlots = await teamRecordedSlotFilter(session.user.id);
  if (!canRead) redirect("/team");

  const [canUpdate, canManageEnrollment, canManageSchedule] = await Promise.all([
    hasPermission(session.user.id, PERMISSIONS.BATCH_UPDATE),
    hasPermission(session.user.id, PERMISSIONS.BATCH_ENROLLMENT_MANAGE),
    hasPermission(session.user.id, PERMISSIONS.BATCH_SCHEDULE_MANAGE),
  ]);

  const batch = await prisma.batch.findUnique({
    where: { id: params.id },
    include: {
      course: { select: { id: true, title: true } },
      teachers: { include: { teacher: { include: { user: true } } } },
      enrollments: {
        include: { student: { include: { user: true } } },
        orderBy: { enrolledAt: "desc" },
      },
      schedules: {
        // Scheduled recorded lectures: only the owner sees them on the team side.
        where: { ...recordedSlots, ...NON_ORPHAN_SCHEDULE_WHERE },
        // The chapter rides along because the Content tab lists the chapters
        // imported into this batch, and a batch only knows its chapters
        // through the schedules that reference them — there is no direct
        // Batch → Chapter relation.
        include: {
          teacher: { include: { user: true } },
          liveWhiteboardSession: true,
          lecture: { select: { videoUrl: true, educatorVideoUrl: true } },
          chapter: {
            select: {
              id: true,
              chapterId: true,
              title: true,
              status: true,
              subject: { select: { title: true } },
              _count: { select: { lectures: true, dpps: true, tests: true } },
            },
          },
        },
        orderBy: { startsAt: "asc" },
      },
    },
  });
  if (!batch) notFound();

  /**
   * Material for the "All PDFs" tab.
   *
   * Nothing here is uploaded by hand — every entry already exists elsewhere
   * and is simply gathered per batch:
   *   class notes  → the PDF the whiteboard pipeline produces when a live
   *                  class ends (WhiteboardSession.pdfStatus = READY)
   *   DPPs / tests → whatever hangs off the chapters imported into this batch
   *
   * A batch reaches its chapters only through its schedules, so the chapter
   * ids are derived first and then reused for both lookups.
   */
  // Test series & chapters directly assigned to this batch
  const [importedSeries, assignedBatchChapters] = await Promise.all([
    prisma.batchTestSeries.findMany({ where: { batchId: batch.id }, select: { testSeriesId: true } }),
    prisma.batchChapter.findMany({
      where: { batchId: batch.id, chapter: { isDeleted: false, deletedAt: null } },
      select: {
        chapter: {
          select: {
            id: true,
            chapterId: true,
            title: true,
            status: true,
            subject: { select: { title: true } },
            _count: { select: { lectures: true, dpps: true, tests: true } },
          },
        },
      },
    }),
  ]);
  const scheduleIds = batch.schedules.map((s) => s.id);
  const importedChapterIds = Array.from(
    new Set([
      ...batch.schedules.map((s) => s.chapterId).filter((id): id is string => Boolean(id)),
      ...assignedBatchChapters.map((bc) => bc.chapter.id),
    ])
  );
  const seriesIds = importedSeries.map((s) => s.testSeriesId);
  const isSuperAdmin = await isSuperAdminUser(session.user.id);

  const [allTeachers, allStudents, classNoteSessions, chapterDpps, chapterTests] = await Promise.all([
    canUpdate
      ? prisma.teacher.findMany({
          select: { id: true, employeeCode: true, department: true, user: { select: { name: true } } },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
    canManageEnrollment
      ? prisma.student.findMany({
          select: {
            id: true,
            enrollmentNumber: true,
            class: true,
            user: { select: { name: true, email: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 500,
        })
      : Promise.resolve([]),

    scheduleIds.length
      ? prisma.whiteboardSession.findMany({
          where: { batchScheduleId: { in: scheduleIds }, pdfStatus: "READY" },
          select: {
            id: true,
            title: true,
            endedAt: true,
            batchSchedule: { select: { subject: true, title: true, startsAt: true } },
          },
          orderBy: { endedAt: "desc" },
        })
      : Promise.resolve([]),

    importedChapterIds.length
      ? prisma.dpp.findMany({
          where: { chapterId: { in: importedChapterIds } },
          select: {
            id: true,
            code: true,
            name: true,
            subject: true,
            chapter: true,
            status: true,
            questionTargetCount: true,
          },
          orderBy: [{ subject: "asc" }, { createdAt: "desc" }],
        })
      : Promise.resolve([]),

    importedChapterIds.length || seriesIds.length
      ? prisma.test.findMany({
          where: {
            archived: false,
            OR: [
              ...(importedChapterIds.length ? [{ chapterId: { in: importedChapterIds } }] : []),
              ...(seriesIds.length ? [{ testSeriesId: { in: seriesIds } }] : []),
            ],
          },
          select: {
            id: true,
            name: true,
            code: true,
            status: true,
            durationMin: true,
            openTime: true,
            sections: { select: { subject: true }, orderBy: { order: "asc" } },
            testSeries: { select: { id: true, name: true } },
            chapter: { select: { title: true, subject: { select: { title: true } } } },
          },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
  ]);

  return (
    <BatchDetailClient
      batch={{
        id: batch.id,
        name: batch.name,
        code: batch.code,
        description: batch.description,
        targetExam: batch.targetExam,
        status: batch.status,
        startDate: batch.startDate ? batch.startDate.toISOString() : null,
        endDate: batch.endDate ? batch.endDate.toISOString() : null,
        capacity: batch.capacity,
        course: batch.course,
      }}
      teachers={batch.teachers.map((t) => ({
        id: t.id,
        teacherId: t.teacherId,
        subject: t.subject,
        teacher: {
          employeeCode: t.teacher.employeeCode,
          department: t.teacher.department,
          user: { name: t.teacher.user.name },
        },
      }))}
      activeStudentCount={batch.enrollments.filter((e) => e.status === "ACTIVE").length}
      enrollments={(canManageEnrollment ? batch.enrollments : []).map((e) => ({
        id: e.id,
        studentId: e.studentId,
        status: e.status,
        enrolledAt: e.enrolledAt.toISOString(),
        student: {
          enrollmentNumber: e.student.enrollmentNumber,
          class: e.student.class,
          targetExam: e.student.targetExam,
          user: { name: e.student.user.name, email: e.student.user.email },
        },
      }))}
      schedules={batch.schedules.map((s) => ({
        id: s.id,
        title: s.title,
        subject: s.subject,
        type: s.type,
        status: s.status,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        notes: s.notes,
        teacherId: s.teacherId,
        teacher: s.teacher ? { user: { name: s.teacher.user.name } } : null,
        classMode: s.classMode,
        liveWhiteboardSession: s.liveWhiteboardSession
          ? {
              id: s.liveWhiteboardSession.id,
              status: s.liveWhiteboardSession.status,
              livePhase: s.liveWhiteboardSession.livePhase,
              actualStartedAt: s.liveWhiteboardSession.actualStartedAt?.toISOString() ?? null,
              actualEndedAt: s.liveWhiteboardSession.actualEndedAt?.toISOString() ?? null,
              videoTransport: s.liveWhiteboardSession.videoTransport,
              youtubeVideoId: s.liveWhiteboardSession.youtubeVideoId,
              youtubeBroadcastId: s.liveWhiteboardSession.youtubeBroadcastId,
            }
          : null,
        // The YouTube link the chapter's lecture already has — editing the
        // class here starts from it instead of asking for it again.
        lectureYoutubeId:
          (s.lecture?.videoUrl ? extractYouTubeVideoId(s.lecture.videoUrl) : null) ??
          (s.lecture?.educatorVideoUrl ? extractYouTubeVideoId(s.lecture.educatorVideoUrl) : null),
        chapter: s.chapter
          ? {
              id: s.chapter.id,
              chapterId: s.chapter.chapterId,
              title: s.chapter.title,
              status: s.chapter.status,
              subjectTitle: s.chapter.subject?.title ?? null,
              lectureCount: s.chapter._count.lectures,
              dppCount: s.chapter._count.dpps,
              testCount: s.chapter._count.tests,
            }
          : null,
      }))}
      calendarSchedules={batch.schedules
        .filter((s) => !s.isTest)
        .map((s) => ({
          id: s.id,
          title: s.title,
          subject: s.subject,
          type: s.type,
          status: s.status,
          startsAt: s.startsAt.toISOString(),
          endsAt: s.endsAt.toISOString(),
          batchId: batch.id,
          batch: { id: batch.id, name: batch.name, code: batch.code },
          teacher: s.teacher ? { id: s.teacher.id, user: { name: s.teacher.user.name, email: s.teacher.user.email } } : null,
          lectureId: s.lectureId,
          lectureVideoUrl: s.lecture?.videoUrl ?? null,
          classMode: s.classMode,
          liveWhiteboardSession: s.liveWhiteboardSession
            ? {
                id: s.liveWhiteboardSession.id,
                status: s.liveWhiteboardSession.status,
                livePhase: s.liveWhiteboardSession.livePhase,
                videoTransport: s.liveWhiteboardSession.videoTransport,
                recordingStatus: s.liveWhiteboardSession.recordingStatus,
                recordingStorageKey: s.liveWhiteboardSession.recordingStorageKey,
                pdfStatus: s.liveWhiteboardSession.pdfStatus,
                pdfStorageKey: s.liveWhiteboardSession.pdfStorageKey,
                presentationUrl: s.liveWhiteboardSession.presentationUrl,
                youtubeArchiveVideoUrl: s.liveWhiteboardSession.youtubeArchiveVideoUrl,
                youtubeVideoId: s.liveWhiteboardSession.youtubeVideoId,
              }
            : null,
        }))}
      classNotes={classNoteSessions.map((s) => ({
        sessionId: s.id,
        title: s.batchSchedule?.title || s.title,
        subject: s.batchSchedule?.subject || "General",
        heldOn: (s.endedAt ?? s.batchSchedule?.startsAt ?? null)?.toISOString() ?? null,
      }))}
      dpps={chapterDpps.map((d) => ({
        id: d.id,
        code: d.code,
        name: d.name,
        subject: d.subject || "General",
        chapter: d.chapter,
        status: d.status,
        questionCount: d.questionTargetCount,
      }))}
      tests={chapterTests.map((t) => ({
        id: t.id,
        name: t.name,
        code: t.code,
        status: t.status,
        durationMin: t.durationMin,
        subject:
          t.chapter?.subject?.title ||
          (t.sections.length === 1 ? t.sections[0]!.subject : t.sections.length > 1 ? "Full Syllabus" : "General"),
        chapterTitle: t.chapter?.title ?? null,
        scheduledAt: t.openTime ? t.openTime.toISOString() : null,
        series: t.testSeries ? { id: t.testSeries.id, name: t.testSeries.name } : null,
      }))}
      allTeachers={allTeachers}
      allStudents={allStudents}
      assignedChapters={assignedBatchChapters.map((bc) => ({
        id: bc.chapter.id,
        chapterId: bc.chapter.chapterId,
        title: bc.chapter.title,
        status: bc.chapter.status,
        subjectTitle: bc.chapter.subject?.title ?? null,
        lectureCount: bc.chapter._count.lectures,
        dppCount: bc.chapter._count.dpps,
        testCount: bc.chapter._count.tests,
      }))}
      canUpdate={canUpdate}
      canManageEnrollment={canManageEnrollment}
      canManageSchedule={canManageSchedule}
      isSuperAdmin={isSuperAdmin}
    />
  );
}
