/**
 * ATOMIC PATHSHALA — DETERMINISTIC FINAL QUALITY DECISION ENGINE
 *
 * Implements strict, auditable consensus rules across Gemini L1, OpenAI L2, Claude L3,
 * mathematical evaluation, chemical validation, and NCERT evidence grounding.
 *
 * Disagreements are NEVER hidden or resolved by simplistic majority voting.
 */

import {
  ChemicalValidationResult,
  FinalQualityDecision,
  MathematicalValidationResult,
  QualityStatus,
  QuestionSnapshot,
  ReviewQuorum,
  SingleModelReview,
} from "../ai-provider/types";

/** Minimum genuine (non-failed, non-abstaining) approvals required to auto-approve (F-09). */
export const QUORUM_MIN_APPROVALS = 2;

export function evaluateFinalQualityDecision(
  snapshot: QuestionSnapshot,
  geminiReview: SingleModelReview,
  openaiReview: SingleModelReview,
  claudeReview: SingleModelReview,
  mathValidation: MathematicalValidationResult,
  chemValidation: ChemicalValidationResult
): FinalQualityDecision {
  const disagreements: string[] = [];
  const reasons: string[] = [];
  let eligibleForApproval = false;
  let finalStatus: QualityStatus = "MANUAL_REVIEW_REQUIRED";

  // Check for API Failures first
  const isGeminiFailed = geminiReview.confidenceScore === 0 && (geminiReview.rawOutput?.includes("API_ERROR") || Boolean(geminiReview.apiError?.isApiError) || geminiReview.rejectionReasons?.some(r => r.includes("API_FAILURE") || r.includes("API_ERROR")));
  const isOpenAiFailed = openaiReview.confidenceScore === 0 && (openaiReview.rawOutput?.includes("API_ERROR") || Boolean(openaiReview.apiError?.isApiError) || openaiReview.rejectionReasons?.some(r => r.includes("API_FAILURE") || r.includes("API_ERROR")));
  const isClaudeFailed = claudeReview.confidenceScore === 0 && (claudeReview.rawOutput?.includes("API_ERROR") || Boolean(claudeReview.apiError?.isApiError) || claudeReview.rejectionReasons?.some(r => r.includes("API_FAILURE") || r.includes("API_ERROR")));

  // One reviewer down (most often Gemini: "503 high demand" / per-minute
  // quota on the free keys) while the other two answered: it abstains and the
  // question is judged by those two — every check below still applies to them.
  // Before, one unavailable service sent every question to "API failure" and
  // none reached the Question Bank.
  const failedCount = [isGeminiFailed, isOpenAiFailed, isClaudeFailed].filter(Boolean).length;
  let abstained: string | null = null;
  if (failedCount === 1) {
    const live = [geminiReview, openaiReview, claudeReview].filter((_, i) => ![isGeminiFailed, isOpenAiFailed, isClaudeFailed][i]);
    const abstain = (r: SingleModelReview): SingleModelReview => ({
      ...r,
      solvedAnswer: "",
      scientificErrors: [],
      mathematicalErrors: [],
      solutionCorrections: null,
      suggestedQuestion: null,
      suggestedOptions: null,
      suggestedAnswer: null,
      topicCorrections: null,
      ncertAlignment: live[0]!.ncertAlignment,
      ambiguityDetected: false,
      multipleCorrectOptionsDetected: false,
      // F-09: an unavailable provider ABSTAINS. It is never silently converted
      // into an APPROVE vote; approval must come from the reviewers that ran.
      decision: "ABSTAIN",
      rejectionReasons: [],
    });
    if (isGeminiFailed) {
      abstained = geminiReview.apiError?.message || "Gemini";
      geminiReview = abstain(geminiReview);
    } else if (isOpenAiFailed) {
      abstained = openaiReview.apiError?.message || "OpenAI";
      openaiReview = abstain(openaiReview);
    } else {
      abstained = claudeReview.provider === "groq" ? "Groq" : "Claude";
      claudeReview = abstain(claudeReview);
    }
    reasons.push(`${abstained} was unavailable — checked by the other two AI reviewers.`);
  } else if (failedCount > 1) {
    const failedProviders = [
      isGeminiFailed ? (geminiReview.apiError?.message || "Gemini API unavailable") : null,
      isOpenAiFailed ? (openaiReview.apiError?.message || "OpenAI API unavailable") : null,
      isClaudeFailed ? (claudeReview.apiError?.message || `${claudeReview.provider === "groq" ? "Groq" : "Claude"} API unavailable`) : null,
    ].filter(Boolean);
    finalStatus = "API_FAILURE";
    reasons.push(...failedProviders.map(p => `AI Provider Service Notice: ${p}`));
    disagreements.push(...failedProviders.map(p => `Provider unavailable: ${p}`));
  }

  // F-09: honest quorum accounting. Failed providers are tracked separately
  // from genuine reviewers and never counted as approvals.
  const failedProvidersAll = [
    isGeminiFailed ? "Gemini" : null,
    isOpenAiFailed ? "OpenAI" : null,
    isClaudeFailed ? (claudeReview.provider === "groq" ? "Groq" : "Claude") : null,
  ].filter(Boolean) as string[];
  const reviewTriple = [geminiReview, openaiReview, claudeReview];
  const failedFlags = [isGeminiFailed, isOpenAiFailed, isClaudeFailed];
  // Approvals are counted ONLY among reviewers that genuinely ran — a failed
  // provider's leftover vote is never counted (F-09).
  const genuineApprovals = reviewTriple.filter((r, i) => r.decision === "APPROVE" && !failedFlags[i]).length;
  const abstainCount = reviewTriple.filter((r) => r.decision === "ABSTAIN").length;
  const reviewQuorum: ReviewQuorum = {
    completed: Math.max(0, reviewTriple.length - failedCount),
    approved: genuineApprovals,
    abstained: failedCount === 1 ? 1 : 0,
    failed: failedCount > 1 ? failedCount : 0,
    required: QUORUM_MIN_APPROVALS,
    met: genuineApprovals >= QUORUM_MIN_APPROVALS,
    abstainedProviders: failedCount === 1 ? failedProvidersAll : [],
    failedProviders: failedCount > 1 ? failedProvidersAll : [],
  };

  // 1. Cross-model answer key consistency comparison
  const storedKey = (snapshot.storedAnswer || []).map((k) => k.trim().toUpperCase()).sort().join(",");
  const geminiAns = (geminiReview.solvedAnswer || "").trim().toUpperCase();
  const openaiAns = (openaiReview.solvedAnswer || "").trim().toUpperCase();
  const claudeAns = (claudeReview.solvedAnswer || "").trim().toUpperCase();
  const l3Provider = claudeReview.provider === "groq" ? "Groq" : "Claude";

  // Answer matching checks
  if (geminiAns && openaiAns && geminiAns !== openaiAns) {
    disagreements.push(`Answer Key Disagreement: Gemini solved [${geminiAns}] vs OpenAI solved [${openaiAns}]`);
  }
  if (geminiAns && claudeAns && geminiAns !== claudeAns) {
    disagreements.push(`Answer Key Disagreement: Gemini solved [${geminiAns}] vs ${l3Provider} solved [${claudeAns}]`);
  }
  if (openaiAns && claudeAns && openaiAns !== claudeAns) {
    disagreements.push(`Answer Key Disagreement: OpenAI solved [${openaiAns}] vs ${l3Provider} solved [${claudeAns}]`);
  }

  // Stored answer vs independent solves
  const anyMismatchWithStored =
    (geminiAns && geminiAns !== storedKey) ||
    (openaiAns && openaiAns !== storedKey) ||
    (claudeAns && claudeAns !== storedKey);

  if (anyMismatchWithStored) {
    reasons.push(
      `Stored answer [${storedKey}] disagrees with independent models: Gemini [${geminiAns || "N/A"}], OpenAI [${openaiAns || "N/A"}], Claude [${claudeAns || "N/A"}]`
    );
  }

  // 2. Scientific & Mathematical Error Checks across models
  const allScientificErrors = [
    ...geminiReview.scientificErrors,
    ...openaiReview.scientificErrors,
    ...claudeReview.scientificErrors,
  ];

  const allMathErrors = [
    ...geminiReview.mathematicalErrors,
    ...openaiReview.mathematicalErrors,
    ...claudeReview.mathematicalErrors,
    ...mathValidation.arithmeticErrors,
    ...mathValidation.syntaxErrors,
  ];

  const allChemErrors = [
    ...chemValidation.errors,
    ...chemValidation.ionDiscrepancies,
  ];

  if (allScientificErrors.length > 0) {
    reasons.push(...allScientificErrors);
  }
  if (allMathErrors.length > 0) {
    reasons.push(...allMathErrors);
  }
  if (allChemErrors.length > 0) {
    reasons.push(...allChemErrors);
  }

  // 3. Ambiguity & Multiple correct options check
  if (geminiReview.ambiguityDetected || openaiReview.ambiguityDetected || claudeReview.ambiguityDetected) {
    reasons.push("Ambiguous wording or multiple plausible interpretations detected by one or more models");
  }
  if (geminiReview.multipleCorrectOptionsDetected || openaiReview.multipleCorrectOptionsDetected || claudeReview.multipleCorrectOptionsDetected) {
    reasons.push("Multiple options are mathematically or scientifically correct in a single-correct MCQ");
  }

  // 4. NCERT Alignment Checks
  const ncertContradicted =
    geminiReview.ncertAlignment?.status === "CONTRADICTED" ||
    openaiReview.ncertAlignment?.status === "CONTRADICTED" ||
    claudeReview.ncertAlignment?.status === "CONTRADICTED";

  const ncertUnverified =
    geminiReview.ncertAlignment?.status === "UNVERIFIED" &&
    openaiReview.ncertAlignment?.status === "UNVERIFIED" &&
    claudeReview.ncertAlignment?.status === "UNVERIFIED";

  // Pick best available NCERT citation
  const bestNcert =
    geminiReview.ncertAlignment?.supported ? geminiReview.ncertAlignment :
    openaiReview.ncertAlignment?.supported ? openaiReview.ncertAlignment :
    claudeReview.ncertAlignment;

  // 5. Deterministic status classification (Strict Hierarchy)
  if (finalStatus !== "API_FAILURE") {
    if (allScientificErrors.length > 0 || allChemErrors.length > 0) {
      finalStatus = "SCIENTIFIC_ERROR";
    } else if (anyMismatchWithStored && (geminiAns !== storedKey || openaiAns !== storedKey || claudeAns !== storedKey)) {
      finalStatus = "ANSWER_KEY_MISMATCH";
    } else if (allMathErrors.length > 0 || !mathValidation.valid) {
      finalStatus = "SOLUTION_ERROR";
    } else if (ncertContradicted) {
      finalStatus = "NCERT_MISMATCH";
    } else if (
      geminiReview.topicCorrections ||
      openaiReview.topicCorrections ||
      claudeReview.topicCorrections
    ) {
      finalStatus = "TOPIC_MISMATCH";
    } else if (ncertUnverified) {
      finalStatus = "SOURCE_UNVERIFIED";
    } else if (geminiReview.decision === "REJECT") {
      finalStatus = "REJECTED_BY_GEMINI";
    } else if (openaiReview.decision === "REJECT") {
      finalStatus = "REJECTED_BY_OPENAI";
    } else if (claudeReview.decision === "REJECT") {
      finalStatus = claudeReview.provider === "groq" ? "REJECTED_BY_GROQ" : "REJECTED_BY_CLAUDE";
    } else if (disagreements.length > 0) {
      finalStatus = "MANUAL_REVIEW_REQUIRED";
    } else if (
      // F-09: approval requires a genuine quorum of APPROVE votes (≥ 2) with the
      // remainder only abstaining — never a fabricated vote, never a single
      // surviving reviewer. REJECT/NEEDS_REVISION are handled above or fall
      // through to manual review.
      reviewQuorum.met &&
      genuineApprovals + abstainCount === reviewTriple.length &&
      mathValidation.valid &&
      chemValidation.valid
    ) {
      // Unanimous approval of the reviewers that genuinely ran. When one
      // abstained we report APPROVED_AFTER_VERIFICATION, never "unanimous by all three".
      finalStatus = abstainCount > 0 ? "APPROVED_AFTER_VERIFICATION" : "APPROVED_BY_ALL";
      eligibleForApproval = true;
    } else {
      finalStatus = "MANUAL_REVIEW_REQUIRED";
    }
  }

  // 6. Build final consolidated content
  // If corrections were proposed unanimously or verified, use suggested content
  const finalQuestion =
    geminiReview.suggestedQuestion ||
    openaiReview.suggestedQuestion ||
    claudeReview.suggestedQuestion ||
    snapshot.statement;

  const finalOptions =
    geminiReview.suggestedOptions ||
    openaiReview.suggestedOptions ||
    claudeReview.suggestedOptions ||
    snapshot.options;

  const finalAnswerKey =
    geminiAns && openaiAns && geminiAns === openaiAns
      ? [geminiAns]
      : snapshot.storedAnswer;

  const finalSolution =
    geminiReview.solutionCorrections ||
    openaiReview.solutionCorrections ||
    claudeReview.solutionCorrections ||
    snapshot.solution;

  const finalSubject =
    geminiReview.topicCorrections?.subject ||
    openaiReview.topicCorrections?.subject ||
    snapshot.subject;

  const finalChapter =
    geminiReview.topicCorrections?.chapter ||
    openaiReview.topicCorrections?.chapter ||
    snapshot.chapter ||
    "";

  const finalTopic =
    geminiReview.topicCorrections?.topic ||
    openaiReview.topicCorrections?.topic ||
    snapshot.topic ||
    "";

  const finalSubTopic =
    geminiReview.topicCorrections?.subTopic ||
    openaiReview.topicCorrections?.subTopic ||
    snapshot.subTopic ||
    "";

  return {
    finalQuestion,
    finalOptions,
    finalAnswerKey,
    finalSolution,
    subject: finalSubject,
    chapter: finalChapter,
    topic: finalTopic,
    subTopic: finalSubTopic,
    geminiDecision: geminiReview.decision,
    openaiDecision: openaiReview.decision,
    claudeDecision: claudeReview.decision,
    ncertValidation: bestNcert || {
      supported: false,
      status: "UNVERIFIED",
    },
    mathValidation,
    chemValidation,
    disagreements,
    finalStatus,
    reasons: Array.from(new Set(reasons)),
    eligibleForApproval,
    reviewQuorum,
    evaluatedAt: new Date().toISOString(),
  };
}
