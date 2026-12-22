// ===== Board Exam Hub — Intelligent Most Expected Paper Engine =====

import type { ReferenceAnalysisSummary } from "@/lib/board-exam/reference-analyzer";

export interface BoardOption {
  value: string;
  label: string;
}

export const BOARDS: BoardOption[] = [
  { value: "BIHAR_BOARD", label: "Bihar School Examination Board (BSEB)" },
  { value: "CBSE", label: "CBSE (Central Board of Secondary Education)" },
  { value: "UP_BOARD", label: "UP Board (UPMSP)" },
  { value: "MP_BOARD", label: "MP Board (MPBSE)" },
  { value: "RAJASTHAN_BOARD", label: "Rajasthan Board (RBSE)" },
  { value: "UTTARAKHAND_BOARD", label: "Uttarakhand Board (UBSE)" },
  { value: "HARYANA_BOARD", label: "Haryana Board (HBSE)" },
  { value: "JHARKHAND_BOARD", label: "Jharkhand Board (JAC)" },
  { value: "CHHATTISGARH_BOARD", label: "Chhattisgarh Board (CGBSE)" },
  { value: "HIMACHAL_BOARD", label: "Himachal Pradesh Board (HPBOSE)" },
  { value: "JAC_BOARD", label: "Jammu & Kashmir Board (JKBOSE)" },
];

export type BoardClass = "10th" | "12th";

export const CLASSES: { value: BoardClass; label: string }[] = [
  { value: "10th", label: "Class 10th" },
  { value: "12th", label: "Class 12th (Science)" },
];

export const SUBJECTS_BY_CLASS: Record<BoardClass, string[]> = {
  "10th": ["Science", "Mathematics", "Social Science", "Hindi", "English"],
  "12th": ["Physics", "Chemistry", "Biology", "Mathematics", "Hindi", "English"],
};

export type BoardLanguage = "bilingual" | "hindi" | "english" | "hinglish";

export const LANGUAGES: { value: BoardLanguage; label: string }[] = [
  { value: "bilingual", label: "Bilingual (Hindi + English)" },
  { value: "hindi", label: "Hindi (Devanagari)" },
  { value: "english", label: "English" },
  { value: "hinglish", label: "Hinglish" },
];

export type BoardMode = "most_expected" | "pyq" | "model_paper";

export const MODES: { value: BoardMode; label: string; description: string; badge?: string }[] = [
  {
    value: "most_expected",
    label: "Most Expected Paper",
    badge: "RECOMMENDED",
    description: "",
  },
  {
    value: "pyq",
    label: "PYQ Practice",
    description:
      "Practice previous-year questions in the original board examination format.",
  },
  {
    value: "model_paper",
    label: "Board Pattern Model Paper",
    description:
      "Generate a complete model paper following the applicable board examination pattern, section structure and marking scheme.",
  },
];

// Kept only for backward compatibility with legacy team config endpoint; NOT used in paper generator UI
export const YEARS: { value: string; label: string }[] = [];

export type BoardQuestionType = "mcq" | "assertion_reason" | "short" | "long";

export interface BoardSubPart {
  label: string;
  text: string;
  textHi?: string;
  marks: number;
  type: BoardQuestionType;
  options?: string[];
  optionsHi?: string[];
  correctIndex?: number;
  answer?: string;
  answerHi?: string;
  chapter?: string;
  topic?: string;
  priority?: "HIGH" | "MEDIUM" | "LOW";
  evidenceType?: "HISTORICAL_FREQUENCY" | "AI_ESTIMATED";
  supportingYears?: number[];
  reasonForSelection?: string;
}

export interface BoardQuestion {
  id: string;
  sectionTitle: string;
  sectionTitleHi?: string;
  questionNumber: number;
  subParts: BoardSubPart[];
  orAlternative?: BoardSubPart[];
}

