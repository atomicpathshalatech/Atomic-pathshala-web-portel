import { answerIndexFromText } from "@/lib/ai-chat/quiz";
import { hasDevanagari, normalizeBilingualOptions } from "./bilingual-normalizer";
import { validateHindiAcademicIntegrity } from "./terminology";
import type {
  DifficultyProfile,
  DifficultyTier,
  RichBilingualQuestion,
  ValidationOutcome,
} from "./types";

const PLACEHOLDER_RE = /\b(tbd|todo|placeholder|insert\s+here|lorem\s+ipsum|xxx|option\s+[a-d]\s+text)\b/i;
const STATEMENT_REF_RE =
  /(consider\s+the\s+following\s+statements?|given\s+below\s+are\s+.*statements?|read\s+the\s+following\s+statements?|निम्नलिखित\s+कथनों\s+पर\s+विचार)/i;
const DIAGRAM_REF_RE = /\b(refer\s+to\s+the\s+(?:figure|diagram|graph)\s+above|in\s+the\s+given\s+(?:figure|diagram|graph)|चित्र\s+में)\b/i;

function normOpt(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

export function calibrateDifficulty(q: RichBilingualQuestion): DifficultyProfile {
  const qt = q.questionType || "single_correct";
  const stmtCount = q.statements?.length ?? 0;
  const hasMultiConcept =
    qt === "multi_statement_combination" ||
    qt === "match_3_column" ||
    qt === "flowchart" ||
    qt === "case_based" ||
    qt === "figure_table";
  const isReasoning =
    qt === "assertion_reason" ||
    qt === "statement_based" ||
    qt === "two_statement" ||
    qt === "numerical" ||
    qt === "sequence" ||
    qt === "except" ||
    qt === "match_conceptual";

  let conceptualDepth = 2;
  let reasoningSteps = 2;
  let timeIntensity = 2;
  let factualPrecision = 3;

  if (hasMultiConcept) {
    conceptualDepth = 4;
    reasoningSteps = Math.min(5, 3 + (stmtCount >= 4 ? 1 : 0));
    timeIntensity = 4;
    factualPrecision = 4;
  } else if (isReasoning) {
    conceptualDepth = 3;
    reasoningSteps = 3;
    timeIntensity = 3;
    factualPrecision = 4;
  }

  if (q.difficulty === "Hard") {
    conceptualDepth = Math.max(conceptualDepth, 4);
    reasoningSteps = Math.max(reasoningSteps, 4);
  } else if (q.difficulty === "Easy") {
    conceptualDepth = Math.min(conceptualDepth, 2);
    reasoningSteps = Math.min(reasoningSteps, 2);
  }

  const avg = (conceptualDepth + reasoningSteps + timeIntensity + factualPrecision) / 4;
  const tier: DifficultyTier =
    avg >= 3.8 ? 4 : avg >= 3.0 ? 3 : avg >= 2.2 ? 2 : 1;

  const expectedTimeSec =
    q.expectedTimeSec && q.expectedTimeSec >= 20
      ? q.expectedTimeSec
      : tier === 4
        ? 105
        : tier === 3
          ? 85
          : tier === 2
            ? 65
            : 45;

  return {
    tier,
    conceptualDepth,
    reasoningSteps,
    timeIntensity,
    factualPrecision,
    expectedTimeSec,
  };
}

/**
 * Inspects exact missing bilingual fields on a question so targeted repair
 * only translates/repairs what is missing without regenerating the whole item.
 */
export function inspectMissingBilingualFields(q: RichBilingualQuestion): string[] {
  const missing: string[] = [];
  const qt = q.questionType || "single_correct";
  const stemEn = (q.textEn || (!hasDevanagari(q.text) ? q.text : "") || "").trim();
  const stemHi = (q.textHi || (hasDevanagari(q.text) ? q.text : "") || "").trim();

  if (qt === "assertion_reason") {
    if (!(q.assertionEn || q.assertionText)?.trim() || hasDevanagari(q.assertionEn || q.assertionText)) {
      missing.push("assertionEn");
    }
    if (!q.assertionHi?.trim()) missing.push("assertionHi");
    if (!(q.reasonEn || q.reasonText)?.trim() || hasDevanagari(q.reasonEn || q.reasonText)) {
      missing.push("reasonEn");
    }
    if (!q.reasonHi?.trim()) missing.push("reasonHi");
  } else {
    if (!stemEn || hasDevanagari(stemEn)) missing.push("textEn");
    if (!stemHi) missing.push("textHi");
  }

  if (qt === "statement_based" || qt === "two_statement" || qt === "multi_statement_combination") {
    const stmts = q.statementsBilingual || [];
    if (stmts.length === 0 || stmts.some((s) => !s.en?.trim() || hasDevanagari(s.en))) {
      missing.push("statementsEn");
    }
    if (stmts.length === 0 || stmts.some((s) => !s.hi?.trim())) {
      missing.push("statementsHi");
    }
  }

  if (qt === "match_2_column" || qt === "match_conceptual") {
    const c1 = q.columnIBilingual || [];
    const c2 = q.columnIIBilingual || [];
    if (
      c1.length === 0 ||
      c2.length === 0 ||
      c1.some((c) => !c.en?.trim() || !c.hi?.trim()) ||
      c2.some((c) => !c.en?.trim() || !c.hi?.trim())
    ) {
      missing.push("matchColumnsBilingual");
    }
  }

  const baseOptsEn = Array.isArray(q.optionsEn) && q.optionsEn.length === 4 ? q.optionsEn : (q.options || []);
  const normOpts =
    baseOptsEn.length === 4
      ? normalizeBilingualOptions(baseOptsEn, q.optionsHi)
      : { optionsEn: baseOptsEn, optionsHi: q.optionsHi || [], allOptionsBilingualReady: false };
  if (
    !Array.isArray(normOpts.optionsEn) ||
    normOpts.optionsEn.length !== 4 ||
    normOpts.optionsEn.some((o) => !o?.trim() || hasDevanagari(o))
  ) {
    missing.push("optionsEn");
  }
  if (!normOpts.allOptionsBilingualReady) {
    missing.push("optionsHi");
  }

  const explEn = (q.solutionEn || q.solution || (!hasDevanagari(q.explanation) ? q.explanation : "") || "").trim();
  const explHi = (q.solutionHi || q.explanationHi || (hasDevanagari(q.explanation) ? q.explanation : "") || "").trim();
  if (!explEn || hasDevanagari(explEn)) missing.push("solutionEn");
  if (!explHi) missing.push("solutionHi");

  const passageEn = (q.passageEn || q.passage || "").trim();
  if ((qt === "case_based" || passageEn) && !q.passageHi?.trim()) {
    missing.push("passageHi");
  }
  if (q.conceptEn?.trim() && !q.conceptHi?.trim()) {
    missing.push("conceptHi");
  }
  if (Array.isArray(q.distractorAnalysis) && q.distractorAnalysis.some((d) => d.reasonEn?.trim() && !d.reasonHi?.trim())) {
    missing.push("distractorAnalysisHi");
  }

  return missing;
}

/**
 * Strict 4-gate validation layer before any AI-generated or DB question
 * is persisted or shown to students.
 */
export function validateRichQuestion(
  raw: RichBilingualQuestion,
  opts: { requireBilingual?: boolean } = {}
): ValidationOutcome {
  const reasons: string[] = [];
  let incomplete = false;

  const q: RichBilingualQuestion = { ...raw };
  const qt = q.questionType || "single_correct";

  // Gate 1: Completeness (stem, options, type-specific fields, placeholders)
  const stemEn = (q.textEn || q.text || "").trim();
  const stemHi = (q.textHi || "").trim();
  const hasAssertion = Boolean((q.assertionEn || q.assertionText)?.trim() && (q.reasonEn || q.reasonText)?.trim());
  const hasStatements = Array.isArray(q.statements) && q.statements.length > 0;
  const hasBilingualStatements = Array.isArray(q.statementsBilingual) && q.statementsBilingual.length > 0;

  if (qt === "assertion_reason") {
    if (!hasAssertion) {
      reasons.push("Missing assertionText or reasonText for assertion_reason question");
      incomplete = true;
    }
  } else if (!stemEn && !hasStatements && !hasBilingualStatements) {
    reasons.push("Missing question stem");
    incomplete = true;
  }

  // Reject dangling statement references when statements are missing
  if (STATEMENT_REF_RE.test(stemEn) && !hasStatements && !hasBilingualStatements) {
    reasons.push("Stem references statements that are missing");
    incomplete = true;
  }

  // Type-specific structural checks
  if (qt === "statement_based" || qt === "two_statement" || qt === "multi_statement_combination") {
    const count = Math.max(q.statements?.length ?? 0, q.statementsBilingual?.length ?? 0);
    if (count < 2) {
      reasons.push(`${qt} requires at least 2 statements`);
      incomplete = true;
    }
  }
  if (qt === "match_2_column" || qt === "match_3_column" || qt === "match_conceptual") {
    if ((!q.columnI?.length) && q.columnIBilingual?.length) {
      q.columnI = q.columnIBilingual.map((c, idx) => ({
        label: c.label || String.fromCharCode(65 + idx),
        text: c.en || c.hi || "",
      }));
    }
    if ((!q.columnII?.length) && q.columnIIBilingual?.length) {
      q.columnII = q.columnIIBilingual.map((c, idx) => ({
        label: c.label || ["P", "Q", "R", "S"][idx] || String(idx + 1),
        text: c.en || c.hi || "",
      }));
    }
    if (!q.columnI?.length || !q.columnII?.length) {
      reasons.push(`${qt} requires populated columnI and columnII`);
      incomplete = true;
    }
    if (qt === "match_3_column" && !q.columnIII?.length) {
      reasons.push("match_3_column requires populated columnIII");
      incomplete = true;
    }
  }
  if (qt === "sequence" && (!q.sequenceItems || q.sequenceItems.length < 3)) {
    reasons.push("sequence requires at least 3 sequenceItems");
    incomplete = true;
  }
  if (qt === "table_based" || qt === "figure_table" || qt === "concept_table") {
    if (!q.tableHeaders?.length || !q.tableRows || q.tableRows.length !== 4) {
      reasons.push(`${qt} requires tableHeaders and exactly 4 tableRows`);
      incomplete = true;
    }
  }
  if (qt === "flowchart" && (!q.flowchartSteps || q.flowchartSteps.length < 2)) {
    reasons.push("flowchart requires at least 2 flowchartSteps");
    incomplete = true;
  }
  if (qt === "case_based") {
    if (!q.passage?.trim() && (q.passageEn?.trim() || q.passageHi?.trim())) {
      q.passage = (q.passageEn || q.passageHi || "").trim();
    }
    if (!q.passage?.trim()) {
      reasons.push("case_based requires a non-empty passage");
      incomplete = true;
    }
  }

  // Diagram / image integrity check
  if (q.imageRequired || DIAGRAM_REF_RE.test(stemEn)) {
    if (!q.imageUrl?.trim() && (!q.imageDescription?.trim() || q.imageDescription.trim().length < 20)) {
      reasons.push("Question references a diagram/figure without an imageUrl or detailed imageDescription");
      incomplete = true;
    }
  }

  // Options check
  if (!Array.isArray(q.options) || q.options.length !== 4) {
    reasons.push("Must have exactly 4 options");
    incomplete = true;
  } else {
    if (q.options.some((o) => typeof o !== "string" || !o.trim())) {
      reasons.push("One or more options are empty");
      incomplete = true;
    }
    const distinct = new Set(q.options.map((o) => normOpt(String(o))));
    if (distinct.size < 4) {
      reasons.push("Duplicate options detected");
    }
  }

  // Placeholder check
  const allText = [
    stemEn,
    stemHi,
    ...(q.options || []),
    q.explanation || "",
    q.solutionEn || "",
  ].join(" ");
  if (PLACEHOLDER_RE.test(allText)) {
    reasons.push("Contains placeholder text");
    incomplete = true;
  }

  // Gate 2: Answer key & explanation consistency
  if (
    typeof q.correctIndex !== "number" ||
    !Number.isInteger(q.correctIndex) ||
    q.correctIndex < 0 ||
    q.correctIndex > 3
  ) {
    reasons.push("Invalid correctIndex (must be 0..3)");
  } else if (Array.isArray(q.options) && q.options.length === 4) {
    let inferred = q.finalAnswer ? answerIndexFromText(q.finalAnswer, q.options) : null;
    if (inferred === null) {
      const solStr = String(q.solutionEn || q.solution || q.explanation || "");
      const tail = solStr.slice(-260);
      const m = tail.match(/(?:final\s*answer|अंतिम\s*उत्तर|option|विकल्प|answer|उत्तर)\s*(?:is|है)?\s*[:\-=]?\s*(?:option|विकल्प)?\s*\(?\s*[A-Da-d1-4]\s*\)?(?![A-Za-z0-9])/i);
      if (m) inferred = answerIndexFromText(m[0], q.options);
    }
    if (inferred !== null && inferred !== q.correctIndex) {
      q.correctIndex = inferred;
    }
  }

  const expl = (q.solutionEn || q.solution || q.explanation || "").trim();
  if (!expl || expl.length < 15) {
    reasons.push("Explanation/solution is missing or too short");
    incomplete = true;
  }

  // Gate 3: Bilingual completeness
  const baseOptsEn = Array.isArray(q.optionsEn) && q.optionsEn.length === 4 ? q.optionsEn : (q.options || []);
  const normOpts =
    baseOptsEn.length === 4
      ? normalizeBilingualOptions(baseOptsEn, q.optionsHi)
      : { optionsEn: baseOptsEn, optionsHi: q.optionsHi || [], allOptionsBilingualReady: false };

  if (Array.isArray(q.optionsHi) && q.optionsHi.length === 4 && normOpts.allOptionsBilingualReady) {
    q.optionsEn = normOpts.optionsEn;
    q.optionsHi = normOpts.optionsHi;
  }

  const missingFields = inspectMissingBilingualFields(q);
  const hindiIntegrityReasons: string[] = [];
  if (opts.requireBilingual) {
    const enStemForCheck =
      qt === "assertion_reason" ? q.assertionEn || q.assertionText || "" : q.textEn || q.text || "";
    const hiStemForCheck =
      qt === "assertion_reason" ? q.assertionHi || "" : q.textHi || "";
    if (enStemForCheck && hiStemForCheck) {
      const stemCheck = validateHindiAcademicIntegrity(enStemForCheck, hiStemForCheck);
      if (!stemCheck.valid) hindiIntegrityReasons.push(...stemCheck.reasons);
    }
    if (Array.isArray(normOpts.optionsEn) && Array.isArray(normOpts.optionsHi) && normOpts.optionsEn.length === 4 && normOpts.optionsHi.length === 4) {
      for (let idx = 0; idx < 4; idx++) {
        const optCheck = validateHindiAcademicIntegrity(
          normOpts.optionsEn[idx] || "",
          normOpts.optionsHi[idx] || "",
          { allowLanguageNeutral: true }
        );
        if (!optCheck.valid) {
          hindiIntegrityReasons.push(`Option ${String.fromCharCode(65 + idx)}: ${optCheck.reasons[0]}`);
          break;
        }
      }
    }
  }

  const bilingualComplete = missingFields.length === 0 && hindiIntegrityReasons.length === 0;
  if (opts.requireBilingual && !bilingualComplete) {
    if (missingFields.length > 0) {
      reasons.push(`Incomplete bilingual fields: ${missingFields.join(", ")}`);
    }
    reasons.push(...hindiIntegrityReasons);
  }

  // Gate 4: Multi-dimensional difficulty calibration
  const difficultyProfile = calibrateDifficulty(q);
  q.difficultyTier = difficultyProfile.tier;
  q.difficultyProfile = difficultyProfile;
  q.expectedTimeSec = difficultyProfile.expectedTimeSec;

  // Ensure text / options / explanation are populated canonically
  if (!q.text && stemEn) q.text = stemEn;
  if (!q.textEn && stemEn) q.textEn = stemEn;
  if (!q.optionsEn && Array.isArray(q.options)) q.optionsEn = q.options;

  return {
    valid: reasons.length === 0,
    reasons,
    incomplete,
    bilingualComplete,
    difficultyProfile,
    question: q,
  };
}
