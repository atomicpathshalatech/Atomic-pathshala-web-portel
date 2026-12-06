import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("LectureVideoPlayer renders compliant Atomic UI around YouTube iframe without hiding YouTube branding", () => {
  const player = readSrc("src/components/video-player/LectureVideoPlayer.tsx");

  // Top Back/Close controls outside iframe
  assert.ok(player.includes('aria-label="Back"'));
  assert.ok(player.includes('aria-label="Close player"'));
  // Seekable timeline + 10s skip controls outside iframe
  assert.ok(player.includes('aria-label="Seek timeline"'));
  assert.ok(player.includes('aria-label="Rewind 10 seconds"'));
  assert.ok(player.includes('aria-label="Forward 10 seconds"'));
  // Speed & quality gated on YouTube API availability
  assert.ok(player.includes("ytAvailableSpeeds.length > 1"));
  assert.ok(player.includes("ytAvailableQualities.length > 1"));
  // Never opens youtube.com/watch externally
  assert.equal(player.includes("https://www.youtube.com/watch?v="), false);
});

test("LecturePlayer integrates lower collapsible Class PDF panel without opening a new tab", () => {
  const lecturePlayer = readSrc("src/components/student/LecturePlayer.tsx");

  assert.ok(lecturePlayer.includes("ClassNotesPanel"));
  assert.ok(lecturePlayer.includes("pdfPanelOpen"));
  assert.ok(lecturePlayer.includes("useState(false)"), "PDF panel must be collapsed by default");
  assert.ok(lecturePlayer.includes("pdfPanelOpen && ("), "PDF must lazy-load only when panel is opened");
  assert.equal(
    lecturePlayer.includes('href={slidesUrl}'),
    false,
    "Class Slides button must open in the lower panel, not in a new tab"
  );
});