export interface ValidationCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface BoardPaper {
  board: string;
  boardLabel?: string;
  className: BoardClass;
  subject: string;
  mode: BoardMode;
  language?: BoardLanguage;
  sessionLabel?: string;
  paperTypeLabel?: string;
  totalMarks: number;
  timeAllowed: string;
  questions: BoardQuestion[];
  referenceAnalysis?: ReferenceAnalysisSummary;
  validationReport?: {
    passed: boolean;
    checks: ValidationCheck[];
  };
}

interface BuildPromptParams {
  board: string;
  boardLabel: string;
  className: BoardClass;
  subject: string;
  language: BoardLanguage;
  mode: BoardMode;
  referenceAnalysis: ReferenceAnalysisSummary;
}

function getSubjectSolutionGuidelines(subject: string): string {
  const s = subject.toLowerCase();
  if (s.includes("phys")) {
    return "For Physics: numericals MUST include Given data, Required quantity, Relevant formula, Substitution, Step-by-step calculation, Correct SI unit, and Final result. Theory/5-mark questions MUST include definition, derivation/principle, and diagram description.";
  }
  if (s.includes("chem")) {
    return "For Chemistry: MUST include relevant concept, balanced chemical equation, reaction conditions, IUPAC nomenclature where applicable, and step-by-step calculation for physical chemistry numericals.";
  }
  if (s.includes("bio")) {
    return "For Biology: MUST include accurate definition, scientific explanation in logical points, exact NCERT/Board terminology, and labelled diagram description for 5-mark questions.";
  }
  if (s.includes("math")) {
    return "For Mathematics: MUST include Given information, Formula or Theorem used, Step-by-step derivation/calculation, and clear Final Answer.";
  }
  return "Provide complete, well-structured, board-marking-scheme-aligned answers covering every sub-part of the question.";
}

