import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  resolveStaticClassVideoUrl,
  classHasPlayableSource,
  classHasReadyRecording,
} from "../src/lib/schedule/class-video";

const ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("resolveStaticClassVideoUrl resolves a class's video from its stored sources, by id — never a date", () => {
  // YouTube archive wins when completed.
  assert.equal(
    resolveStaticClassVideoUrl({
      youtubeArchiveStatus: "COMPLETED",
      youtubeArchiveVideoUrl: "https://youtube.com/watch?v=archived0001",
      youtubeVideoId: "liveVideo001",
    }),
    "https://youtube.com/watch?v=archived0001"
  );

  // An incomplete archive is ignored; the (unlisted) live video is canonicalised.
  assert.equal(
    resolveStaticClassVideoUrl({ youtubeArchiveStatus: "PENDING", youtubeVideoId: "dQw4w9WgXcQ" }),
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  );

  // A full YouTube URL stored as the id is normalised to the canonical form.
  assert.equal(
    resolveStaticClassVideoUrl({ youtubeVideoId: "https://youtu.be/dQw4w9WgXcQ" }),
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
  );

  // Falls through to a linked schedule url, then the lecture's own video.
  assert.equal(
    resolveStaticClassVideoUrl({ scheduleYoutubeUrl: "https://youtube.com/watch?v=sched00001" }),
    "https://youtube.com/watch?v=sched00001"
  );
  assert.equal(
    resolveStaticClassVideoUrl({ lectureVideoUrl: "https://cdn.example.com/lecture.mp4" }),
    "https://cdn.example.com/lecture.mp4"
  );

  // No source at all → null (caller must show an explicit state, not bounce away).
  assert.equal(resolveStaticClassVideoUrl({}), null);
});

test("classHasReadyRecording only counts a READY file", () => {
  assert.equal(classHasReadyRecording({ recordingStorageKey: "k", recordingStatus: "READY" }), true);
  assert.equal(classHasReadyRecording({ recordingStorageKey: "k", recordingStatus: "PROCESSING" }), false);
  assert.equal(classHasReadyRecording({ recordingStatus: "READY" }), false);
  assert.equal(classHasReadyRecording({}), false);
});

test("classHasPlayableSource is the missing-video guard", () => {
  assert.equal(classHasPlayableSource({ recordingStorageKey: "k", recordingStatus: "READY" }), true);
  assert.equal(classHasPlayableSource({ youtubeVideoId: "dQw4w9WgXcQ" }), true);
  assert.equal(classHasPlayableSource({ recordingStorageKey: "k", recordingStatus: "PROCESSING" }), false);
  assert.equal(classHasPlayableSource({}), false);
});

test("the /watch route never silently redirects a student to today's schedule", () => {
  const route = readSrc("src/app/(student)/watch/[lectureId]/page.tsx");

  // No bare redirect to the schedule: today's schedule is where a failed
  // Play Class used to dump students. Every /schedule redirect must carry a
  // ?blocked=1 reason so the schedule shows a banner explaining what happened.
  assert.ok(
    !/redirect\(\s*["'`]\/schedule["'`]\s*\)/.test(route),
    "found a bare redirect('/schedule') — the silent 'bounce to today' bug"
  );
  assert.ok(route.includes("/schedule?blocked=1&reason="), "access-denied redirects must carry a reason");

  // Dead ends render an explicit, logged state instead of redirecting.
  assert.ok(route.includes("ClassUnavailable"), "must render an explicit unavailable state");
  assert.ok(route.includes('console.error("[watch]'), "failures must be logged server-side");
});

test("the /watch route guards a missing class id instead of defaulting to a demo video", () => {
  const route = readSrc("src/app/(student)/watch/[lectureId]/page.tsx");
  assert.ok(!route.includes('"demo-lecture"'), "must not fall back to a hardcoded demo lecture id");
  assert.ok(route.includes("missing class id"), "must explicitly guard a missing class id");
});
