import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { extractYouTubeVideoId } from "../src/lib/live-class/youtube-url";
import { formatDate, formatDateTime } from "../src/lib/utils/date";

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

test("YouTube URL extraction validates standard, shorts, live, nocookie, and rejects invalid URLs", () => {
  assert.equal(extractYouTubeVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/live/dQw4w9WgXcQ?feature=share"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeVideoId("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeVideoId("not-a-valid-url"), null);
  assert.equal(extractYouTubeVideoId(""), null);
});

test("IST date utilities format UTC timestamps in Asia/Kolkata without UTC day shift", () => {
  // 2026-05-10T20:00:00.000Z is 2026-05-11 01:30 AM IST
  const d = "2026-05-10T20:00:00.000Z";
  assert.match(formatDate(d), /11 May 2026/);
  assert.match(formatDateTime(d), /11 May 2026/);
  assert.equal(formatDate(null), "—");
});

test("Chapter import, batch removal, and dependency-aware deletion invariants hold", () => {
  const importRoute = read("src/app/api/team/batches/[id]/chapters/route.ts");
  assert.match(importRoute, /must be approved before importing/);
  assert.match(importRoute, /batchChapter\s*\.delete/);

  const unassignRoute = read("src/app/api/team/batches/[id]/chapter-assignments/[chapterId]/route.ts");
  assert.match(unassignRoute, /batchSchedules/);
  assert.match(unassignRoute, /schedulesDeleted/);
  assert.match(unassignRoute, /schedulesPreserved/);

  const boardUi = read("src/components/team-portal/BatchContentBoard.tsx");
  assert.match(boardUi, /chapter-assignments/);
  assert.match(boardUi, /Remove/);

  const orphanCleanup = read("src/lib/schedule/orphan-cleanup.ts");
  assert.doesNotMatch(orphanCleanup, /tx\.attempt\.deleteMany|db\.attempt\.deleteMany/);
  assert.match(orphanCleanup, /linkedTestsWithAttempts/);

  const deletionSvc = read("src/lib/academic/deletion-service.ts");
  assert.match(deletionSvc, /collectChapterStorageCandidates/);
  assert.match(deletionSvc, /cleanupUnreferencedChapterStorage/);
});

test("Student schedule and historical test visibility fixes are in place", () => {
  const pub = read("src/lib/tests/scheduled-publish.ts");
  assert.doesNotMatch(pub, /else \{\s*return 0;\s*\}/);

  const schedPage = read("src/app/(student)/schedule/page.tsx");
  assert.doesNotMatch(schedPage, /90 \* 24 \* 3600 \* 1000/);
  assert.match(schedPage, /seenTestKeys/);

  const myTests = read("src/app/api/tests/my/route.ts");
  assert.match(myTests, /startsAt:\s*t\.openTime/);

  const dash = read("src/app/(student)/dashboard/page.tsx");
  assert.match(dash, /Asia\/Kolkata/);
  assert.match(dash, /\+05:30/);
});

test("Live class start validation, back navigation, and session persistence fixes are in place", () => {
  const startRoute = read("src/app/api/team/live-class/[scheduleId]/start/route.ts");
  assert.match(startRoute, /INVALID_YOUTUBE_URL/);
  assert.match(startRoute, /MISSING_YOUTUBE_URL/);
  assert.doesNotMatch(startRoute, /runInAppRoom/);
  assert.match(startRoute, /\.\.\.\(resetBoard && \{ activePageNumber: 1 \}\)/);

  const broadcastRoute = read("src/app/api/team/live-class/[scheduleId]/broadcast/route.ts");
  assert.match(broadcastRoute, /INVALID_YOUTUBE_URL/);
  assert.match(broadcastRoute, /MISSING_YOUTUBE_URL/);

  const teacherRoom = read("src/components/live-class/TeacherLiveClassRoom.tsx");
  assert.match(teacherRoom, /useBlockBrowserBack/);
  assert.match(teacherRoom, /flushAutosaveRef\.current\?\.\(\)/);
  assert.match(teacherRoom, /targetPageId = currentPg\.id/);
  assert.match(teacherRoom, /hasInvalidTypedYoutube/);

  const studentRoom = read("src/components/live-class/StudentLiveClassRoom.tsx");
  assert.match(studentRoom, /useBlockBrowserBack/);

  const iosSwipe = read("src/components/layout/IosSwipeBack.tsx");
  assert.match(iosSwipe, /\\\/team\\\/live-class/);

  const bySchedule = read("src/app/api/whiteboard/sessions/by-schedule/[batchScheduleId]/route.ts");
  assert.match(bySchedule, /activePageNumber:\s*true/);
});

test("Recorded playback authorization and signed URL renewal are in place", () => {
  const watchPage = read("src/app/(student)/watch/[lectureId]/page.tsx");
  assert.match(watchPage, /lecture\.isDeleted \|\| lecture\.chapter\?\.isDeleted/);
  assert.match(watchPage, /candidateBatchIds/);

  const player = read("src/components/student/AtomicVideoPlayer.tsx");
  assert.match(player, /useBackNavigation/);
  assert.match(player, /onVideoError=\{refreshPlaybackUrl\}/);
  assert.match(player, /\/api\/student\/watch\/\$\{lectureId\}\/playback/);
});

test("Obsolete OpenAI and Anthropic flags/configs are removed while retaining Gemini", () => {
  const openai = read("src/lib/ai-provider/openai.ts");
  const claude = read("src/lib/ai-provider/claude.ts");
  assert.doesNotMatch(openai, /SIMULATE_MISSING_AI_PROVIDERS/);
  assert.doesNotMatch(claude, /SIMULATE_MISSING_AI_PROVIDERS/);

  const notes = read("src/lib/recorded-lectures/notes.ts");
  assert.doesNotMatch(notes, /OPENAI_API_KEY|from "openai"/);

  const providersPage = read("src/app/(team)/team/content-studio/providers/page.tsx");
  assert.doesNotMatch(providersPage, /<option value="OPENAI">/);
  assert.doesNotMatch(providersPage, /<option value="ANTHROPIC">/);

  const comparePage = read("src/app/(team)/team/content-studio/compare/page.tsx");
  assert.doesNotMatch(comparePage, /OpenAI \/ ChatGPT|Anthropic Claude/);
});
