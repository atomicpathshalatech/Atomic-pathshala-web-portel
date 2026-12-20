import type { FindingLifecycleSummary, TrackedAuditFinding } from "./finding-lifecycle";

export const RESOLVED_AUDIT_STATUSES = new Set(["VERIFIED", "IGNORED", "RESOLVED"]);

export interface QuestionAuditRowForRecalc {
  questionId: string;
  severity: string;
  status: string;
  answerValid: boolean;
  diagramStatus: string | null;
  duplicateType: string | null;
  issues: unknown;
}

export interface RecalculatedAuditResult {
  overallScore: number;
  scoreBreakdown: {
    baseScore: number;
    deductions: { reason: string; penalty: number }[];
    finalScore: number;
  };
  metrics: Record<string, unknown>;
  summary: Record<string, unknown>;
  nextTestAuditStatus: string | null;
}

/**
 * Pure recalculation of audit metrics, penalty score, finding lifecycle, and
 * Test.auditStatus after question-level VERIFIED / IGNORED overrides.
 */
export function computeRecalculatedAuditSummary(params: {
  questionAudits: QuestionAuditRowForRecalc[];
  existingMetrics: Record<string, unknown> | null | undefined;
  existingSummary: Record<string, unknown> | null | undefined;
  neetAlignment: string | null | undefined;
  reportStatus: string;
  currentTestAuditStatus: string | null | undefined;
  nowIso?: string;
}): RecalculatedAuditResult {
  const {
    questionAudits,
    existingMetrics,
    existingSummary,
    neetAlignment,
    reportStatus,
    currentTestAuditStatus,
  } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();

  const unresolved = questionAudits.filter((qa) => !RESOLVED_AUDIT_STATUSES.has(qa.status));
  const resolvedQuestionIds = new Set(
    questionAudits.filter((qa) => RESOLVED_AUDIT_STATUSES.has(qa.status)).map((qa) => qa.questionId)
  );

  const exactIdDuplicates = unresolved.filter((qa) => qa.duplicateType === "EXACT_ID").length;
  const contentDuplicates = unresolved.filter((qa) => qa.duplicateType === "EXACT_CONTENT").length;
  const nearDuplicates = unresolved.filter((qa) => qa.duplicateType === "NEAR_DUPLICATE").length;
  const conceptRepetitions = unresolved.filter((qa) => qa.duplicateType === "CONCEPTUAL").length;
  const answerKeyConflicts = unresolved.filter((qa) => !qa.answerValid).length;
  const missingDiagrams = unresolved.filter((qa) => qa.diagramStatus === "MISSING").length;
  const missingSolutions = unresolved.filter(
    (qa) =>
      Array.isArray(qa.issues) &&
      qa.issues.some((i) => /solution.*missing|missing.*solution/i.test(String(i)))
  ).length;
  const criticalIssuesCount = unresolved.filter((qa) => qa.severity === "CRITICAL").length;

  const deductions: { reason: string; penalty: number }[] = [];
  if (contentDuplicates > 0) {
    deductions.push({
      reason: `${contentDuplicates} Exact Content Duplicate Questions`,
      penalty: Math.min(30, contentDuplicates * 15),
    });
  }
  if (exactIdDuplicates > 0) {
    deductions.push({
      reason: `${exactIdDuplicates} Exact ID Duplicate Questions`,
      penalty: Math.min(30, exactIdDuplicates * 15),
    });
  }
  if (answerKeyConflicts > 0) {
    deductions.push({
      reason: `${answerKeyConflicts} Answer Key Conflicts / Ambiguities`,
      penalty: Math.min(30, answerKeyConflicts * 15),
    });
  }
  if (missingDiagrams > 0) {
    deductions.push({
      reason: `${missingDiagrams} Missing Diagrams in Visual Questions`,
      penalty: Math.min(25, missingDiagrams * 10),
    });
  }
  if (nearDuplicates > 0) {
    deductions.push({
      reason: `${nearDuplicates} Near-Duplicate Questions`,
      penalty: Math.min(15, nearDuplicates * 5),
    });
  }
  if (missingSolutions > 0) {
    deductions.push({
      reason: `${missingSolutions} Missing Step-by-Step Solutions`,
      penalty: Math.min(15, Math.ceil(missingSolutions * 1.5)),
    });
  }
  if (neetAlignment === "BELOW_NEET_LEVEL") {
    deductions.push({ reason: "Syllabus / Pattern Alignment Deviation", penalty: 5 });
  }

  const totalDeductions = deductions.reduce((acc, d) => acc + d.penalty, 0);
  const overallScore = Math.max(0, Math.min(100, 100 - totalDeductions));

  const metrics: Record<string, unknown> = {
    ...(existingMetrics ?? {}),
    totalQuestions: questionAudits.length,
    exactIdDuplicates,
    contentDuplicates,
    nearDuplicates,
    conceptRepetitions,
    answerKeyConflicts,
    missingDiagrams,
    missingSolutions,
    criticalIssuesCount,
  };

  const summaryCopy: Record<string, unknown> = { ...(existingSummary ?? {}) };
  const lifecycle = summaryCopy.findingLifecycle as FindingLifecycleSummary | undefined;
  if (lifecycle && Array.isArray(lifecycle.active)) {
    const stillActive: TrackedAuditFinding[] = [];
    const historicalById = new Map<string, TrackedAuditFinding>(
      (lifecycle.historical || []).map((h) => [h.id, h])
    );

    for (const f of lifecycle.active) {
      if (resolvedQuestionIds.has(f.questionId)) {
        historicalById.set(f.id, {
          ...f,
          status: "RESOLVED",
          resolvedAt: f.resolvedAt ?? nowIso,
        });
      } else {
        stillActive.push(f);
      }
    }

    summaryCopy.findingLifecycle = {
      ...lifecycle,
      active: stillActive,
      historical: Array.from(historicalById.values()),
    };
  }

  let nextTestAuditStatus: string | null = null;
  if (currentTestAuditStatus === "OVERRIDDEN_APPROVED") {
    nextTestAuditStatus = "OVERRIDDEN_APPROVED";
  } else if (reportStatus === "OUTDATED" || currentTestAuditStatus === "OUTDATED") {
    nextTestAuditStatus = "OUTDATED";
  } else if (reportStatus === "COMPLETED") {
    nextTestAuditStatus = criticalIssuesCount > 0 ? "FLAGGED" : "PASSED";
  }

  return {
    overallScore,
    scoreBreakdown: {
      baseScore: 100,
      deductions,
      finalScore: overallScore,
    },
    metrics,
    summary: summaryCopy,
    nextTestAuditStatus,
  };
}
