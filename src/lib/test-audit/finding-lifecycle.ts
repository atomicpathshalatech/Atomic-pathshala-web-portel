/**
 * Audit Findings Lifecycle & Synchronization Helper
 *
 * Tracks each finding with a deterministic, stable identity across audit runs:
 *   `${questionId}::${code}`
 *
 * Lifecycle states:
 *   - ACTIVE: Detected in the current scan (was not previously resolved).
 *   - REOPENED: Detected in the current scan after having been RESOLVED in an earlier scan.
 *   - RESOLVED: Was ACTIVE or REOPENED in the previous scan, and is no longer present in the
 *     current completed scan.
 *
 * Historical findings are kept separate from active findings, deduplicated by stable ID
 * across repeated scans, and only updated on a completed revalidation scan.
 */

export type FindingLifecycleStatus = "ACTIVE" | "REOPENED" | "RESOLVED";

export type AuditFindingCode =
  | "DUPLICATE_EXACT_ID"
  | "DUPLICATE_EXACT_CONTENT"
  | "DUPLICATE_NEAR"
  | "DUPLICATE_CONCEPTUAL"
  | "MISSING_DIAGRAM"
  | "BROKEN_DIAGRAM"
  | "ANSWER_CONFLICT"
  | "MISSING_SOLUTION";

export interface TrackedAuditFinding {
  /** Stable deterministic identifier: `${questionId}::${code}` */
  id: string;
  questionId: string;
  questionNumber: number;
  code: AuditFindingCode;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  message: string;
  status: FindingLifecycleStatus;
  firstDetectedAt: string;
  lastDetectedAt: string;
  resolvedAt?: string | null;
  reopenedCount: number;
  reportVersion: number;
}

export interface FindingLifecycleSummary {
  reportVersion: number;
  scanCompletedAt: string;
  active: TrackedAuditFinding[];
  resolvedInThisScan: TrackedAuditFinding[];
  historical: TrackedAuditFinding[];
}

export interface RawDetectedFinding {
  questionId: string;
  questionNumber: number;
  code: AuditFindingCode;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  message: string;
}

export function buildFindingId(questionId: string, code: AuditFindingCode): string {
  return `${questionId}::${code}`;
}

/**
 * Reconstructs raw findings from a legacy TestQuestionAudit row when an older
 * report predates `summary.findingLifecycle`.
 */
export function extractFindingsFromQuestionAudit(qa: {
  questionId: string;
  questionNumber: number;
  severity: string;
  answerValid: boolean;
  answerNotes?: string | null;
  diagramStatus?: string | null;
  duplicateType?: string | null;
  similarityReason?: string | null;
  issues?: unknown;
}): RawDetectedFinding[] {
  const out: RawDetectedFinding[] = [];
  const issuesList = Array.isArray(qa.issues) ? qa.issues.map(String) : [];

  if (qa.duplicateType === "EXACT_ID") {
    out.push({
      questionId: qa.questionId,
      questionNumber: qa.questionNumber,
      code: "DUPLICATE_EXACT_ID",
      severity: "CRITICAL",
      message: qa.similarityReason || "Exact ID duplicate detected.",
    });
  } else if (qa.duplicateType === "EXACT_CONTENT") {
    out.push({
      questionId: qa.questionId,
      questionNumber: qa.questionNumber,
      code: "DUPLICATE_EXACT_CONTENT",
      severity: "CRITICAL",
      message: qa.similarityReason || "Exact content duplicate detected.",
    });
  } else if (qa.duplicateType === "NEAR_DUPLICATE") {
    out.push({
      questionId: qa.questionId,
      questionNumber: qa.questionNumber,
      code: "DUPLICATE_NEAR",
      severity: "MEDIUM",
      message: qa.similarityReason || "Near-duplicate question detected.",
    });
  } else if (qa.duplicateType === "CONCEPTUAL") {
    out.push({
      questionId: qa.questionId,
      questionNumber: qa.questionNumber,
      code: "DUPLICATE_CONCEPTUAL",
      severity: "LOW",
      message: qa.similarityReason || "Conceptual repetition detected.",
    });
  }

  if (qa.diagramStatus === "MISSING") {
    out.push({
      questionId: qa.questionId,
      questionNumber: qa.questionNumber,
      code: "MISSING_DIAGRAM",
      severity: "CRITICAL",
      message: issuesList.find((i) => /diagram|figure|visual/i.test(i)) || "Required diagram is missing.",
    });
  } else if (qa.diagramStatus === "BROKEN_LINK") {
    out.push({
      questionId: qa.questionId,
      questionNumber: qa.questionNumber,
      code: "BROKEN_DIAGRAM",
      severity: "HIGH",
      message: issuesList.find((i) => /url|broken|diagram/i.test(i)) || "Diagram URL is invalid or broken.",
    });
  }

  if (!qa.answerValid) {
    out.push({
      questionId: qa.questionId,
      questionNumber: qa.questionNumber,
      code: "ANSWER_CONFLICT",
      severity: "CRITICAL",
      message:
        issuesList.find((i) => /answer|contradiction|key/i.test(i)) ||
        qa.answerNotes ||
        "Answer key conflict or missing answer.",
    });
  }

  const missingSolMsg = issuesList.find((i) => /solution.*missing|missing.*solution/i.test(i));
  if (missingSolMsg) {
    out.push({
      questionId: qa.questionId,
      questionNumber: qa.questionNumber,
      code: "MISSING_SOLUTION",
      severity: "MEDIUM",
      message: missingSolMsg,
    });
  }

  return out;
}

