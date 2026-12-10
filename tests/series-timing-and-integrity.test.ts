import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DwellTracker,
  clampDwellSec,
  totalDwellSec,
  MAX_QUESTION_DWELL_SEC,
} from "../src/lib/test-engine/dwell";

const ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// A controllable clock so dwell behaviour is deterministic.
function fakeClock(startMs = 0) {
  let t = startMs;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

// ── §3.3  Per-question and overall timing ───────────────────────────────────

test("§3.3 dwell accumulates real seconds per question across navigation", () => {
  const clk = fakeClock();
  const d = new DwellTracker(clk.now);

  d.enter("q1");
  clk.advance(10_000); // 10s on q1
  d.enter("q2");
  clk.advance(4_000); // 4s on q2
  d.enter("q1"); // back to q1
  clk.advance(5_000); // +5s on q1

  assert.equal(d.secondsFor("q1"), 15, "q1 gets 10s + 5s");
  assert.equal(d.secondsFor("q2"), 4, "q2 gets 4s");
  // Overall time is the SUM of per-question times, not a separate counter.
  assert.equal(totalDwellSec(d.snapshot()), 19);
});

test("§3.3 a backgrounded tab still counts — a single wall-clock delta is correct", () => {
  const clk = fakeClock();
  const d = new DwellTracker(clk.now);
  d.enter("q1");
  // Tab goes to the background for 30s; no timer ticks fire, but wall-clock moves.
  clk.advance(30_000);
  assert.equal(d.secondsFor("q1"), 30, "background time is counted, not lost");
});

test("§3.3 reporting is idempotent/absolute, never additive, and never the 1–2s bug", () => {
  const clk = fakeClock();
  const d = new DwellTracker(clk.now);
  d.enter("q1");
  clk.advance(12_000);
  // Reading the same question repeatedly (e.g. repeated answer saves) returns
  // the same growing absolute value, not a per-save increment.
  assert.equal(d.secondsFor("q1"), 12);
  assert.equal(d.secondsFor("q1"), 12);
  d.commit();
  assert.equal(d.secondsFor("q1"), 12, "commit does not inflate the total");
  // Re-entering the current question is a no-op (no reset, no double count).
  d.enter("q1");
  assert.equal(d.secondsFor("q1"), 12);
});

test("§3.3 clampDwellSec rejects garbage and caps absurd values", () => {
  assert.equal(clampDwellSec(undefined as unknown as number), 0);
  assert.equal(clampDwellSec(NaN), 0);
  assert.equal(clampDwellSec(-5), 0);
  assert.equal(clampDwellSec(3.4), 3);
  assert.equal(clampDwellSec(3.6), 4);
  assert.equal(clampDwellSec(MAX_QUESTION_DWELL_SEC + 10_000), MAX_QUESTION_DWELL_SEC);
});

test("§3.3 the answer save persists dwell to the existing column, grow-only", () => {
  const route = readSrc("src/app/api/tests/[id]/attempts/my/answers/route.ts");
  assert.ok(route.includes("clampDwellSec"), "answers route must clamp the dwell");
  assert.ok(route.includes("timeTakenSec"), "answers route must write timeTakenSec");
  // Grow-only: a smaller/late value must not shrink a recorded time.
  assert.ok(
    /updateMany\([\s\S]*timeTakenSec:\s*\{\s*lt:\s*time\s*\}/.test(route),
    "answers route must only raise timeTakenSec (updateMany where timeTakenSec < new)"
  );
});

test("§3.3 submit records final per-question timings so the last question counts", () => {
  const submit = readSrc("src/app/api/tests/[id]/attempts/my/submit/route.ts");
  assert.ok(submit.includes("timings"), "submit must accept a timings map");
  assert.ok(submit.includes("clampDwellSec"), "submit must clamp timings");
  assert.ok(/timeTakenSec/.test(submit), "submit must persist timeTakenSec");
});

test("§3.3 ExamRunner measures dwell and sends it on save and submit", () => {
  const runner = readSrc("src/components/student/ExamRunner.tsx");
  assert.ok(runner.includes("DwellTracker"), "runner must use the DwellTracker");
  assert.ok(runner.includes(".enter("), "runner must start the clock per question");
  assert.ok(/secondsFor\(questionId\)/.test(runner), "save must carry the question's dwell");
  assert.ok(/timings/.test(runner) && /snapshot\(\)/.test(runner), "submit must carry the final timings snapshot");
  // The timer must not be a re-introduced ticking counter for per-question time.
  assert.ok(!/setInterval\([^)]*timeTakenSec/.test(runner), "per-question time must not come from setInterval");
});

test("§3.3 the answer validation schema accepts an optional timeTakenSec", () => {
  const schema = readSrc("src/lib/validation/test.ts");
  assert.ok(/timeTakenSec:\s*z\.number\(\)/.test(schema), "testAnswerUpsertSchema must accept timeTakenSec");
  assert.ok(/timeTakenSec[\s\S]*optional\(\)/.test(schema), "timeTakenSec must stay optional for old clients");
});

// ── §3.1  Submitted tests must always be visible ─────────────────────────────

test("§3.1 submit returns a stable attempt and is idempotent once finalized", () => {
  const submit = readSrc("src/app/api/tests/[id]/attempts/my/submit/route.ts");
  // A finalized attempt re-submitting returns the attempt rather than erroring —
  // so a double-submit / retry never strands the student without a result.
  assert.ok(/already finalized — idempotent/.test(submit), "re-submit must be idempotent");
  assert.ok(/apiSuccess\(\{\s*attempt/.test(submit), "submit returns the attempt (stable id to navigate to the result)");
});

test("§3.1 the result page self-heals when analysis was never stored", () => {
  // If finalize's analysis step failed (it is wrapped in a log-only try/catch),
  // the read path must recompute rather than leave the result blank forever.
  const engine = readSrc("src/lib/test-engine/analysis-engine.ts");
  assert.ok(
    /if\s*\(!analysis\)[\s\S]*calculateAndStoreTestAnalysis\(attemptId\)/.test(engine),
    "getStoredTestAnalysis must recompute when no analysis row exists"
  );
  // The result page renders every linked test type, not only batch-scheduled ones.
  const page = readSrc("src/app/(student)/tests/[id]/result/page.tsx");
  assert.ok(
    /testSeriesId[\s\S]*chapterId[\s\S]*testType/.test(page),
    "result page must accept series / chapter / DPP tests, not just batchSchedule"
  );
});

// ── §3.2  Question statements must never disappear ───────────────────────────

test("§3.2 AI verification only flips audit flags — it never rewrites the statement", () => {
  const svc = readSrc("src/lib/questions/verification-service.ts");
  // The final question.update in the verification flow writes only audit flags.
  const m = svc.match(/prisma\.question\.update\(\{[\s\S]*?\}\);/g) || [];
  const flagsUpdate = m.find((blk) => blk.includes("aiAuditStatus"));
  assert.ok(flagsUpdate, "verification must update the audit flags");
  assert.ok(
    flagsUpdate && !/\bstatement\b/.test(flagsUpdate) && !/translations/.test(flagsUpdate),
    "verification's question.update must not touch statement/translations"
  );
});

test("§3.2 a non-empty-statement guard exists and is used at the integrity layer", () => {
  const integrity = readSrc("src/lib/questions/question-integrity.ts");
  assert.ok(/export function hasNonEmptyStatement/.test(integrity), "integrity layer must expose a statement guard");
  assert.ok(/sanitizeTranslationsForCreate/.test(integrity), "integrity layer must sanitize copied translations");
});
