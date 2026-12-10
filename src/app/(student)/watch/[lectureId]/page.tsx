import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStudentSession } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { AtomicVideoPlayer } from "@/components/student/AtomicVideoPlayer";
import { createPresignedDownloadUrl } from "@/lib/storage/r2-client";
import { reconcileRecordingStatus } from "@/lib/livekit/egress";
import { recordedLecturePathFor } from "@/lib/recorded-lectures/routing";
import { resolveStaticClassVideoUrl } from "@/lib/schedule/class-video";

export const metadata: Metadata = {
  title: "Lecture Video Player — Atomic Pathshala",
};

/**
 * Explicit, self-explaining state shown when a class cannot be played. This
 * route must NEVER silently bounce to the schedule on failure — that drops
 * the student onto today's schedule with no idea why their recorded class
 * didn't open (the "Play Class goes to today" bug). Every dead end lands
 * here instead, with a reason, and is logged server-side.
 */
function ClassUnavailable({
  title,
  icon = "hourglass_top",
  message = "The video of this class is not available yet. Please check back later.",
}: {
  title: string;
  icon?: string;
  message?: string;
}) {
  return (
    <div className="min-h-screen-safe w-full bg-[#031635] text-white flex flex-col items-center justify-center gap-4 px-6 text-center">
      <span className="material-symbols-outlined text-5xl text-blue-400">{icon}</span>
      <h1 className="text-lg font-bold">{title}</h1>
      <p className="text-sm text-slate-300 max-w-md">{message}</p>
      <Link href="/schedule" className="mt-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold transition">
        Back to Schedule
      </Link>
    </div>
  );
}

/** A class / lecture that has no video to play yet (recording still pending). */
function NoVideoYet({ title }: { title: string }) {
  return <ClassUnavailable title={title} />;
}

type ClassVideoSource = {
  youtubeUrl?: string | null;
  liveWhiteboardSession?: {
    youtubeArchiveStatus?: string | null;
    youtubeArchiveVideoUrl?: string | null;
    youtubeVideoId?: string | null;
    recordingStatus?: string | null;
    recordingStorageKey?: string | null;
  } | null;
};

/** The video of a class that was held for a lecture: its YouTube video, archive or recording. */
async function videoFromClasses(classes: ClassVideoSource[] | undefined): Promise<string | null> {
  for (const c of classes ?? []) {
    const wb = c.liveWhiteboardSession;
    if (wb?.recordingStatus === "READY" && wb.recordingStorageKey) {
      try {
        return await createPresignedDownloadUrl({ key: wb.recordingStorageKey, expiresInSeconds: 7200 });
      } catch (e) {
        console.error("Failed to create presigned download URL for recording", e);
      }
    }
  }
  for (const c of classes ?? []) {
    const wb = c.liveWhiteboardSession;
    const url = resolveStaticClassVideoUrl({
      youtubeArchiveStatus: wb?.youtubeArchiveStatus,
      youtubeArchiveVideoUrl: wb?.youtubeArchiveVideoUrl,
      youtubeVideoId: wb?.youtubeVideoId,
      scheduleYoutubeUrl: c.youtubeUrl,
    });
    if (url) return url;
  }
  return null;
}

/**
 * This route used to have ZERO entitlement checks — any logged-in student
 * could watch any batch's lecture (or mint a signed recording URL for any
 * class) just by navigating here with a guessed/shared id, bypassing the
 * enrollment, PUBLISHED-status, and DPP-progression gates the "real" lecture
 * route enforces. Fixed by requiring a session up front, redirecting a
 * resolved Lecture to the real, fully-gated route instead of re-serving it
 * here, and inline-gating the recording-playback branch with
 * resolveBatchAccess (the same centralized check every other batch-gated
 * route now uses).
 */
