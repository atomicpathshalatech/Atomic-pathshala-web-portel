import { QUESTION_TYPE_LABELS, type QuestionType, type QuizLevel } from "@/lib/ai-chat/quiz";
import type { DifficultyTier, TopicContext } from "./types";

export const PROMPT_VERSION = "v3.0-strict-bilingual-contract";

function tierGuidance(tier: DifficultyTier, level: QuizLevel): string {
  switch (tier) {
    case 1:
      return `PROGRESSIVE DIFFICULTY: TIER 1 (Foundational / First Attempt, requested level: ${level})
- Focus on core NCERT definitions, mechanisms, and direct factual precision.
- Avoid trivial one-word recall: test clear conceptual discrimination with plausible distractors.`;
    case 2:
      return `PROGRESSIVE DIFFICULTY: TIER 2 (Intermediate / Second Attempt, requested level: ${level})
- Increase reasoning complexity: use multi-statement discrimination, Assertion-Reason, or Match-the-Column.
- Distractors must represent real student misconceptions and subtle NCERT exceptions.`;
    case 3:
      return `PROGRESSIVE DIFFICULTY: TIER 3 (Advanced / Third+ Attempt, requested level: ${level})
- Multi-concept integration, counting correct/incorrect statements, experimental/data interpretation, or multi-step Physics/Chemistry numericals.
- High distractor similarity requiring careful elimination.`;
    case 4:
      return `PROGRESSIVE DIFFICULTY: TIER 4 (Mastery Ceiling, requested level: ${level})
- Maximum NEET/JEE Main rigor within NCERT syllabus boundaries: exception-heavy, multi-concept synthesis, and subtle conceptual traps.`;
  }
}

export function buildAdvancedPracticePrompt(opts: {
  subject: string;
  count: number;
  topic?: string;
  level: QuizLevel;
  targetTier: DifficultyTier;
  format?: QuestionType;
  context: TopicContext;
  seenConcepts: string[];
}): string {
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
      (opts.context.hindiNcertTerms?.length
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
    : `QUESTION PATTERN DIVERSITY: Intelligently mix formats suited to the concept (statement_based, two_statement, assertion_reason, match_2_column, match_conceptual, sequence, except, numerical, case_based, single_correct). Do NOT force every question into one template.`;

  return `ATOMIC_QUIZ_JSON_REQUEST (Prompt Version: ${PROMPT_VERSION})
Generate ${opts.count} original, high-rigor ${opts.subject} questions for NEET 2027 / JEE preparation.
${opts.topic ? `TARGET TOPIC/CHAPTER: "${opts.topic}" (ALL questions must strictly test this topic).` : ""}

${tierGuidance(opts.targetTier, opts.level)}

${formatInstruction}

## DATABASE-GROUNDED NCERT CONTEXT
${ncertBlock}

## VERIFIED PYQ REFERENCES IN DATABASE
${pyqBlock}

${seenBlock}

## STRICT QUALITY & BILINGUAL RULES
1. COMPLETENESS: If questionType is statement_based / two_statement / multi_statement_combination, you MUST populate "statementsBilingual" (and "statements"). Never output "Consider the following statements" with empty statements.
2. BILINGUAL EQUIVALENCE (MANDATORY ACROSS EVERY FORMAT): Every question MUST include BOTH accurate scientific English AND natural educational Hindi (Devanagari script with standard Hindi terminology; preserve chemical formulas, math notation, units, significant figures, and scientific names; NEVER transliterate English into Devanagari):
   - "textEn" AND "textHi" (both non-empty; English must NEVER be omitted even if source context is Hindi)
   - "optionsEn" (4 items) AND "optionsHi" (4 items in the exact same order, semantically identical)
   - For statement_based / two_statement / multi_statement_combination: "statementsBilingual" with BOTH "en" and "hi" for every statement
   - For assertion_reason: "assertionEn", "assertionHi", "reasonEn", "reasonHi" (all 4 non-empty)
   - For match_2_column / match_conceptual: "columnIBilingual" and "columnIIBilingual" with BOTH "en" and "hi" for every item
   - For case_based: "passageEn" and "passageHi" (both non-empty)
   - "explainQuestionEn" / "explainQuestionHi", "conceptEn" / "conceptHi", "solutionEn" / "solutionHi"
3. DISTRACTOR ANALYSIS: Populate "distractorAnalysis" explaining why each incorrect option is wrong.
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
      "textEn": "Consider the following statements regarding ...",
      "textHi": "... के संबंध में निम्नलिखित कथनों पर विचार कीजिए:",
      "statements": ["Statement I: ...", "Statement II: ..."],
      "statementsBilingual": [
        { "label": "I", "en": "...", "hi": "..." },
        { "label": "II", "en": "...", "hi": "..." }
      ],
      "options": ["Only I is correct", "Only II is correct", "Both I and II are correct", "Neither I nor II is correct"],
      "optionsEn": ["Only I is correct", "Only II is correct", "Both I and II are correct", "Neither I nor II is correct"],
      "optionsHi": ["केवल I सही है", "केवल II सही है", "I और II दोनों सही हैं", "न तो I और न ही II सही है"],
      "correctIndex": 2,
      "explainQuestionEn": "...",
      "explainQuestionHi": "...",
      "conceptEn": "...",
      "conceptHi": "...",
      "solutionEn": "Step-by-step reasoning and why other options are incorrect...",
      "solutionHi": "चरणबद्ध व्याख्या और अन्य विकल्प गलत क्यों हैं...",
      "finalAnswer": "Option (C)",
      "explanation": "Complete English + Hindi summary",
      "explanationSteps": ["Step 1: ...", "Step 2: ..."],
      "distractorAnalysis": [
        { "optionIndex": 0, "label": "A", "reasonEn": "Why A is wrong" }
      ],
      "ncertReference": "NCERT ${opts.subject}",
      "pyqConceptRef": "NCERT-based",
      "cognitiveSkill": "Conceptual Application",
      "expectedTimeSec": 75,
      "difficulty": "Medium",
      "assertionText": "",
      "reasonText": "",
      "assertionEn": "",
      "assertionHi": "",
      "reasonEn": "",
      "reasonHi": "",
      "columnI": [],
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
      "passageHi": "",
      "imageRequired": false,
      "imageDescription": ""
    }
  ]
}
[/ATOMIC_QUIZ_JSON]`;
}
