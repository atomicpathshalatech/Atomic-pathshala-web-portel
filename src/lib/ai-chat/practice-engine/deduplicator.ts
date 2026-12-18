import crypto from "crypto";
import { prisma } from "@/lib/db";
import type { RichBilingualQuestion } from "./types";

const STOP_WORDS = new Set([
  "the", "is", "are", "was", "were", "a", "an", "of", "in", "on", "to", "for",
  "with", "by", "from", "which", "following", "correct", "incorrect", "statement",
  "statements", "consider", "given", "below", "choose", "option", "true", "false",
  "and", "or", "not", "that", "this", "these", "those", "what", "how", "why",
]);

export function tokenizeForSimilarity(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    .map((w) => w.replace(/(?:ing|ed|es|s)$/i, ""));
}

export function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(tokenizeForSimilarity(a));
  const setB = new Set(tokenizeForSimilarity(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function extractQuestionBodyForSimilarity(
  q: Pick<
    RichBilingualQuestion,
    | "text"
    | "textEn"
    | "assertionText"
    | "assertionEn"
    | "reasonText"
    | "reasonEn"
    | "statements"
    | "passage"
    | "passageEn"
    | "columnI"
    | "columnII"
    | "columnIII"
    | "sequenceItems"
    | "tableRows"
    | "flowchartSteps"
  >
): string {
  return [
    q.passageEn || q.passage || "",
    q.textEn || q.text || "",
    q.assertionEn || q.assertionText || "",
    q.reasonEn || q.reasonText || "",
    ...(q.statements || []),
    ...(q.columnI || []).map((c) => `${c.label || ""}:${c.text || ""}`),
    ...(q.columnII || []).map((c) => `${c.label || ""}:${c.text || ""}`),
    ...(q.columnIII || []).map((c) => `${c.label || ""}:${c.text || ""}`),
    ...(q.sequenceItems || []).map((s) => `${s.label || ""}:${s.text || ""}`),
    ...(q.tableRows || []).map((r) => (Array.isArray(r) ? r.join(" ") : "")),
    ...(q.flowchartSteps || []),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Computes a structural + semantic fingerprint that catches:
 * - exact duplicates
 * - reordered options
 * - superficial number-change templates
 * Includes match columns, passages, sequence items, and tables so distinct
 * structured questions are never falsely flagged as duplicates.
 */
export function computeSemanticFingerprint(q: RichBilingualQuestion): string {
  const stem = extractQuestionBodyForSimilarity(q)
    .toLowerCase()
    .replace(/\d+(\.\d+)?/g, "#") // collapse numbers to catch number-swap templates
    .replace(/\s+/g, " ")
    .trim();

  const sortedOpts = [...(q.options || [])]
    .map((o) => String(o).toLowerCase().replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim())
    .sort()
    .join("|");

  return crypto.createHash("sha256").update(`${stem}::${sortedOpts}`).digest("hex").slice(0, 32);
}

export function isSemanticDuplicate(
  candidate: RichBilingualQuestion,
  existing: Array<{
    text: string;
    options?: string[];
    semanticFingerprint?: string | null;
  }>,
  threshold: number = 0.78
): { duplicate: boolean; reason?: string } {
  const candFp = candidate.semanticFingerprint || computeSemanticFingerprint(candidate);
  const candStem = extractQuestionBodyForSimilarity(candidate);

  for (const item of existing) {
    if (item.semanticFingerprint && item.semanticFingerprint === candFp) {
      return { duplicate: true, reason: "Matching semantic fingerprint (reordered options or number swap)" };
    }
    const sim = jaccardSimilarity(candStem, item.text);
    if (sim >= threshold) {
      return { duplicate: true, reason: `High semantic similarity (${Math.round(sim * 100)}%)` };
    }
  }
  return { duplicate: false };
}

export async function getSeenQuestionIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.studentQuestionHistory.findMany({
    where: { userId },
    select: { questionBankId: true },
  });
  return new Set(rows.map((r) => r.questionBankId));
}

/**
 * Atomically records student question exposure inside a transaction with
 * skipDuplicates so concurrent requests cannot assign the same question twice.
 */
export async function recordStudentExposure(opts: {
  userId: string;
  topicKey: string;
  questions: Array<{ id: string; difficultyTier?: number }>;
  quizAttemptId?: string;
}): Promise<void> {
  if (!opts.userId || opts.questions.length === 0) return;
  const rows = opts.questions
    .filter((q) => q.id && !q.id.startsWith("ephemeral-"))
    .map((q) => ({
      userId: opts.userId,
      questionBankId: q.id,
      topicKey: opts.topicKey,
      quizAttemptId: opts.quizAttemptId || null,
      difficultyTier: q.difficultyTier ?? 1,
    }));
  if (rows.length === 0) return;

  await prisma.$transaction(async (tx) => {
    await tx.studentQuestionHistory.createMany({
      data: rows,
      skipDuplicates: true,
    });
  });
}
