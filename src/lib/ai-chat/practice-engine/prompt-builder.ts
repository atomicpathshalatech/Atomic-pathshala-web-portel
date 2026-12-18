import { QUESTION_TYPE_LABELS, type QuestionType, type QuizLevel } from "@/lib/ai-chat/quiz";
import { ACTIVE_PROMPT_VERSION, resolvePromptBundle } from "./prompt-registry";
import { formatTerminologyHint } from "./terminology";
import type { DifficultyTier, TopicContext } from "./types";

export const PROMPT_VERSION = ACTIVE_PROMPT_VERSION;

function subjectRules(subject: string): string {
  const s = subject.trim().toLowerCase();
  if (s.includes("physics")) {
    return "SUBJECT RULES (PHYSICS): Use SI units consistently, verify all numerical calculations step-by-step before setting correctIndex, and preserve mathematical expressions/vectors identically across languages.";
  }
  if (s.includes("chemistry")) {
    return "SUBJECT RULES (CHEMISTRY): Use official IUPAC nomenclature, balanced chemical equations, exact oxidation states/formulas (e.g. H2SO4, KMnO4), and preserve chemical formulas unchanged in Hindi.";
  }
  if (s.includes("biology")) {
    return "SUBJECT RULES (BIOLOGY): Strictly follow NCERT Class 11/12 taxonomy, scientific binomial names, physiological pathways, and NCERT Hindi terminology.";
  }
  return "";
}

function tierGuidance(tier: DifficultyTier, level: QuizLevel): string {
  const effectiveTier: 3 | 4 = tier >= 4 ? 4 : 3;
  if (effectiveTier === 4) {
    return `PROGRESSIVE DIFFICULTY: TIER 4 (Mastery Ceiling — Tough NEET / JEE Main Rigor, requested level: ${level})
- Maximum NEET / JEE Main rigor within NCERT syllabus boundaries: exception-heavy, multi-concept synthesis, and subtle conceptual traps.
- LENGTHY & ANALYTICAL QUESTIONS MANDATORY: Write rich, detailed, multi-layered question stems (multi-statement combinations, assertion-reason, case/experimental data interpretation, or multi-step numericals). Strictly FORBID short one-line recall questions.`;
  }
  return `PROGRESSIVE DIFFICULTY: TIER 3 (Advanced — Tough Multi-Concept Rigor, requested level: ${level})
- Multi-concept integration, counting correct/incorrect statements, experimental/data interpretation, or multi-step Physics/Chemistry numericals.
- High distractor similarity requiring careful elimination and deep conceptual reasoning.
- LENGTHY & ANALYTICAL QUESTIONS MANDATORY: Write detailed, substantial, multi-sentence/multi-statement stems with full experimental/conceptual context. Strictly FORBID short, direct one-liner or trivial definition questions.`;
}