function getBoardStructureInstruction(
  board: string,
  boardLabel: string,
  className: BoardClass,
  subject: string,
  ref: ReferenceAnalysisSummary
): { structureText: string; targetMarks: number; timeAllowed: string; requiredQuestionCount: number } {
  if (ref.blueprint.found && ref.blueprint.sections.length > 0) {
    const fullMarks = ref.blueprint.fullMarks || 70;
    const is70 = fullMarks === 70;
    const bpLines = ref.blueprint.sections
      .map(
        (s) =>
          `- ${s.code} (${s.titleEn || s.code}): official paper has ${s.totalQuestions} questions${
            s.attemptRequired ? ` (attempt ${s.attemptRequired})` : ""
          }, ${s.marksPerQuestion ? `${s.marksPerQuestion}M each` : ""}, total ${s.totalMarks ?? ""}M.`
      )
      .join("\n");

    if (board === "BIHAR_BOARD" && is70) {
      return {
        targetMarks: 70,
        timeAllowed: ref.blueprint.timeAllowed || "3 Hours 15 Minutes",
        requiredQuestionCount: 48,
        structureText: `Use the verified ${boardLabel} Class ${className} ${subject} blueprint (${ref.blueprint.source}):
${bpLines}
MANDATORY QUESTION COUNTS (48 questions total in "questions" array, summing strictly to 70 marks):
- Questions 1 to 35 (35 items): "Section-A (Objective Type Questions)" ("खण्ड - अ (वस्तुनिष्ठ प्रश्न)"), 1 mark each = 35 marks (type: "mcq", 4 options).
- Questions 36 to 45 (10 items): "Section-B (Short Answer Type Questions)" ("खण्ड - ब (लघु उत्तरीय प्रश्न)"), 2 marks each = 20 marks (type: "short").
- Questions 46 to 48 (3 items): "Section-B (Long Answer Type Questions)" ("खण्ड - ब (दीर्घ उत्तरीय प्रश्न)"), 5 marks each = 15 marks (type: "long", each with an "orAlternative").
CRITICAL: You MUST output ALL 48 question objects (questionNumber 1 through 48) in the JSON "questions" array. Do NOT stop early or output sample placeholders.`,
      };
    }

    if (board === "BIHAR_BOARD" && fullMarks === 100) {
      return {
        targetMarks: 100,
        timeAllowed: ref.blueprint.timeAllowed || "3 Hours 15 Minutes",
        requiredQuestionCount: 66,
        structureText: `Use the verified ${boardLabel} Class ${className} ${subject} blueprint (${ref.blueprint.source}):
${bpLines}
MANDATORY QUESTION COUNTS (66 questions total in "questions" array, summing strictly to 100 marks):
- Questions 1 to 50 (50 items): "Section-A (Objective Type Questions)" ("खण्ड - अ (वस्तुनिष्ठ प्रश्न)"), 1 mark each = 50 marks (type: "mcq", 4 options).
- Questions 51 to 60 (10 items): "Section-B (Short Answer Type Questions)" ("खण्ड - ब (लघु उत्तरीय प्रश्न)"), 2 marks each = 20 marks (type: "short").
- Questions 61 to 66 (6 items): "Section-B (Long Answer Type Questions)" ("खण्ड - ब (दीर्घ उत्तरीय प्रश्न)"), 5 marks each = 30 marks (type: "long", each with an "orAlternative").
CRITICAL: You MUST output ALL 66 question objects (questionNumber 1 through 66) in the JSON "questions" array. Do NOT stop early or output sample placeholders.`,
      };
    }

    return {
      targetMarks: fullMarks,
      timeAllowed: ref.blueprint.timeAllowed || "3 Hours 15 Minutes",
      requiredQuestionCount: 33,
      structureText: `Use the verified ${boardLabel} Class ${className} ${subject} blueprint (${ref.blueprint.source}):
${bpLines}
Generate all compulsory questions across these exact sections so their marks sum strictly to ${fullMarks} marks. Do NOT output only 1 sample per section.`,
    };
  }

  if (board === "BIHAR_BOARD") {
    const is70 = ["physics", "chemistry", "biology"].some((k) => subject.toLowerCase().includes(k)) && className === "12th";
    const total = is70 ? 70 : 100;
    return {
      targetMarks: total,
      timeAllowed: "3 Hours 15 Minutes",
      requiredQuestionCount: is70 ? 48 : 66,
      structureText: is70
        ? `Follow Bihar School Examination Board (BSEB) Class 12 ${subject} pattern (70 Marks, 3 Hours 15 Minutes):
- Questions 1 to 35 (35 items): "Section-A (Objective Type Questions)" ("खण्ड - अ (वस्तुनिष्ठ प्रश्न)"), 1 mark each = 35 marks.
- Questions 36 to 45 (10 items): "Section-B (Short Answer Type Questions)" ("खण्ड - ब (लघु उत्तरीय प्रश्न)"), 2 marks each = 20 marks.
- Questions 46 to 48 (3 items): "Section-B (Long Answer Type Questions)" ("खण्ड - ब (दीर्घ उत्तरीय प्रश्न)"), 5 marks each = 15 marks, each with an "orAlternative".
CRITICAL: Output ALL 48 question objects (questionNumber 1..48). Total marks MUST equal 70.`
        : `Follow Bihar School Examination Board (BSEB) Class ${className} ${subject} pattern (100 Marks, 3 Hours 15 Minutes):
- Questions 1 to 50 (50 items): "Section-A (Objective Type Questions)", 1 mark each = 50 marks.
- Questions 51 to 60 (10 items): "Section-B (Short Answer Type Questions)", 2 marks each = 20 marks.
- Questions 61 to 66 (6 items): "Section-B (Long Answer Type Questions)", 5 marks each = 30 marks, each with an "orAlternative".
CRITICAL: Output ALL 66 question objects (questionNumber 1..66). Total marks MUST equal 100.`,
    };
  }

  return {
    targetMarks: 70,
    timeAllowed: "3 Hours",
    requiredQuestionCount: 33,
    structureText: `Follow ${boardLabel} Class ${className} ${subject} official pattern (70 Marks, 3 Hours, ALL 33 questions):
1. "Section A — Multiple Choice Questions" (questionNumber 1-16, 1 mark each = 16 marks, including 2 Assertion-Reason questions).
2. "Section B — Very Short Answer Questions" (questionNumber 17-21, 2 marks each = 10 marks).
3. "Section C — Short Answer Questions" (questionNumber 22-28, 3 marks each = 21 marks).
4. "Section D — Case-Based / Source-Based Questions" (questionNumber 29-30, 4 marks each = 8 marks).
5. "Section E — Long Answer Questions" (questionNumber 31-33, 5 marks each = 15 marks, each with an "orAlternative").
CRITICAL: Output ALL 33 questions (questionNumber 1..33). Total marks MUST equal 70.`,
  };
}

