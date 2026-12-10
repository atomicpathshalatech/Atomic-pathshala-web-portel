import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  isAcceptedAudio,
  clampOffsetMs,
  resolveSolutionPlaybackMode,
  MAX_AUDIO_OFFSET_MS,
} from "../src/lib/solutions/solution-audio";

const ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// ── §6.3 playback resolution ─────────────────────────────────────────────────

test("§6.3 an uploaded voice-over is used; otherwise the narrator", () => {
  assert.equal(resolveSolutionPlaybackMode({ audioUrl: "https://cdn/x.mp3" }), "uploaded");
  assert.equal(resolveSolutionPlaybackMode({ audioUrl: "" }), "narrator");
  assert.equal(resolveSolutionPlaybackMode({ audioUrl: null }), "narrator");
  assert.equal(resolveSolutionPlaybackMode(null), "narrator");
  assert.equal(resolveSolutionPlaybackMode(undefined), "narrator");
});

// ── §6.2 accepted formats ────────────────────────────────────────────────────

test("§6.2 only .mp3/.wav/.flac are accepted (by extension or MIME)", () => {
  assert.equal(isAcceptedAudio("teacher.mp3"), true);
  assert.equal(isAcceptedAudio("teacher.WAV"), true);
  assert.equal(isAcceptedAudio("teacher.flac"), true);
  assert.equal(isAcceptedAudio("note.pdf"), false);
  assert.equal(isAcceptedAudio("clip", "audio/mpeg"), true, "MIME alone is enough");
  assert.equal(isAcceptedAudio("clip", "video/mp4"), false);
  assert.equal(isAcceptedAudio(null, null), false);
});

// ── §6.4 offset ──────────────────────────────────────────────────────────────

test("§6.4 the sync offset is clamped to a sane window and tolerates garbage", () => {
  assert.equal(clampOffsetMs(1500), 1500);
  assert.equal(clampOffsetMs(-250), -250);
  assert.equal(clampOffsetMs(NaN), 0);
  assert.equal(clampOffsetMs("abc"), 0);
  assert.equal(clampOffsetMs(MAX_AUDIO_OFFSET_MS + 99999), MAX_AUDIO_OFFSET_MS);
  assert.equal(clampOffsetMs(-MAX_AUDIO_OFFSET_MS - 1), -MAX_AUDIO_OFFSET_MS);
});

// ── §6.3 player wiring ───────────────────────────────────────────────────────

test("§6.3 the solution player plays teacher audio instead of the narrator", () => {
  const src = readSrc("src/components/solutions/SolutionSpeechPlayer.tsx");
  assert.ok(/resolveSolutionPlaybackMode/.test(src), "player uses the shared resolution rule");
  assert.ok(/TeacherVoicePlayer/.test(src) && /<audio/.test(src), "an HTML5 audio element plays the uploaded voice");
  assert.ok(/offsetMs \/ 1000/.test(src), "the sync offset is applied to the audio start position");
  // The narrator path still exists as the fallback.
  assert.ok(/speechSynthesis/.test(src), "the browser narrator remains the fallback");
});

test("§6 the review passes the live voice-over URL + offset to the player", () => {
  const section = readSrc("src/components/student/result/QuestionReviewSection.tsx");
  assert.ok(/audioUrl=\{q\.solutionAudioUrl\}/.test(section), "review forwards the audio URL");
  assert.ok(/audioOffsetMs=\{q\.solutionAudioOffsetMs\}/.test(section), "review forwards the offset");

  const engine = readSrc("src/lib/test-engine/analysis-engine.ts");
  assert.ok(/solutionAudioUrl:\s*true/.test(engine), "analysis reads the voice-over live for the review");
});

// ── §6.1/§6.2 endpoint + migration ───────────────────────────────────────────

test("§6 the endpoint sets, offsets and clears the voice-over, with validation + history", () => {
  const src = readSrc("src/app/api/team/questions/[id]/solution-audio/route.ts");
  assert.ok(/export async function PUT/.test(src), "PUT sets/replaces the voice-over");
  assert.ok(/export async function PATCH/.test(src), "PATCH nudges the offset");
  assert.ok(/export async function DELETE/.test(src), "DELETE clears it (fall back to narrator)");
  assert.ok(/isAcceptedAudio/.test(src), "rejects non-audio files");
  assert.ok(/audioUpload\.create/.test(src), "keeps an upload history row");
  assert.ok(/solutionAudioUrl:\s*input\.fileUrl/.test(src), "sets the question's active voice-over");
});

test("§6 an additive, idempotent migration adds the audio column + audio_uploads", () => {
  const sql = readSrc("prisma/migrations/20261211120000_solution_voice_over/migration.sql");
  assert.ok(/ADD COLUMN IF NOT EXISTS "solutionAudioUrl"/.test(sql));
  assert.ok(/ADD COLUMN IF NOT EXISTS "solutionAudioOffsetMs"/.test(sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS "audio_uploads"/.test(sql));
});
