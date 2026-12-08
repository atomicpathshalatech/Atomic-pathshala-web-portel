import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFindingId,
  extractFindingsFromQuestionAudit,
  reconcileFindingLifecycle,
  type RawDetectedFinding,
} from "../src/lib/test-audit/finding-lifecycle";

test("Audit Findings Lifecycle: detect -> resolve -> retain history -> reopen -> no duplicates", () => {
  const q1 = "q_101";
  const findingMissingDiag: RawDetectedFinding = {
    questionId: q1,
    questionNumber: 1,
    code: "MISSING_DIAGRAM",
    severity: "CRITICAL",
    message: 'Question references a visual diagram ("given figure") but no image asset is attached.',
  };
  const findingMissingSol: RawDetectedFinding = {
    questionId: q1,
    questionNumber: 1,
    code: "MISSING_SOLUTION",
    severity: "MEDIUM",
    message: "Medium: Detailed step-by-step solution explanation is missing.",
  };

  // 1. Initial scan (v1): both findings detected -> ACTIVE
  const v1 = reconcileFindingLifecycle({
    previousLifecycle: null,
    currentFindings: [findingMissingDiag, findingMissingSol],
    reportVersion: 1,
    nowIso: "2026-12-08T00:00:00.000Z",
  });
  assert.equal(v1.active.length, 2);
  assert.equal(v1.historical.length, 0);
  assert.ok(v1.active.every((f) => f.status === "ACTIVE"));

  // 2. Repeated scan (v2) before fixing: same 2 findings remain ACTIVE, NO duplicates
  const v2 = reconcileFindingLifecycle({
    previousLifecycle: v1,
    currentFindings: [findingMissingDiag, findingMissingSol],
    reportVersion: 2,
    nowIso: "2026-12-08T00:01:00.000Z",
  });
  assert.equal(v2.active.length, 2);
  assert.equal(v2.historical.length, 0);
  assert.equal(v2.resolvedInThisScan.length, 0);

  // 3. Diagram is attached (issue fixed), solution still missing -> MISSING_DIAGRAM becomes RESOLVED
  const v3 = reconcileFindingLifecycle({
    previousLifecycle: v2,
    currentFindings: [findingMissingSol],
    reportVersion: 3,
    nowIso: "2026-12-08T00:02:00.000Z",
  });
  assert.equal(v3.active.length, 1);
  assert.equal(v3.active[0]!.code, "MISSING_SOLUTION");
  assert.equal(v3.resolvedInThisScan.length, 1);
  assert.equal(v3.resolvedInThisScan[0]!.id, buildFindingId(q1, "MISSING_DIAGRAM"));
  assert.equal(v3.resolvedInThisScan[0]!.status, "RESOLVED");
  assert.equal(v3.historical.length, 1);
  assert.equal(v3.historical[0]!.id, buildFindingId(q1, "MISSING_DIAGRAM"));

  // 4. Solution added too (all fixed) -> active is empty, both retained in historical (deduplicated)
  const v4 = reconcileFindingLifecycle({
    previousLifecycle: v3,
    currentFindings: [],
    reportVersion: 4,
    nowIso: "2026-12-08T00:03:00.000Z",
  });
  assert.equal(v4.active.length, 0);
  assert.equal(v4.resolvedInThisScan.length, 1);
  assert.equal(v4.historical.length, 2);

  // 5. Re-run clean scan (v5) -> still 0 active, historical remains 2 (no duplicate records)
  const v5 = reconcileFindingLifecycle({
    previousLifecycle: v4,
    currentFindings: [],
    reportVersion: 5,
    nowIso: "2026-12-08T00:04:00.000Z",
  });
  assert.equal(v5.active.length, 0);
  assert.equal(v5.resolvedInThisScan.length, 0);
  assert.equal(v5.historical.length, 2);

  // 6. Diagram is accidentally removed again -> MISSING_DIAGRAM REOPENS and leaves historical
  const v6 = reconcileFindingLifecycle({
    previousLifecycle: v5,
    currentFindings: [findingMissingDiag],
    reportVersion: 6,
    nowIso: "2026-12-08T00:05:00.000Z",
  });
  assert.equal(v6.active.length, 1);
  assert.equal(v6.active[0]!.id, buildFindingId(q1, "MISSING_DIAGRAM"));
  assert.equal(v6.active[0]!.status, "REOPENED");
  assert.equal(v6.active[0]!.reopenedCount, 1);
  assert.equal(v6.historical.length, 1);
  assert.equal(v6.historical[0]!.id, buildFindingId(q1, "MISSING_SOLUTION"));
});

test("Legacy TestQuestionAudit rows reconstruct stable finding IDs accurately", () => {
  const legacyQa = {
    questionId: "q_202",
    questionNumber: 5,
    severity: "CRITICAL",
    answerValid: false,
    answerNotes: "Key B contradicts solution C",
    diagramStatus: "MISSING",
    duplicateType: "NONE",
    similarityReason: null,
    issues: [
      'Question references a visual diagram ("adjacent figure") but no image asset is attached.',
      "Critical Contradiction: Solution explicitly concludes Option (C) is correct, but Answer Key is configured as Option (B).",
    ],
  };

  const extracted = extractFindingsFromQuestionAudit(legacyQa);
  assert.equal(extracted.length, 2);
  const codes = extracted.map((f) => f.code).sort();
  assert.deepEqual(codes, ["ANSWER_CONFLICT", "MISSING_DIAGRAM"]);
});
