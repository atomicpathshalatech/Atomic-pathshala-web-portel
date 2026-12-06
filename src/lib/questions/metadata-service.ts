import { prisma } from "@/lib/db";
import { classifyQuestionMetadata } from "@/lib/questions/gemini-engine";
import { Difficulty, QuestionType } from "@prisma/client";

function toDifficulty(val?: string | null): Difficulty {
  const upper = (val || "MEDIUM").toUpperCase();
  if (upper === "EASY" || upper === "MEDIUM" || upper === "HARD") return upper;
  return "MEDIUM";
}

function toQuestionType(val?: string | null): QuestionType {
  const upper = (val || "SINGLE_CORRECT").toUpperCase();
  const allowed: QuestionType[] = [
    "SINGLE_CORRECT",
    "MULTIPLE_CORRECT",
    "INTEGER",
    "NUMERICAL",
    "STATEMENT_BASED",
    "MATCH_COLUMN",
    "ASSERTION_REASON",
  ];
  return allowed.includes(upper as QuestionType) ? (upper as QuestionType) : "SINGLE_CORRECT";
}

export interface GenerateAndPersistMetadataInput {
  questionId?: string;
  statement: string;
  options?: Record<string, string>;
  subjectHint?: string;
  chapterHint?: string;
  force?: boolean;
}

export interface GenerateAndPersistMetadataResult {
  metadata: {
    subject: string;
    chapter: string;
    topic: string;
    subTopic: string;
    difficulty: string;
    questionType: string;
    pyqYear: number | null;
  };
  persisted: boolean;
  reviewRequired: boolean;
  preservedVerified: boolean;
  matchedTopicId: string | null;
  warning?: string;
}

/**
 * Classifies question metadata via AI, resolves against existing AcademicTopic
 * taxonomy without creating duplicates, preserves verified metadata and existing
 * fields on failure, and persists updates in place.
 */
export async function generateAndPersistQuestionMetadata(
  input: GenerateAndPersistMetadataInput
): Promise<GenerateAndPersistMetadataResult> {
  const qId = typeof input.questionId === "string" && input.questionId.trim() ? input.questionId.trim() : null;

  const existing = qId
    ? await prisma.question.findUnique({
        where: { id: qId },
        select: {
          id: true,
          status: true,
          verifiedAt: true,
          pyqVerifiedAt: true,
          subject: true,
          chapter: true,
          topic: true,
          subTopic: true,
          difficulty: true,
          type: true,
          pyqYear: true,
          tags: true,
        },
      })
    : null;

  const isVerified = Boolean(existing && (existing.status === "VERIFIED" || existing.verifiedAt !== null));
  if (isVerified && !input.force && existing) {
    return {
      metadata: {
        subject: existing.subject,
        chapter: existing.chapter || input.chapterHint || "",
        topic: existing.topic || "",
        subTopic: existing.subTopic || "",
        difficulty: existing.difficulty,
        questionType: existing.type,
        pyqYear: existing.pyqYear ?? null,
      },
      persisted: false,
      reviewRequired: false,
      preservedVerified: true,
      matchedTopicId: null,
    };
  }

  let classified: Awaited<ReturnType<typeof classifyQuestionMetadata>> | null = null;
  let aiError: string | undefined;
  try {
    classified = await classifyQuestionMetadata({
      statement: input.statement,
      options: input.options,
      subjectHint: input.subjectHint || existing?.subject,
      chapterHint: input.chapterHint || existing?.chapter || undefined,
    });
  } catch (err: any) {
    aiError = err?.message || "Metadata classification failed";
  }

  if (!classified) {
    // Preserve existing metadata on failure — never overwrite with empty/corrupt data
    return {
      metadata: {
        subject: existing?.subject || input.subjectHint || "Science",
        chapter: existing?.chapter || input.chapterHint || "",
        topic: existing?.topic || "",
        subTopic: existing?.subTopic || "",
        difficulty: existing?.difficulty || "MEDIUM",
        questionType: existing?.type || "SINGLE_CORRECT",
        pyqYear: existing?.pyqYear ?? null,
      },
      persisted: false,
      reviewRequired: true,
      preservedVerified: false,
      matchedTopicId: null,
      warning: aiError,
    };
  }

  // Reuse existing AcademicTopic taxonomy if a matching topic exists
  const existingTopic = classified.topic
    ? await prisma.academicTopic.findFirst({
        where: {
          subject: { equals: classified.subject, mode: "insensitive" },
          name: { equals: classified.topic, mode: "insensitive" },
        },
        select: { id: true, name: true },
      }).catch(() => null)
    : null;

  const resolvedTopic = existingTopic?.name || classified.topic || existing?.topic || "";
  const resolvedSubTopic = classified.subTopic || existing?.subTopic || "";
  const reviewRequired = !resolvedTopic || !classified.chapter;

  // Never overwrite verified PYQ year or fabricate year
  const resolvedPyqYear =
    existing?.pyqVerifiedAt && existing.pyqYear
      ? existing.pyqYear
      : classified.pyqYear ?? existing?.pyqYear ?? null;

  let persisted = false;
  if (existing) {
    const nextTags = (() => {
      const base = (existing.tags || "").trim();
      if (!reviewRequired) return base;
      if (base.includes("METADATA_REVIEW_REQUIRED")) return base;
      return base ? `${base},METADATA_REVIEW_REQUIRED` : "METADATA_REVIEW_REQUIRED";
    })();

    await prisma.question.update({
      where: { id: existing.id },
      data: {
        subject: classified.subject || existing.subject,
        chapter: classified.chapter || existing.chapter,
        topic: resolvedTopic || existing.topic,
        subTopic: resolvedSubTopic || existing.subTopic,
        difficulty: toDifficulty(classified.difficulty),
        type: toQuestionType(classified.questionType),
        ...(resolvedPyqYear !== null ? { pyqYear: resolvedPyqYear } : {}),
        ...(reviewRequired ? { tags: nextTags } : {}),
      },
    });
    persisted = true;
  }

  return {
    metadata: {
      subject: classified.subject || existing?.subject || input.subjectHint || "Science",
      chapter: classified.chapter || existing?.chapter || input.chapterHint || "",
      topic: resolvedTopic,
      subTopic: resolvedSubTopic,
      difficulty: classified.difficulty || "MEDIUM",
      questionType: classified.questionType || "SINGLE_CORRECT",
      pyqYear: resolvedPyqYear,
    },
    persisted,
    reviewRequired,
    preservedVerified: false,
    matchedTopicId: existingTopic?.id ?? null,
  };
}
