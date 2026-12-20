import { normalizeTranslationLanguage } from "./question-integrity";

export interface StudioQuestionEntryLike {
  id?: string;
  questionCode?: string;
  questionNumber: number;
  subject: string;
  chapter?: string;
  topic?: string;
  subTopic?: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  type: "SINGLE_CORRECT" | "MULTIPLE_CORRECT" | "NUMERICAL" | "ASSERTION_REASON" | "MATCH_COLUMN" | "STATEMENT_BASED";
  marks: number;
  negativeMarks: number;
  statementHi: string;
  statementEn: string;
  optionAHi: string;
  optionAEn: string;
  optionBHi: string;
  optionBEn: string;
  optionCHi: string;
  optionCEn: string;
  optionDHi: string;
  optionDEn: string;
  correctOption: string;
  solutionHi: string;
  solutionEn: string;
  imageUrl?: string;
  referenceImageUrl?: string;
  solutionImageUrl?: string;
  camDrawData?: unknown;
  isSaved?: boolean;
}

/**
 * Merges a saved Prisma Question payload (from PUT/POST /api/team/questions/engine)
 * back into DualColumnQuestionStudio's flat QuestionEntry shape so edits to
 * statementEn/statementHi/options/solutions survive slot switches without
 * fabricating English from Hindi.
 */
export function mergeSavedQuestionIntoStudioEntry<T extends StudioQuestionEntryLike>(
  currentQ: T,
  saved: any,
  slotNumber: number,
  activeSubject: string
): T {
  const translations: any[] = Array.isArray(saved?.translations) ? saved.translations : [];
  const trEn = translations.find((t) => normalizeTranslationLanguage(t?.language) === "ENGLISH");
  const trHi = translations.find((t) => normalizeTranslationLanguage(t?.language) === "HINDI");
  const optEn = (trEn?.options as Record<string, string>) || {};
  const optHi = (trHi?.options as Record<string, string>) || {};
  const correctFromSaved =
    (Array.isArray(trEn?.correctOptionIds) && trEn.correctOptionIds[0]) ||
    (Array.isArray(trHi?.correctOptionIds) && trHi.correctOptionIds[0]) ||
    currentQ.correctOption;

  const hasTranslations = translations.length > 0;

  return {
    ...currentQ,
    id: saved?.id || currentQ.id,
    questionCode: saved?.questionCode || currentQ.questionCode,
    questionNumber: slotNumber,
    subject: saved?.subject || currentQ.subject || activeSubject,
    chapter: saved?.chapter !== undefined ? saved.chapter || "" : currentQ.chapter,
    topic: saved?.topic !== undefined ? saved.topic || "" : currentQ.topic,
    subTopic: saved?.subTopic !== undefined ? saved.subTopic || "" : currentQ.subTopic,
    difficulty: saved?.difficulty || currentQ.difficulty,
    type: saved?.type || currentQ.type,
    statementEn: hasTranslations ? trEn?.statement || "" : currentQ.statementEn,
    statementHi: hasTranslations ? trHi?.statement || "" : currentQ.statementHi,
    optionAEn: hasTranslations ? optEn.A || "" : currentQ.optionAEn,
    optionBEn: hasTranslations ? optEn.B || "" : currentQ.optionBEn,
    optionCEn: hasTranslations ? optEn.C || "" : currentQ.optionCEn,
    optionDEn: hasTranslations ? optEn.D || "" : currentQ.optionDEn,
    optionAHi: hasTranslations ? optHi.A || "" : currentQ.optionAHi,
    optionBHi: hasTranslations ? optHi.B || "" : currentQ.optionBHi,
    optionCHi: hasTranslations ? optHi.C || "" : currentQ.optionCHi,
    optionDHi: hasTranslations ? optHi.D || "" : currentQ.optionDHi,
    correctOption: String(correctFromSaved || "A"),
    solutionEn: hasTranslations ? trEn?.solution || "" : currentQ.solutionEn,
    solutionHi: hasTranslations ? trHi?.solution || "" : currentQ.solutionHi,
    imageUrl: saved?.imageUrl !== undefined ? saved.imageUrl || undefined : currentQ.imageUrl,
    referenceImageUrl:
      saved?.referenceImageUrl !== undefined ? saved.referenceImageUrl || undefined : currentQ.referenceImageUrl,
    isSaved: true,
  };
}

/**
 * Persists an imported Question Bank item to a test via POST /api/team/tests/[id]/questions
 * before allowing DualColumnQuestionStudio to mark the slot as saved.
 */
export async function persistImportedQuestionToTest(params: {
  testId: string;
  questionId: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; status: number; isDuplicate: boolean; error: string }> {
  const doFetch = params.fetchImpl ?? fetch;
  const res = await doFetch(`/api/team/tests/${params.testId}/questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ questionIds: [params.questionId] }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.success) {
    return {
      ok: false,
      status: res.status,
      isDuplicate: res.status === 409,
      error: json?.error?.message || json?.error || "Failed to attach imported question to test.",
    };
  }

  const alreadyAdded: string[] = json?.data?.rejected?.alreadyAdded || [];
  const duplicates: unknown[] = json?.data?.rejected?.duplicates || [];
  if ((json?.data?.added ?? 0) === 0 && (alreadyAdded.length > 0 || duplicates.length > 0)) {
    return {
      ok: false,
      status: 409,
      isDuplicate: true,
      error: "This question is already included in this test.",
    };
  }

  return { ok: true };
}
