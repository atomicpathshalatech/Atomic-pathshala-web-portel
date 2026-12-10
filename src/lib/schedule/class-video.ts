import { canonicalYouTubeUrl, parseYouTubeVideoId } from "@/lib/youtube/video-link";

/**
 * Every place a class/schedule can store the video it plays back. All of
 * these are resolved from the immutable class (schedule) id in the database —
 * a class's video is NEVER derived from the current date. This is the single
 * source of truth for "what does Play Class play", kept pure so it can be unit
 * tested without a database (see tests/play-class-recorded-redirect.test.ts).
 */
export type ClassVideoSources = {
  /** Atomic's own recording in R2 (uploaded by the Teacher app). */
  recordingStorageKey?: string | null;
  recordingStatus?: string | null;
  /** YouTube archive produced after a live-streamed class. */
  youtubeArchiveStatus?: string | null;
  youtubeArchiveVideoUrl?: string | null;
  /** The (unlisted) YouTube video the class streamed to / was linked to. */
  youtubeVideoId?: string | null;
  /** A YouTube link attached to the class from the lecture sheet. */
  scheduleYoutubeUrl?: string | null;
  /** A video link stored on the Lecture the class was held for. */
  lectureVideoUrl?: string | null;
};

/** A ready-to-presign Atomic recording file exists for this class. */
export function classHasReadyRecording(s: ClassVideoSources): boolean {
  return Boolean(s.recordingStorageKey) && s.recordingStatus === "READY";
}

/**
 * The playable video URL for a class, resolved from its stored sources in a
 * fixed priority order — YouTube archive, then the (unlisted) YouTube video,
 * then a YouTube/lecture link. The Atomic recording file is handled by the
 * caller (it needs an async presigned URL); everything here is synchronous.
 * Returns null when the class has no such source — the caller must then show
 * an explicit "not available yet" state, never silently send the student away.
 */
export function resolveStaticClassVideoUrl(s: ClassVideoSources): string | null {
  if (s.youtubeArchiveStatus === "COMPLETED" && s.youtubeArchiveVideoUrl) {
    return s.youtubeArchiveVideoUrl;
  }
  if (s.youtubeVideoId) {
    const id = parseYouTubeVideoId(s.youtubeVideoId) ?? s.youtubeVideoId;
    return canonicalYouTubeUrl(id);
  }
  if (s.scheduleYoutubeUrl) return s.scheduleYoutubeUrl;
  if (s.lectureVideoUrl) return s.lectureVideoUrl;
  return null;
}

/**
 * Whether the class has ANY playable video at all (recording file or a
 * YouTube/lecture source). This is the guard that decides whether "Play Class"
 * can play something — if it is false the student sees an explicit message, not
 * a silent bounce to today's schedule.
 */
export function classHasPlayableSource(s: ClassVideoSources): boolean {
  return classHasReadyRecording(s) || resolveStaticClassVideoUrl(s) !== null;
}
