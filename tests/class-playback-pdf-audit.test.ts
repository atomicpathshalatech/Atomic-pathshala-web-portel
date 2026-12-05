import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseYouTubeVideoId, canonicalYouTubeUrl } from "../src/lib/youtube/video-link";

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("parseYouTubeVideoId handles all supported URL formats and rejects invalid URLs", () => {
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://youtube.com/live/dQw4w9WgXcQ?feature=share"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYouTubeVideoId("https://example.com/not-youtube"), null);
  assert.equal(parseYouTubeVideoId(""), null);
  assert.equal(canonicalYouTubeUrl("dQw4w9WgXcQ"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
});

test("LectureVideoPlayer and YouTubeLivePlayer never redirect students to external youtube.com/watch", () => {
  const lecturePlayer = readSrc("src/components/video-player/LectureVideoPlayer.tsx");
  const livePlayer = readSrc("src/components/live-class/YouTubeLivePlayer.tsx");

  assert.equal(
    lecturePlayer.includes("https://www.youtube.com/watch?v="),
    false,
    "LectureVideoPlayer must not render an external youtube.com/watch link"
  );
  assert.equal(
    livePlayer.includes("https://www.youtube.com/watch?v="),
    false,
    "YouTubeLivePlayer must not render an external youtube.com/watch link"
  );
  assert.ok(
    lecturePlayer.includes('referrerPolicy="strict-origin-when-cross-origin"'),
    "LectureVideoPlayer iframe must set strict-origin-when-cross-origin referrerPolicy"
  );
  assert.ok(
    livePlayer.includes('referrerPolicy="strict-origin-when-cross-origin"'),
    "YouTubeLivePlayer iframe must set strict-origin-when-cross-origin referrerPolicy"
  );
  assert.ok(
    lecturePlayer.includes("Retry Playback"),
    "LectureVideoPlayer must provide an in-app Retry Playback button on embed errors"
  );
});

test("StudentLiveClassRoom renders whiteboard properly, supports view toggle, and keeps tablet header visible", () => {
  const room = readSrc("src/components/live-class/StudentLiveClassRoom.tsx");

  assert.ok(
    room.includes('{(!isLive || (isYouTube && activeViewMode === "STREAM")) ? ('),
    "Desktop stage must only show YouTubeLivePlayer when pre-live or when isYouTube && STREAM"
  );
  assert.ok(
    room.includes("hidden md:flex items-center justify-between"),
    "Desktop/tablet header must use hidden md:flex to match isDesktopViewport (min-width: 768px)"
  );
  assert.equal(
    room.includes("const hasYouTubeStream = Boolean(wb.youtubeVideoId)"),
    false,
    "Pre-created YouTube broadcast must not force phase=live before actualStartedAt or livePhase=LIVE"
  );
});

test("Class PDFs are wired in chapter roadmap, batch classes, assets API, and Android-safe ClassNotesPanel", () => {
  const chapterPage = readSrc("src/app/(student)/courses/[batchId]/subjects/[subjectId]/chapters/[chapterId]/page.tsx");
  const classesSection = readSrc("src/components/course-platform/ClassesSection.tsx");
  const notesPanel = readSrc("src/components/video-player/ClassNotesPanel.tsx");
  const assetsRoute = readSrc("src/app/api/schedule/[scheduleId]/assets/route.ts");

  assert.ok(
    chapterPage.includes("/api/whiteboard/sessions/${matchedSchedule.liveWhiteboardSession.id}/slides?format=pdf&open=1"),
    "Chapter page must wire whiteboard session PDFs for lecture steps"
  );
  assert.ok(
    chapterPage.includes("/api/whiteboard/sessions/${s.liveWhiteboardSession.id}/slides?format=pdf&open=1"),
    "Chapter page must wire whiteboard session PDFs for standalone schedule steps"
  );
  assert.ok(
    classesSection.includes("cls.lecture?.slidesUrl"),
    "ClassesSection must fall back to lecture.slidesUrl when wb.id is absent"
  );
  assert.ok(
    notesPanel.includes("isAndroidView"),
    "ClassNotesPanel must provide Android WebView fallback instead of a blank PDF iframe"
  );
  assert.ok(
    assetsRoute.includes('wbSession.presentationType === "PDF"'),
    "Schedule assets API must fall back to PDF presentationUrl when board pages are empty"
  );
});

test("Recorded lecture routing and page never 404 for regular lectures/schedules without recordedMedia", () => {
  const routing = readSrc("src/lib/recorded-lectures/routing.ts");
  const recordedPage = readSrc("src/app/(student)/recorded-lectures/[lectureId]/page.tsx");

  assert.ok(
    routing.includes("recordedMedia: { isNot: null }"),
    "recordedLecturePathFor must require recordedMedia before redirecting to /recorded-lectures"
  );
  assert.ok(
    recordedPage.includes("redirect(`/watch/${encodeURIComponent(lectureId)}`)"),
    "recorded-lectures/[lectureId] must fall back to /watch/[lectureId] when recordedMedia is absent"
  );
});
