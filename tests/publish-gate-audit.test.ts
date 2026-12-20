import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAuditPublishGate } from "../src/lib/tests/publish-gate";

test("F1 matrix: NOT_AUDITED, PASSED, OVERRIDDEN_APPROVED, and null allow publication", () => {
  for (const auditStatus of [null, undefined, "NOT_AUDITED", "PASSED", "OVERRIDDEN_APPROVED"]) {
    const res = evaluateAuditPublishGate({
      testId: "t1",
      auditStatus,
      lastAuditReportId: null,
      activeReport: null,
    });
    assert.equal(res.allowed, true, `Expected ${String(auditStatus)} to allow publish`);
  }
});

test("F1 matrix: OUTDATED auditStatus MUST block publication (stale audit rejected)", () => {
  const res = evaluateAuditPublishGate({
    testId: "t1",
    auditStatus: "OUTDATED",
    lastAuditReportId: "r1",
    activeReport: { id: "r1", testId: "t1", status: "OUTDATED", unresolvedCriticalCount: 0 },
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.status, 422);
    assert.match(res.error, /OUTDATED/i);
  }
});

test("F1 matrix: FLAGGED with valid COMPLETED active report for same testId and 0 criticals allows publish", () => {
  const res = evaluateAuditPublishGate({
    testId: "t1",
    auditStatus: "FLAGGED",
    lastAuditReportId: "r5",
    activeReport: { id: "r5", testId: "t1", status: "COMPLETED", unresolvedCriticalCount: 0 },
  });
  assert.equal(res.allowed, true);
});

test("F1 matrix: FLAGGED with unresolved criticals in active report blocks publish (422)", () => {
  const res = evaluateAuditPublishGate({
    testId: "t1",
    auditStatus: "FLAGGED",
    lastAuditReportId: "r5",
    activeReport: { id: "r5", testId: "t1", status: "COMPLETED", unresolvedCriticalCount: 2 },
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) {
    assert.equal(res.status, 422);
    assert.equal(res.criticalIssuesCount, 2);
  }
});

test("F1 matrix: FLAGGED with missing, mismatched testId, or non-COMPLETED active report fails safe (422)", () => {
  const cases = [
    { lastAuditReportId: null, activeReport: null },
    { lastAuditReportId: "r5", activeReport: null },
    { lastAuditReportId: "r5", activeReport: { id: "r4", testId: "t1", status: "COMPLETED", unresolvedCriticalCount: 0 } },
    { lastAuditReportId: "r5", activeReport: { id: "r5", testId: "other-test", status: "COMPLETED", unresolvedCriticalCount: 0 } },
    { lastAuditReportId: "r5", activeReport: { id: "r5", testId: "t1", status: "SUPERSEDED", unresolvedCriticalCount: 0 } },
    { lastAuditReportId: "r5", activeReport: { id: "r5", testId: "t1", status: "OUTDATED", unresolvedCriticalCount: 0 } },
    { lastAuditReportId: "r5", activeReport: { id: "r5", testId: "t1", status: "FAILED", unresolvedCriticalCount: 0 } },
    { lastAuditReportId: "r5", activeReport: { id: "r5", testId: "t1", status: "IN_PROGRESS", unresolvedCriticalCount: 0 } },
  ];
  for (const c of cases) {
    const res = evaluateAuditPublishGate({
      testId: "t1",
      auditStatus: "FLAGGED",
      lastAuditReportId: c.lastAuditReportId,
      activeReport: c.activeReport,
    });
    assert.equal(res.allowed, false);
    if (!res.allowed) assert.equal(res.status, 422);
  }
});

test("F1 matrix: unrecognized auditStatus fails safe (422)", () => {
  const res = evaluateAuditPublishGate({
    testId: "t1",
    auditStatus: "CORRUPTED_STATE",
    lastAuditReportId: null,
    activeReport: null,
  });
  assert.equal(res.allowed, false);
  if (!res.allowed) assert.equal(res.status, 422);
});