/**
 * Reconciles current scan findings against the previous completed report's lifecycle
 * so resolved issues leave `active`, move to `historical`, and reopen cleanly if
 * the same defect reappears — without duplicating records across repeated scans.
 */
export function reconcileFindingLifecycle(params: {
  previousLifecycle?: FindingLifecycleSummary | null;
  previousQuestionAudits?: Array<Parameters<typeof extractFindingsFromQuestionAudit>[0]>;
  currentFindings: RawDetectedFinding[];
  reportVersion: number;
  nowIso?: string;
}): FindingLifecycleSummary {
  const now = params.nowIso ?? new Date().toISOString();

  // Deduplicate current findings by stable id (in case a question somehow produced two identical codes)
  const currentById = new Map<string, RawDetectedFinding>();
  for (const f of params.currentFindings) {
    const id = buildFindingId(f.questionId, f.code);
    if (!currentById.has(id)) {
      currentById.set(id, f);
    }
  }

  // Build map of previous active + historical findings
  const prevActiveById = new Map<string, TrackedAuditFinding>();
  const prevHistoricalById = new Map<string, TrackedAuditFinding>();

  if (params.previousLifecycle) {
    for (const f of params.previousLifecycle.active || []) {
      prevActiveById.set(f.id, f);
    }
    for (const f of params.previousLifecycle.historical || []) {
      prevHistoricalById.set(f.id, f);
    }
  } else if (Array.isArray(params.previousQuestionAudits)) {
    for (const qa of params.previousQuestionAudits) {
      for (const raw of extractFindingsFromQuestionAudit(qa)) {
        const id = buildFindingId(raw.questionId, raw.code);
        prevActiveById.set(id, {
          id,
          questionId: raw.questionId,
          questionNumber: raw.questionNumber,
          code: raw.code,
          severity: raw.severity,
          message: raw.message,
          status: "ACTIVE",
          firstDetectedAt: now,
          lastDetectedAt: now,
          resolvedAt: null,
          reopenedCount: 0,
          reportVersion: Math.max(1, params.reportVersion - 1),
        });
      }
    }
  }

  const active: TrackedAuditFinding[] = [];
  const resolvedInThisScan: TrackedAuditFinding[] = [];
  const historicalById = new Map<string, TrackedAuditFinding>(prevHistoricalById);

  // 1. Process currently detected findings
  for (const [id, curr] of currentById.entries()) {
    const prevActive = prevActiveById.get(id);
    const prevHist = historicalById.get(id);

    if (prevActive) {
      // Still active across scans (not duplicated)
      active.push({
        ...prevActive,
        questionNumber: curr.questionNumber,
        severity: curr.severity,
        message: curr.message,
        lastDetectedAt: now,
        resolvedAt: null,
        reportVersion: params.reportVersion,
      });
    } else if (prevHist) {
      // Previously resolved, now genuinely detected again -> REOPENED
      historicalById.delete(id);
      active.push({
        ...prevHist,
        questionNumber: curr.questionNumber,
        severity: curr.severity,
        message: curr.message,
        status: "REOPENED",
        lastDetectedAt: now,
        resolvedAt: null,
        reopenedCount: (prevHist.reopenedCount || 0) + 1,
        reportVersion: params.reportVersion,
      });
    } else {
      // Brand new finding
      active.push({
        id,
        questionId: curr.questionId,
        questionNumber: curr.questionNumber,
        code: curr.code,
        severity: curr.severity,
        message: curr.message,
        status: "ACTIVE",
        firstDetectedAt: now,
        lastDetectedAt: now,
        resolvedAt: null,
        reopenedCount: 0,
        reportVersion: params.reportVersion,
      });
    }
  }

  // 2. Any previously active/reopened finding NOT in current scan is now RESOLVED
  for (const [id, prev] of prevActiveById.entries()) {
    if (!currentById.has(id)) {
      const resolvedItem: TrackedAuditFinding = {
        ...prev,
        status: "RESOLVED",
        resolvedAt: now,
        reportVersion: params.reportVersion,
      };
      resolvedInThisScan.push(resolvedItem);
      historicalById.set(id, resolvedItem);
    }
  }

  return {
    reportVersion: params.reportVersion,
    scanCompletedAt: now,
    active,
    resolvedInThisScan,
    historical: Array.from(historicalById.values()),
  };
}