export function buildBoardExamPrompt(params: BuildPromptParams): string {
  const { board, boardLabel, className, subject, language, mode, referenceAnalysis } = params;

  const languageLine =
    language === "bilingual"
      ? `Write EVERY question, option, and detailed solution in BOTH Hindi (Devanagari, in "textHi", "optionsHi", "answerHi") AND English (in "text", "options", "answer"). Keep identical academic meaning, numerical values, and scientific symbols across both languages.`
      : language === "hindi"
        ? "Write every question, option, and detailed solution ONLY in Hindi using Devanagari script. Do not use Romanized Hindi."
        : language === "hinglish"
          ? "Write in Hinglish (Hindi conversational tone using Roman/English script)."
          : "Write in clear academic English.";

  const modeDirective =
    mode === "most_expected"
      ? `MODE: MOST EXPECTED PAPER (${referenceAnalysis.upcomingSessionLabel})
Act as an experienced Senior Question-Paper Setter appointed by ${boardLabel}.
Do NOT copy old questions verbatim. Frame fresh, high-relevance examination questions based on:
- High-priority syllabus topics and repeated concepts across ALL available years (${referenceAnalysis.availableYears.join(", ") || "board syllabus"}).
- Important high-weightage concepts that have not appeared recently.
- Competency-based, numerical, and application-oriented patterns.
For EVERY subPart, provide "chapter", "topic", "priority" ("HIGH" | "MEDIUM" | "LOW"), "evidenceType" ("${
          referenceAnalysis.counts.previousYearPapers > 0 ? "HISTORICAL_FREQUENCY" : "AI_ESTIMATED"
        }"), "supportingYears" (array of matching years from [${referenceAnalysis.availableYears.join(", ")}] or []), and "reasonForSelection".`
      : mode === "pyq"
        ? `MODE: PYQ PRACTICE
Generate authentic previous-year-style questions reflecting ${boardLabel}'s real historical question framing, terminology, and difficulty across years [${referenceAnalysis.availableYears.join(", ") || "past papers"}].`
        : `MODE: BOARD PATTERN MODEL PAPER
Generate a complete official-blueprint model paper strictly matching ${boardLabel}'s latest examination structure, section hierarchy, and marking scheme.`;

  const { structureText, targetMarks, timeAllowed, requiredQuestionCount } = getBoardStructureInstruction(
    board,
    boardLabel,
    className,
    subject,
    referenceAnalysis
  );

  const evidenceBlock =
    referenceAnalysis.sampleQuestionThemes.length > 0
      ? `\nAVAILABLE REFERENCE EVIDENCE (${referenceAnalysis.totalReferenceQuestions} DB questions across years [${referenceAnalysis.availableYears.join(", ")}]):\n${referenceAnalysis.sampleQuestionThemes
          .slice(0, 30)
          .join("\n")}`
      : `\nNO UPLOADED REFERENCE PAPERS IN DB FOR THIS SELECTION: Rely strictly on the prescribed ${boardLabel} Class ${className} ${subject} syllabus and set "evidenceType": "AI_ESTIMATED".`;

  return `Generate a ${mode} board examination paper for:
Board: ${boardLabel}
Class: ${className}
Subject: ${subject}
Upcoming Session: ${referenceAnalysis.upcomingSessionLabel}

${modeDirective}

LANGUAGE REQUIREMENT:
${languageLine}

BOARD STRUCTURE & MARKS VALIDATION:
${structureText}

MANDATORY WRITTEN-EXAM SOLUTION STANDARDS (FORMAT ACCORDING TO QUESTION DEMAND & TYPE — READY TO WRITE IN BOARD EXAM COPY):
- NEVER write rough outlines, meta-notes ("explain X here"), or 1-line shortcuts for subjective questions. Write the ACTUAL complete answer a student writes in the examination sheet using newline (\\n) formatting:
- 1-Mark Objective / MCQ: Correct option + concise 1-2 line scientific/grammatical/formula justification.
- 2-Mark Short Answer (40-60 words):
  * Definition/Concept: Clear textbook definition + formula / SI unit / 1 example.
  * Difference/Comparison ("Distinguish between..."): 2-3 clear contrasting points.
  * Numerical: "Given:\\n...\\nFormula:\\n...\\nCalculation:\\n...\\nAnswer: ... (with SI unit)".
  * "Why / Explain": Direct reason + underlying law/principle in 3-4 clear sentences.
- 3-Mark / 4-Mark Short Answer II (60-90 words): Structured numbered points, balanced chemical equation with conditions, or 3-step derivation.
- 5-Mark Long Answer (120-180+ words or full derivation):
  * Derivation/Proof: "Statement / Principle:\\n...\\nSetup / Diagram Description:\\n...\\nStep-by-Step Derivation:\\n...\\nFinal Result & Conclusion: ...".
  * Device/Process/Descriptive: "Introduction / Definition:\\n...\\nPrinciple:\\n...\\nConstruction & Working (numbered points):\\n...\\nApplications / Conclusion: ...".
  * Language (Essay / Letter / Explanation): Proper Title + Introduction + Body + Conclusion (for Essay); proper To/Subject/Salutation/Body/Subscription format (for Letter/Application); Reference (संदर्भ) + Context (प्रसंग) + Explanation (व्याख्या) (for Explanation).
${getSubjectSolutionGuidelines(subject)}
${evidenceBlock}

Respond with ONLY valid JSON in this exact shape (no markdown fences, no commentary). You MUST include ALL ${requiredQuestionCount} questions in "questions" (totalMarks = ${targetMarks}):
{
  "totalMarks": ${targetMarks},
  "timeAllowed": "${timeAllowed}",
  "questions": [
    {
      "id": "q1",
      "sectionTitle": "Section-A (Objective Type Questions)",
      "sectionTitleHi": "खण्ड - अ (वस्तुनिष्ठ प्रश्न)",
      "questionNumber": 1,
      "subParts": [
        {
          "label": "a",
          "text": "English question text",
          "textHi": "Hindi Devanagari question text (required if bilingual)",
          "marks": 1,
          "type": "mcq",
          "options": ["opt A", "opt B", "opt C", "opt D"],
          "optionsHi": ["विकल्प A", "विकल्प B", "विकल्प C", "विकल्प D"],
          "correctIndex": 0,
          "answer": "Detailed explanation of why this option is correct.",
          "answerHi": "Hindi explanation (required if bilingual)",
          "chapter": "Chapter Name",
          "topic": "Specific Topic",
          "priority": "HIGH",
          "evidenceType": "${referenceAnalysis.counts.previousYearPapers > 0 ? "HISTORICAL_FREQUENCY" : "AI_ESTIMATED"}",
          "supportingYears": [],
          "reasonForSelection": "Concise evidence-based reason"
        }
      ]
    }
  ]
}`;
}

