import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { usableKeys, markKeyDead, isKeyDead } from "@/lib/ai/gemini-models";
import { formatStructuredSolution } from "@/lib/ai-chat/quiz";

test("usableKeys does not hardcode-blacklist any key suffixes", () => {
  const sampleKeys = [
    "AIzaSyTestKey_av1XGw_00000001",
    "AIzaSyTestKey_pvxCYQ_00000002",
    "AIzaSyTestKey_9XCwuA_00000003",
  ];
  const result = usableKeys(sampleKeys);
  assert.equal(result.length, 3);
  assert.deepEqual(result, sampleKeys);
});

test("usableKeys skips only keys marked dead at runtime", () => {
  const dead = "AIzaSyDeadRuntimeKey_00000004";
  const alive = "AIzaSyAliveRuntimeKey_00000005";
  markKeyDead(dead, new Error("[403] permission_denied"));
  assert.equal(isKeyDead(dead), true);
  const result = usableKeys([dead, alive]);
  assert.deepEqual(result, [alive]);
});

test("formatStructuredSolution exposes a string .solution for DB persistence", () => {
  const s = formatStructuredSolution({
    id: "q1",
    subject: "Biology",
    text: "Which organelle is the powerhouse of the cell?",
    options: ["Mitochondria", "Ribosome", "Golgi", "Lysosome"],
    correctIndex: 0,
    explanation: "Mitochondria produce ATP.",
  });
  assert.equal(typeof s.solution, "string");
  assert.ok(s.solution.length > 0);
});

test("recordQuizAnswer passes a string (not object) to QuizAttemptAnswer.solution", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "src/lib/ai-chat/atomicGuruPipeline.ts"),
    "utf8"
  );
  assert.match(src, /structured\?\.solution/);
  assert.doesNotMatch(src, /const finalSolution = structured \|\|/);
});
