import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  clampSeekTime,
  detectVideoAdapterKind,
  exponentialBackoffDelay,
} from "../src/lib/video/adapters";
import {
  allowedIncrement,
  MAX_BEAT_SEC,
  parseContentKey,
  playedBetween,
} from "../src/lib/video/watch-time";

const ROOT = process.cwd();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("detectVideoAdapterKind routes HLS, R2 MP4, Live, and Legacy YouTube accurately", () => {
  assert.equal(
    detectVideoAdapterKind("https://cdn.atomicpathshala.in/lectures/bio-1/master.m3u8?token=abc"),
    "hls"
  );
  assert.equal(
    detectVideoAdapterKind("https://acc.r2.cloudflarestorage.com/bucket/lectures/bio-1.mp4?X-Amz-Signature=123"),
    "native"
  );
  assert.equal(
    detectVideoAdapterKind("https://acc.r2.cloudflarestorage.com/bucket/live/stream.mp4", "live"),
    "live"
  );
  assert.equal(
    detectVideoAdapterKind("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    "youtube"
  );
});

test("clampSeekTime prevents seeking outside valid media ranges", () => {
  assert.equal(clampSeekTime(-10, 1200), 0);
  assert.equal(clampSeekTime(NaN, 1200), 0);
  assert.equal(clampSeekTime(1500, 1200), 1200);
  assert.equal(clampSeekTime(345, 1200), 345);
});

test("exponentialBackoffDelay scales exponentially and caps at maxMs", () => {
  assert.equal(exponentialBackoffDelay(0, 1000, 15000), 1000);
  assert.equal(exponentialBackoffDelay(1, 1000, 15000), 2000);
  assert.equal(exponentialBackoffDelay(2, 1000, 15000), 4000);
  assert.equal(exponentialBackoffDelay(10, 1000, 15000), 15000);
});

test("watch-time rules prevent paused/seek inflation and validate contentKey", () => {
  assert.deepEqual(parseContentKey("lecture:lec_123456"), { kind: "lecture", id: "lec_123456" });
  assert.deepEqual(parseContentKey("schedule:sch_987654"), { kind: "schedule", id: "sch_987654" });
  assert.equal(parseContentKey("invalid:1"), null);

  // Paused (position didn't move) -> 0
  assert.equal(playedBetween({ at: 1000, pos: 50 }, { at: 6000, pos: 50 }), 0);
  // Seek forward 300s in 2s wall time -> 0
  assert.equal(playedBetween({ at: 1000, pos: 50 }, { at: 3000, pos: 350 }), 0);
  // Normal 5s playback -> ~5s
  assert.equal(playedBetween({ at: 1000, pos: 50 }, { at: 6000, pos: 55 }), 5);
  // Server-side cap
  assert.equal(allowedIncrement(100, null), MAX_BEAT_SEC);
  assert.equal(allowedIncrement(30, 10_000), 15);
});

test("R2 storage enables private range caching instead of no-store", () => {
  const storage = readSrc("src/lib/recorded-lectures/storage.ts");
  assert.equal(storage.includes('ResponseCacheControl: "private, max-age=0, no-store"'), false);
  assert.ok(storage.includes('ResponseCacheControl: "private, max-age=3600"'));
});

test("Unified player supports PiP, Close, Minimize, and removes excessive 24-tile watermark", () => {
  const player = readSrc("src/components/video-player/LectureVideoPlayer.tsx");
  const recorded = readSrc("src/components/recorded-lectures/RecordedLecturePlayer.tsx");
  const editor = readSrc("src/components/recorded-lectures/RecordedLectureEditor.tsx");

  assert.equal(player.includes("disablePictureInPicture"), false);
  assert.ok(player.includes("handleClose"));
  assert.ok(player.includes("handleMinimize"));
  assert.ok(player.includes("handleTogglePip"));
  assert.ok(player.includes("syncMediaSession"));

  assert.equal(recorded.includes("Array.from({ length: 24 }"), false);
  assert.ok(editor.includes("LectureVideoPlayer"));
});