export function buildAdvancedPracticePrompt(opts: {
  subject: string;
  count: number;
  topic?: string;
  level: QuizLevel;
  targetTier: DifficultyTier;
  format?: QuestionType;
  language?: "en" | "hi";
  promptVersion?: string;
  context: TopicContext;
  seenConcepts: string[];
}): string {
  const bundle = resolvePromptBundle(opts.promptVersion);
  const lang = opts.language ?? "hi";
  const isEnglishOnly = lang === "en";
  const termHint = !isEnglishOnly ? formatTerminologyHint(opts.subject) : "";
  const subjRule = subjectRules(opts.subject);

  const ncertBlock = opts.context.ncertExcerpts.length
    ? `STRICT UPLOADED NCERT PDF GROUNDING (MANDATORY FOR ${opts.subject.toUpperCase()}):
- Base EVERY question directly on facts, mechanisms, exceptions, and lines from these uploaded NCERT PDF pages.
- Cite the exact document and page number in "ncertReference" (e.g. "${opts.context.ncertExcerpts[0]!.documentName} · Page ${opts.context.ncertExcerpts[0]!.pageNumber}").

` +
      opts.context.ncertExcerpts
        .map(
          (e, i) =>
            `[NCERT PDF Source ${i + 1}: ${e.documentName}, Page ${e.pageNumber}]\n${e.excerpt}`
        )
        .join("\n\n") +
      (opts.context.hindiNcertTerms?.length && !isEnglishOnly
        ? `\n\n[UPLOADED HINDI NCERT TERMINOLOGY REFERENCE]\n${opts.context.hindiNcertTerms.join("\n")}`
        : "")
    : "No exact NCERT page text matched in local DB; stay strictly within official NCERT syllabus boundaries and do NOT invent page numbers or verbatim quotes.";

  const pyqBlock = opts.context.hasVerifiedPyq
    ? opts.context.pyqReferences
        .map((p) => `- ${p.exam} ${p.year} (${p.chapter} · ${p.topic})`)
        .join("\n")
    : "No verified PYQ record matched in DB for this topic. Mark pyqConceptRef as \"NCERT-based\" or \"PYQ-inspired\" — NEVER fabricate an exam year.";

  const seenBlock = opts.seenConcepts.length
    ? `AVOID REPEATING THESE ALREADY-ATTEMPTED CONCEPTS:\n${opts.seenConcepts.map((c) => `- ${c}`).join("\n")}`
    : "";

  const formatInstruction = opts.format
    ? `MANDATORY FORMAT: Every question MUST use questionType = "${opts.format}" (${QUESTION_TYPE_LABELS[opts.format]}).`
    : `QUESTION PATTERN DIVERSITY (CRITICAL — NO REPETITIVE TEMPLATES):
- Do NOT repeat the same questionType or the same "Consider the following statements / Only I / Only II / Both / Neither" pattern across every question!
- Actively vary across tough, lengthy formats: multi_statement_combination ("How many of the above statements are correct?"), assertion_reason, match_2_column, numerical (2–3 step), case_based (experimental/clinical data), and except/trap synthesis.
- Never start two questions in the same batch with the same opening phrase; every question must test a distinct sub-concept, mechanism, or NCERT exception.`;

  const languageRulesBlock = isEnglishOnly
    ? `2. ENGLISH COMPLETENESS (ENGLISH-ONLY MODE): Populate "text" and "textEn" (identical scientific English), "options" and "optionsEn" (4 items), and "solutionEn"/"explanation" in English. For assertion_reason populate "assertionEn"/"assertionText" and "reasonEn"/"reasonText". Omit Hindi fields to maximize precision.`
    : `2. BILINGUAL EQUIVALENCE (MANDATORY ACROSS EVERY FORMAT): Every question MUST include BOTH accurate scientific English AND natural educational Hindi (Devanagari script with standard NCERT Hindi terminology; preserve numerical values, chemical formulas, math notation, units, negation/EXCEPT polarity, and scientific names; NEVER transliterate English into Devanagari or copy English into Hindi fields):
   - "text" (English) AND "textEn" AND "textHi" (all non-empty; English must NEVER be omitted)
   - "options" (4 English items), "optionsEn" (4 items), AND "optionsHi" (4 items in the exact same order, semantically identical)
   - For statement_based / two_statement / multi_statement_combination: "statementsBilingual" with BOTH "en" and "hi" for every statement
   - For assertion_reason: "assertionEn", "assertionHi", "reasonEn", "reasonHi" (all 4 non-empty)
   - For match_2_column / match_conceptual: "columnIBilingual" and "columnIIBilingual" with BOTH "en" and "hi" for every item
   - For case_based: "passageEn" and "passageHi" (both non-empty)
   - "explainQuestionEn" / "explainQuestionHi", "conceptEn" / "conceptHi", "solutionEn" / "solutionHi"${termHint ? `\n   - NCERT HINDI TERMINOLOGY DICTIONARY: ${termHint}` : ""}`;

  return `ATOMIC_QUIZ_JSON_REQUEST (Prompt Version: ${bundle.promptVersion}, Schema: ${bundle.schemaVersion})
Generate ${opts.count} original, high-rigor ${opts.subject} questions for NEET 2027 / JEE preparation.
${opts.topic ? `TARGET TOPIC/CHAPTER: "${opts.topic}" (ALL questions must strictly test this topic).` : ""}
${subjRule ? `${subjRule}\n` : ""}
${tierGuidance(opts.targetTier, opts.level)}

${formatInstruction}

## DATABASE-GROUNDED NCERT CONTEXT
${ncertBlock}

## VERIFIED PYQ REFERENCES IN DATABASE
${pyqBlock}

${seenBlock}

## STRICT QUALITY & BILINGUAL RULES
1. COMPLETENESS: If questionType is statement_based / two_statement / multi_statement_combination, you MUST populate "statementsBilingual" (and "statements"). Never output "Consider the following statements" with empty statements.
${languageRulesBlock}
3. DISTRACTOR ANALYSIS: Populate "distractorAnalysis" explaining why each incorrect option is wrong${isEnglishOnly ? "." : ` (include BOTH "reasonEn" and "reasonHi" in Hindi).`}
4. NO FABRICATED CITATIONS: Only cite an NCERT page number in "ncertReference" if it appears in the NCERT context above; otherwise write "NCERT ${opts.subject}${opts.topic ? ` · ${opts.topic}` : ""}".
5. DIAGRAMS: Do NOT set "imageRequired": true unless you provide a detailed, self-contained "imageDescription" (>= 25 chars) that allows solving without an external image.

Return ONLY valid JSON inside [ATOMIC_QUIZ_JSON]...[/ATOMIC_QUIZ_JSON]:
[ATOMIC_QUIZ_JSON]
{
  "questions": [
    {
      "id": "q1",
      "subject": "${opts.subject}",
      "chapter": "${opts.context.chapter || opts.topic || opts.subject}",
      "topic": "${opts.context.topic || opts.topic || opts.subject}",
      "questionType": "statement_based",
      "text": "Consider the following statements regarding ...",
      "textEn": "Consider the following statements regarding ...",
      ${isEnglishOnly ? "" : `"textHi": "... के संबंध में निम्नलिखित कथनों पर विचार कीजिए:",\n      `}"statements": ["Statement I: ...", "Statement II: ..."],
      "statementsBilingual": [
        { "label": "I", "en": "..."${isEnglishOnly ? "" : `, "hi": "..."`} },
        { "label": "II", "en": "..."${isEnglishOnly ? "" : `, "hi": "..."`} }
      ],
      "options": ["Only I is correct", "Only II is correct", "Both I and II are correct", "Neither I nor II is correct"],
      "optionsEn": ["Only I is correct", "Only II is correct", "Both I and II are correct", "Neither I nor II is correct"],
      ${isEnglishOnly ? "" : `"optionsHi": ["केवल I सही है", "केवल II सही है", "I और II दोनों सही हैं", "न तो I और न ही II सही है"],\n      `}"explainQuestionEn": "...",
      ${isEnglishOnly ? "" : `"explainQuestionHi": "...",\n      `}"conceptEn": "...",
      ${isEnglishOnly ? "" : `"conceptHi": "...",\n      `}"solutionEn": "Step-by-step reasoning and why other options are incorrect...",
      ${isEnglishOnly ? "" : `"solutionHi": "चरणबद्ध व्याख्या और अन्य विकल्प गलत क्यों हैं...",\n      `}"finalAnswer": "Option (C)",
      "correctIndex": 2,
      "explanation": "Complete ${isEnglishOnly ? "English" : "English + Hindi"} summary",
      "explanationSteps": ["Step 1: ...", "Step 2: ..."],
      "distractorAnalysis": [
        { "optionIndex": 0, "label": "A", "reasonEn": "Why A is wrong"${isEnglishOnly ? "" : `, "reasonHi": "विकल्प A गलत क्यों है"`} }
      ],
      "ncertReference": "NCERT ${opts.subject}",
      "pyqConceptRef": "NCERT-based",
      "cognitiveSkill": "Conceptual Application",
      "expectedTimeSec": 75,
      "difficulty": "Medium",
      "assertionText": "",
      "reasonText": "",
      "assertionEn": "",
      ${isEnglishOnly ? "" : `"assertionHi": "",\n      `}"reasonEn": "",
      ${isEnglishOnly ? "" : `"reasonHi": "",\n      `}"columnI": [],
      "columnII": [],
      "columnIII": [],
      "columnIBilingual": [],
      "columnIIBilingual": [],
      "sequenceItems": [],
      "tableHeaders": [],
      "tableRows": [],
      "flowchartSteps": [],
      "passage": "",
      "passageEn": "",
      ${isEnglishOnly ? "" : `"passageHi": "",\n      `}"imageRequired": false,
      "imageDescription": ""
    }
  ]
}
[/ATOMIC_QUIZ_JSON]`;
}
