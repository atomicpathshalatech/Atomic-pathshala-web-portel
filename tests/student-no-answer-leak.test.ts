import { test } from "node:test";
import assert from "node:assert/strict";
import { pickStudentExamQuestion, STUDENT_QUESTION_FIELDS } from "@/lib/test-engine/student-question";

// Problem 5: the correct answer and solution must NOT reach the student's device
// before results are released. Both exam-room render paths project through
// pickStudentExamQuestion, which must drop correctOptionIds and solution.
test("student question projection never carries the answer or solution", () => {
  const full = {
    id: "q1",
    order: 1,
    subject: "Chemistry",
    body: "Zero order rate law?",
    type: "SINGLE_CORRECT",
    optionA: "K=[A]^{3/2}",
    optionB: "K=[A]^{0}",
    optionC: "K=[A]^{1/2}",
    optionD: "K=[A]^{2}",
    bodyHi: "शून्य कोटि?",
    optionAHi: "A",
    optionBHi: "B",
    optionCHi: "C",
    optionDHi: "D",
    imageUrl: null,
    camDrawData: null,
    mySelection: null,
    // The things that must NEVER be sent:
    correctOptionIds: ["C"],
    solution: "Total order = 0, so option C.",
    correctAnswer: ["C"],
    answerKey: "C",
  };

  const safe = pickStudentExamQuestion(full) as Record<string, unknown>;
  assert.equal("correctOptionIds" in safe, false);
  assert.equal("solution" in safe, false);
  assert.equal("correctAnswer" in safe, false);
  assert.equal("answerKey" in safe, false);
  // The student still gets everything they need to attempt the question.
  assert.equal(safe.body, "Zero order rate law?");
  assert.equal(safe.optionC, "K=[A]^{1/2}");
  assert.equal(safe.mySelection, null);
});

test("whitelist field set has no answer/solution field", () => {
  for (const f of ["correctOptionIds", "solution", "correctAnswer", "answerKey"]) {
    assert.equal((STUDENT_QUESTION_FIELDS as readonly string[]).includes(f), false, `${f} must not be student-facing`);
  }
});