export default async function WatchLecturePage({ params }: { params?: { lectureId?: string } }) {
  const { student } = await requireStudentSession();
  const targetId = (params?.lectureId ?? "").trim();

  // Guard: a Play-Class link that lost its class id must show an explicit
  // error, not fall through to a placeholder or a silent bounce to today.
  if (!targetId) {
    console.error("[watch] missing class id in route params", { studentUserId: student.userId });
    return (
      <ClassUnavailable
        title="Class not specified"
        icon="error"
        message="We couldn't tell which class to open. Please go back to your schedule and tap Play Class again."
      />
    );
  }

  // A recorded lecture (or a class slot that plays one) has its own player
  // with its own access checks — its "video url" is that page, not a file.
  const recordedTarget = await recordedLecturePathFor(targetId);
  if (recordedTarget) redirect(recordedTarget);

  // 1. Try to find lecture from database
  let lecture = await prisma.lecture.findUnique({
    where: { id: targetId },
    include: {
      chapter: {
        include: {
          subject: true,
        },
      },
      teacher: {
        include: {
          user: {
            select: { name: true },
          },
        },
      },
      batchSchedules: {
        include: {
          liveWhiteboardSession: true,
        },
      },
    },
  });

  // 2. If not found by lecture ID, check if targetId is a BatchSchedule ID.
  // A class scheduled from a chapter has the SAME id as its lecture, so check
  // the class too — otherwise its recording never played and the student was
  // sent to the course/batch lecture page instead.
  const classWithSameId = lecture
    ? await prisma.batchSchedule.findUnique({ where: { id: targetId }, select: { id: true } })
    : null;
  if (!lecture || classWithSameId) {
    const schedule = await prisma.batchSchedule.findUnique({
      where: { id: targetId },
      include: {
        lecture: {
          include: {
            chapter: {
              include: {
                subject: true,
              },
            },
            teacher: {
              include: {
                user: {
                  select: { name: true },
                },
              },
            },
            batchSchedules: {
              include: {
                liveWhiteboardSession: true,
              },
            },
          },
        },
        chapter: {
          include: {
            subject: true,
          },
        },
        teacher: {
          include: {
            user: {
              select: { name: true },
            },
          },
        },
        liveWhiteboardSession: true,
      },
    });

    // A recorded class always plays here (the same unified player on every
    // device), even when it's linked to a Lecture row; only a class with
    // no recording of its own falls through to that lecture's route below.
    const sessionHasRecording = Boolean(
      (schedule?.liveWhiteboardSession?.youtubeArchiveStatus === "COMPLETED" &&
        schedule.liveWhiteboardSession.youtubeArchiveVideoUrl) ||
        schedule?.liveWhiteboardSession?.youtubeVideoId ||
        schedule?.liveWhiteboardSession?.recordingStorageKey ||
        // A YouTube video linked to the class from the lecture Sheet.
        schedule?.youtubeUrl
    );
    if (schedule?.lecture && !sessionHasRecording) {
      lecture = schedule.lecture;
    } else if (schedule) {
      const { resolveBatchAccess } = await import("@/lib/batch/entitlement");
      const access = await resolveBatchAccess(student.userId, schedule.batchId);
      if (
        access.status !== "ACTIVE_ENROLLMENT" &&
        access.status !== "ACTIVE_SUBSCRIPTION" &&
        access.status !== "ADMIN_GRANTED"
      ) {
        console.warn("[watch] schedule access denied", { scheduleId: schedule.id, batchId: schedule.batchId, studentUserId: student.userId, accessStatus: access.status });
        redirect(`/schedule?blocked=1&reason=${encodeURIComponent("This class belongs to a batch you're not enrolled in.")}`);
      }

      // A recording linked to a class ahead of time plays only from the class's time.
      const { isRecordingNotYetDue } = await import("@/lib/schedule/access-rules");
      if (isRecordingNotYetDue({ ...schedule, liveWhiteboardSession: schedule.liveWhiteboardSession })) {
        const when = schedule.startsAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
        redirect(`/schedule?blocked=1&reason=${encodeURIComponent(`This class opens on ${when}.`)}`);
      }

      let resolvedRecUrl = "";
      if (schedule.liveWhiteboardSession) {
        const updated = await reconcileRecordingStatus(schedule.liveWhiteboardSession);
        if (updated) {
          schedule.liveWhiteboardSession.recordingStatus = updated.recordingStatus;
          schedule.liveWhiteboardSession.recordingStorageKey = updated.recordingStorageKey;
        }
      }

      // Atomic's own recording first (uploaded by the Teacher app after the
      // class): it plays in our own player — no YouTube branding or links.
      // YouTube (archive, then the live video) only while that isn't there.
      if (schedule.liveWhiteboardSession?.recordingStorageKey && schedule.liveWhiteboardSession.recordingStatus === "READY") {
        try {
          resolvedRecUrl = await createPresignedDownloadUrl({
            key: schedule.liveWhiteboardSession.recordingStorageKey,
            expiresInSeconds: 7200,
          });
        } catch (e) {
          console.error("Failed to create presigned download URL for recording", e);
        }
      }
      // Fall back from the Atomic recording to YouTube archive, the (unlisted)
      // YouTube video, a linked YouTube url, then the lecture's own video — all
      // resolved from this class's stored sources by its immutable id, never
      // from the current date. (Single source of truth: resolveStaticClassVideoUrl.)
      if (!resolvedRecUrl) {
        resolvedRecUrl =
          resolveStaticClassVideoUrl({
            youtubeArchiveStatus: schedule.liveWhiteboardSession?.youtubeArchiveStatus,
            youtubeArchiveVideoUrl: schedule.liveWhiteboardSession?.youtubeArchiveVideoUrl,
            youtubeVideoId: schedule.liveWhiteboardSession?.youtubeVideoId,
            scheduleYoutubeUrl: schedule.youtubeUrl,
            lectureVideoUrl: schedule.lecture?.videoUrl,
          }) ?? "";
      }

      // A real class was matched, but there is no playable recording yet -
      // this used to fall back to a hardcoded placeholder YouTube video
      // (silently playing unrelated content instead of the lecture, with no
      // indication anything was wrong). Show the actual state instead, logged,
      // rather than a fake "broken player" or a silent bounce to today.
      if (!resolvedRecUrl) {
        console.error("[watch] class matched but has no playable video yet", { scheduleId: schedule.id, batchId: schedule.batchId });
        return <NoVideoYet title={schedule.title} />;
      }

      return (
        <AtomicVideoPlayer
          lectureId={schedule.id}
          watchContentKey={`schedule:${schedule.id}`}
          classKind="schedule"
          title={schedule.title}
          subjectTitle={schedule.subject || schedule.chapter?.subject?.title || "Live Class"}
          chapterTitle={schedule.chapter?.title || "Class Recording"}
          educatorName={schedule.teacher?.user?.name || "Atomic Faculty"}
          videoUrl={resolvedRecUrl}
          slidesUrl={schedule.lecture?.slidesUrl || schedule.liveWhiteboardSession?.presentationUrl || null}
        />
      );
    }
  }

  if (lecture) {
    if (lecture.isDeleted || lecture.chapter?.isDeleted) {
      console.error("[watch] lecture (or its chapter) is deleted", { lectureId: lecture.id });
      return (
        <ClassUnavailable
          title={lecture.title}
          icon="event_busy"
          message="This lecture is no longer available. It may have been removed from your course."
        />
      );
    }
    const { resolveBatchAccess } = await import("@/lib/batch/entitlement");
    const batchLinks = await prisma.batchChapter.findMany({
      where: { chapterId: lecture.chapterId },
      select: { batchId: true },
    });
    const candidateBatchIds = Array.from(
      new Set([
        ...batchLinks.map((b) => b.batchId),
        ...lecture.batchSchedules.map((s: { batchId?: string }) => s.batchId).filter((id): id is string => Boolean(id)),
      ])
    );
    let hasAccess = false;
    for (const bid of candidateBatchIds) {
      const access = await resolveBatchAccess(student.userId, bid);
      if (
        access.status === "ACTIVE_ENROLLMENT" ||
        access.status === "ACTIVE_SUBSCRIPTION" ||
        access.status === "ADMIN_GRANTED"
      ) {
        hasAccess = true;
        break;
      }
    }
    if (!hasAccess) {
      console.warn("[watch] lecture access denied", { lectureId: lecture.id, studentUserId: student.userId });
      redirect(`/schedule?blocked=1&reason=${encodeURIComponent("This lecture is for students of another batch.")}`);
    }

    // A lecture without a video link of its own plays the video of the class
    // held for it (the YouTube class) — never a placeholder.
    const lectureVideo = lecture.videoUrl || (await videoFromClasses(lecture.batchSchedules));
    if (!lectureVideo) return <NoVideoYet title={lecture.title} />;
    return (
      <AtomicVideoPlayer
        lectureId={lecture.id}
        watchContentKey={`lecture:${lecture.id}`}
        classKind="lecture"
        title={lecture.title}
        subjectTitle={lecture.chapter?.subject?.title || "Lecture"}
        chapterTitle={lecture.chapter?.title || "Chapter"}
        educatorName={lecture.teacher?.user?.name || "Atomic Faculty"}
        videoUrl={lectureVideo}
        slidesUrl={lecture.slidesUrl}
      />
    );
  }

  // Nothing in the database has this id (this used to play a demo video, then
  // later silently bounced to today's schedule). Show an explicit, logged
  // "not found" state so the student understands what happened.
  console.error("[watch] no class or lecture found for id", { targetId, studentUserId: student.userId });
  return (
    <ClassUnavailable
      title="Class not found"
      icon="search_off"
      message="We couldn't find this class. It may have been rescheduled or removed. Please open it again from your schedule."
    />
  );
}