const JSON_BLOCK = /```(?:json)?\s*([\s\S]*?)\s*```/i;

export function validateBoardPaper(paper: BoardPaper): { passed: boolean; checks: ValidationCheck[] } {
  const checks: ValidationCheck[] = [];

  const computedTotal = paper.questions.reduce((sum, q) => {
    const mainMarks = (q.subParts ?? []).reduce((s, sp) => s + (sp.marks || 0), 0);
    return sum + mainMarks;
  }, 0);

  checks.push({
    name: "Marks Sum Validation",
    passed: computedTotal > 0 && Math.abs(computedTotal - paper.totalMarks) <= 2,
    detail: `Summed ${computedTotal} marks vs declared ${paper.totalMarks} marks.`,
  });

  let sequentialOk = true;
  for (let i = 0; i < paper.questions.length; i++) {
    if (paper.questions[i]!.questionNumber !== i + 1) {
      sequentialOk = false;
      break;
    }
  }
  checks.push({
    name: "Sequential Question Numbering",
    passed: sequentialOk,
    detail: sequentialOk
      ? `${paper.questions.length} questions numbered sequentially 1..${paper.questions.length}.`
      : "Non-sequential question numbering detected.",
  });

  let mcqValid = true;
  let solutionDepthValid = true;
  let shallowCount = 0;
  for (const q of paper.questions) {
    for (const sp of q.subParts ?? []) {
      if (sp.type === "mcq" || sp.type === "assertion_reason") {
        if (!Array.isArray(sp.options) || sp.options.length !== 4 || typeof sp.correctIndex !== "number") {
          mcqValid = false;
        }
      }
      if ((sp.marks || 0) >= 5) {
        const ansLen = (sp.answer || "").trim().length;
        if (ansLen < 80) {
          solutionDepthValid = false;
          shallowCount++;
        }
      } else if ((sp.marks || 0) >= 2) {
        const ansLen = (sp.answer || "").trim().length;
        if (ansLen < 25) {
          solutionDepthValid = false;
          shallowCount++;
        }
      }
    }
  }

  checks.push({
    name: "Objective Options & Answer Key Check",
    passed: mcqValid,
    detail: mcqValid ? "All MCQs have 4 options and a valid correctIndex." : "Some MCQs are missing options or correctIndex.",
  });

  checks.push({
    name: "Detailed Solution Depth Check",
    passed: solutionDepthValid,
    detail: solutionDepthValid
      ? "All descriptive solutions meet minimum depth for allocated marks."
      : `${shallowCount} descriptive solution(s) flagged as too brief for allocated marks.`,
  });

  const passed = checks.every((c) => c.passed);
  return { passed, checks };
}

