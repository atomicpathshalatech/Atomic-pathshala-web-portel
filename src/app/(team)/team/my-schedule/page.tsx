import type { Metadata } from "next";
import { requireTeamSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { HorizontalScheduleCalendar, type ScheduleItem, type BatchOption } from "@/components/schedule/HorizontalScheduleCalendar";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "My Teaching Schedule",
};

export default async function TeacherMySchedulePage({
  searchParams,
}: {
  searchParams?: { blocked?: string; reason?: string };
}) {
  const { user } = await requireTeamSession();
  const teacher = await prisma.teacher.findUnique({
    where: { userId: user.id },
    include: { user: true },
  });
  const blockedReason = searchParams?.blocked === "1" ? searchParams?.reason || "That class isn't accessible right now." : null;

  if (!teacher) {
    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <header>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">
            My Schedule
          </h1>
        </header>
        {blockedReason && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-4 py-3 text-xs md:text-sm text-amber-800 dark:text-amber-200">
            <span className="material-symbols-outlined text-base mt-0.5">info</span>
            <p>{blockedReason}</p>
          </div>
        )}
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-slate-500">
          This account does not have a teacher profile, so there is no teaching timetable to show here.
        </div>
      </div>
    );
  }

  // Clean up any legacy orphaned/expired schedules (e.g., deleted chapters like GOC 2).
  const { cleanupLegacyOrphanedSchedules } = await import("@/lib/academic/deletion-service");
  const { NON_ORPHAN_SCHEDULE_WHERE } = await import("@/lib/schedule/orphan-cleanup");
  await cleanupLegacyOrphanedSchedules().catch(() => ({ deletedOrphans: 0, expiredCount: 0 }));

  // Fetch all schedules for this teacher without filtering out past dates.
  // `isTest` rows (Whiteboard Test Lab) are never real classes — hidden here.
  const [rawSchedules, doubtBookings] = await Promise.all([
    prisma.batchSchedule.findMany({
      where: {
        isTest: false, ...NON_ORPHAN_SCHEDULE_WHERE,
        NOT: [{ chapter: { isDeleted: true } }, { lecture: { isDeleted: true } }],
        OR: [
          { teacherId: teacher.id },
          { batch: { teachers: { some: { teacherId: teacher.id } } } },
        ],
      },
      orderBy: { startsAt: "asc" },
      include: {
        batch: true,
        teacher: { include: { user: true } },
        lecture: {
          select: { id: true, videoUrl: true, recordedMedia: { select: { id: true } } },
        },
        liveWhiteboardSession: {
          select: {
            id: true,
            status: true,
            livePhase: true,
            videoTransport: true,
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
    }),
    prisma.doubtBooking.findMany({
      where: {
        teacherId: teacher.id,
        status: { in: ["CONFIRMED", "COMPLETED"] },
      },
      include: {
        slot: true,
        student: {
          include: {
            user: { select: { name: true, email: true, photoUrl: true } },
          },
        },
      },
      orderBy: { slot: { startTime: "asc" } },
    }),
  ]);

  if (rawSchedules.length === 0 && doubtBookings.length === 0) {
    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <header>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">
            My Teaching Schedule
          </h1>
          <p className="text-xs md:text-sm text-slate-500 mt-1">
            Every class across the batches you teach and 1:1 doubt sessions, in one place.
          </p>
        </header>
        {blockedReason && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-4 py-3 text-xs md:text-sm text-amber-800 dark:text-amber-200">
            <span className="material-symbols-outlined text-base mt-0.5">info</span>
            <p>{blockedReason}</p>
          </div>
        )}
        <div className="rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-12 text-center text-slate-500 text-xs md:text-sm">
          Nothing scheduled for you yet — once a batch adds you to its timetable or a student books a doubt session, your classes will show up here.
        </div>
      </div>
    );
  }

  // Unique batches for filter tab
  const batchMap = new Map<string, BatchOption>();
  for (const s of rawSchedules) {
    if (!batchMap.has(s.batch.id)) {
      batchMap.set(s.batch.id, {
        id: s.batch.id,
        name: s.batch.name,
        code: s.batch.code,
      });
    }
  }

  if (doubtBookings.length > 0) {
    batchMap.set("doubt-sessions", {
      id: "doubt-sessions",
      name: "1:1 Doubt Sessions",
      code: "1:1",
    });
  }

  const batches = Array.from(batchMap.values());

  const batchScheduleItems: ScheduleItem[] = rawSchedules.map((s) => ({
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
      : null,
    classMode: s.classMode,
    lectureId: s.lectureId,
    lectureVideoUrl: s.lecture?.videoUrl || null,
    isRecorded: s.classMode === "RECORDED" || Boolean(s.lecture?.recordedMedia),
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
  }));

  const doubtScheduleItems: ScheduleItem[] = doubtBookings.map((b) => ({
    id: `doubt-booking-${b.id}`,
    title: `1:1 Doubt Session: ${b.student.user.name || "Student"}`,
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
      id: teacher.id,
      user: {
        name: teacher.user.name,
        email: teacher.user.email,
      },
    },
    bookingId: b.id,
    studentName: b.student.user.name,
  }));

  const allSchedules: ScheduleItem[] = [...batchScheduleItems, ...doubtScheduleItems].sort(
    (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()
  );

  return (
    <HorizontalScheduleCalendar
      schedules={allSchedules}
      batches={batches}
      role="TEACHER"
      title="My Teaching Schedule"
      subtitle={`${batches.length} Category${batches.length === 1 ? "" : "s"} • Manage & Start Classrooms`}
      blockedReason={blockedReason}
    />
  );
}
