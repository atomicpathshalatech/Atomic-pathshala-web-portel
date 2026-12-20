import test from "node:test";
import assert from "node:assert/strict";
import { computeRecalculatedAuditSummary } from "../src/lib/test-audit/recalculate-report";

test("F2: Minor Test 06 v5 scenario (2 CRITICAL + 3 HIGH VERIFIED, 11 LOW FLAGGED) -> score 100, PASSED", () => {
  const audits = [
    { questionId: "q172", severity: "CRITICAL", status: "VERIFIED", answerValid: true, diagramStatus: "OK", duplicateType: "EXACT_CONTENT", issues: [] },
    { questionId: "q179", severity: "CRITICAL", status: "VERIFIED", answerValid: true, diagramStatus: "OK", duplicateType: "EXACT_CONTENT", issues: [] },
    { questionId: "q106", severity: "HIGH", status: "VERIFIED", answerValid: true, diagramStatus: "OK", duplicateType: "NEAR_DUPLICATE", issues: [] },
    { questionId: "q128", severity: "HIGH", status: "VERIFIED", answerValid: true, diagramStatus: "OK", duplicateType: "NEAR_DUPLICATE", issues: [] },
    { questionId: "q180", severity: "HIGH", status: "VERIFIED", answerValid: true, diagramStatus: "OK", duplicateType: "NEAR_DUPLICATE", issues: [] },
    { questionId: "q53", severity: "LOW", status: "FLAGGED", answerValid: true, diagramStatus: "OK", duplicateType: "CONCEPTUAL", issues: [] },
  ];

  const res = computeRecalculatedAuditSummary({
    questionAudits: audits,
    existingMetrics: { criticalIssuesCount: 2 },
    existingSummary: {
      findingLifecycle: {
        reportVersion: 5,
        scanCompletedAt: "2026-12-20T06:42:48Z",
        active: [
          { id: "q172::DUPLICATE_EXACT_CONTENT", questionId: "q172", questionNumber: 172, code: "DUPLICATE_EXACT_CONTENT", severity: "CRITICAL", message: "dup", status: "ACTIVE", firstDetectedAt: "t0", lastDetectedAt: "t0", resolvedAt: null, reopenedCount: 0, reportVersion: 5 },
          { id: "q53::DUPLICATE_CONCEPTUAL", questionId: "q53", questionNumber: 53, code: "DUPLICATE_CONCEPTUAL", severity: "LOW", message: "concept", status: "ACTIVE", firstDetectedAt: "t0", lastDetectedAt: "t0", resolvedAt: null, reopenedCount: 0, reportVersion: 5 },
        ],
        resolvedInThisScan: [],
        historical: [],
      },
    },
    neetAlignment: "NEET_STANDARD",
    reportStatus: "COMPLETED",
    currentTestAuditStatus: "FLAGGED",
    nowIso: "2026-12-21T00:00:00Z",
  });

  assert.equal(res.overallScore, 100);
  assert.equal(res.metrics.criticalIssuesCount, 0);
  assert.equal(res.metrics.contentDuplicates, 0);
  assert.equal(res.metrics.nearDuplicates, 0);
  assert.equal(res.metrics.conceptRepetitions, 1);
  assert.equal(res.nextTestAuditStatus, "PASSED");

  const lc = res.summary.findingLifecycle as { active: any[]; historical: any[] };
  assert.equal(lc.active.length, 1);
  assert.equal(lc.active[0].questionId, "q53");
  assert.equal(lc.historical.length, 1);
  assert.equal(lc.historical[0].questionId, "q172");
  assert.equal(lc.historical[0].status, "RESOLVED");
});

test("F2: partial verification keeps FLAGGED until all CRITICALs are resolved, and serialized overrides never lose updates", () => {
  // Admin A verifies q1 while q2 is still FLAGGED
  const step1 = computeRecalculatedAuditSummary({
    questionAudits: [
      { questionId: "q1", severity: "CRITICAL", status: "VERIFIED", answerValid: true, diagramStatus: "OK", duplicateType: "EXACT_CONTENT", issues: [] },
      { questionId: "q2", severity: "CRITICAL", status: "FLAGGED", answerValid: false, diagramStatus: "OK", duplicateType: "NONE", issues: [] },
    ],
    existingMetrics: {},
    existingSummary: {},
    neetAlignment: "NEET_STANDARD",
    reportStatus: "COMPLETED",
    currentTestAuditStatus: "FLAGGED",
  });
  assert.equal(step1.metrics.criticalIssuesCount, 1);
  assert.equal(step1.overallScore, 85);
  assert.equal(step1.nextTestAuditStatus, "FLAGGED");

  // Admin B (serialized by advisory lock) ignores q2
  const step2 = computeRecalculatedAuditSummary({
    questionAudits: [
      { questionId: "q1", severity: "CRITICAL", status: "VERIFIED", answerValid: true, diagramStatus: "OK", duplicateType: "EXACT_CONTENT", issues: [] },
      { questionId: "q2", severity: "CRITICAL", status: "IGNORED", answerValid: false, diagramStatus: "OK", duplicateType: "NONE", issues: [] },
    ],
    existingMetrics: step1.metrics,
    existingSummary: step1.summary,
    neetAlignment: "NEET_STANDARD",
    reportStatus: "COMPLETED",
    currentTestAuditStatus: step1.nextTestAuditStatus,
  });
  assert.equal(step2.metrics.criticalIssuesCount, 0);
  assert.equal(step2.overallScore, 100);
  assert.equal(step2.nextTestAuditStatus, "PASSED");
});

test("F2: OUTDATED report and OVERRIDDEN_APPROVED test status are preserved", () => {
  const outdated = computeRecalculatedAuditSummary({
    questionAudits: [
      { questionId: "q1", severity: "CRITICAL", status: "VERIFIED", answerValid: true, diagramStatus: "OK", duplicateType: "NONE", issues: [] },
    ],
    existingMetrics: {},
    existingSummary: {},
    neetAlignment: "NEET_STANDARD",
    reportStatus: "OUTDATED",
    currentTestAuditStatus: "OUTDATED",
  });
  assert.equal(outdated.nextTestAuditStatus, "OUTDATED");

  const overridden = computeRecalculatedAuditSummary({
    questionAudits: [
      { questionId: "q1", severity: "CRITICAL", status: "FLAGGED", answerValid: false, diagramStatus: "OK", duplicateType: "NONE", issues: [] },
    ],
    existingMetrics: {},
    existingSummary: {},
    neetAlignment: "NEET_STANDARD",
    reportStatus: "COMPLETED",
    currentTestAuditStatus: "OVERRIDDEN_APPROVED",
  });
  assert.equal(overridden.nextTestAuditStatus, "OVERRIDDEN_APPROVED");
});