export function parseBoardExamJson(
  content: string,
  board: string,
  className: BoardClass,
  subject: string,
  mode: BoardMode,
  language?: BoardLanguage,
  referenceAnalysis?: ReferenceAnalysisSummary
): BoardPaper | null {
  const match = content.match(JSON_BLOCK);
  const raw = match?.[1] ?? content;

  try {
    const parsed = JSON.parse(raw.trim()) as {
      totalMarks?: number;
      timeAllowed?: string;
      questions?: BoardQuestion[];
    };
    if (!parsed.questions || !Array.isArray(parsed.questions) || parsed.questions.length === 0) {
      return null;
    }

    const computedTotal = parsed.questions.reduce((sum, q) => {
      const mainMarks = (q.subParts ?? []).reduce((s, sp) => s + (sp.marks || 0), 0);
      return sum + mainMarks;
    }, 0);

    const boardLabel = BOARDS.find((b) => b.value === board)?.label || board;
    const paperTypeLabel =
      mode === "most_expected"
        ? "MOST EXPECTED MODEL PAPER — ATOMIC PATHSHALA"
        : mode === "model_paper"
          ? "BOARD PATTERN MODEL PAPER — ATOMIC PATHSHALA"
          : "PYQ PRACTICE PAPER — ATOMIC PATHSHALA";

    const paper: BoardPaper = {
      board,
      boardLabel,
      className,
      subject,
      mode,
      language,
      sessionLabel: referenceAnalysis?.upcomingSessionLabel,
      paperTypeLabel,
      totalMarks: parsed.totalMarks ?? computedTotal,
      timeAllowed: parsed.timeAllowed ?? "3 Hours 15 Minutes",
      questions: parsed.questions,
      referenceAnalysis,
    };

    paper.validationReport = validateBoardPaper(paper);
    return paper;
  } catch {
    return null;
  }
}
