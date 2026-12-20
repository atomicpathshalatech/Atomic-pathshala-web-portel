export interface ActiveAuditReportForGate {
  id: string;
  testId: string;
  status: string;
  unresolvedCriticalCount: number;
}

export type AuditPublishGateResult =
  | { allowed: true }
  | { allowed: false; status: 422; error: string; criticalIssuesCount?: number };

/**
 * Pure Quality Audit Publish Gate (F1).
 *
 * Rules:
 * - NOT_AUDITED, PASSED, OVERRIDDEN_APPROVED -> allowed.
 * - OUTDATED -> blocked (422): stale audit results cannot approve publication;
 *   a fresh COMPLETED audit or administrative override is required.
 * - FLAGGED -> requires a valid COMPLETED active report belonging to the same
 *   testId with 0 unresolved CRITICAL findings. Missing/mismatched/non-COMPLETED
 *   reports fail safe (422).
 */
export function evaluateAuditPublishGate(params: {
  testId: string;
  auditStatus: string | null | undefined;
  lastAuditReportId: string | null | undefined;
  activeReport: ActiveAuditReportForGate | null | undefined;
}): AuditPublishGateResult {
  const { testId, auditStatus, lastAuditReportId, activeReport } = params;

  if (!auditStatus || auditStatus === "NOT_AUDITED" || auditStatus === "PASSED" || auditStatus === "OVERRIDDEN_APPROVED") {
    return { allowed: true };
  }

  if (auditStatus === "OUTDATED") {
    return {
      allowed: false,
      status: 422,
      error: "Test publication blocked: Quality Audit Report is OUTDATED because questions were modified. Re-run Quality Audit or apply an administrative override before publishing.",
    };
  }

  if (auditStatus === "FLAGGED") {
    if (
      !lastAuditReportId ||
      !activeReport ||
      activeReport.id !== lastAuditReportId ||
      activeReport.testId !== testId ||
      activeReport.status !== "COMPLETED"
    ) {
      return {
        allowed: false,
        status: 422,
        error: "Test publication blocked: Active completed Quality Audit Report is missing or invalid. Re-run Quality Audit or apply an administrative override.",
      };
    }

    if (activeReport.unresolvedCriticalCount > 0) {
      return {
        allowed: false,
        status: 422,
        error: `Test publication blocked: ${activeReport.unresolvedCriticalCount} unresolved critical quality issues exist. View Quality Audit Report to review or apply an administrative override.`,
        criticalIssuesCount: activeReport.unresolvedCriticalCount,
      };
    }

    return { allowed: true };
  }

  // Fail-safe for any unknown auditStatus
  return {
    allowed: false,
    status: 422,
    error: `Test publication blocked: Unrecognized audit status "${auditStatus}". Re-run Quality Audit or apply an administrative override.`,
  };
}
