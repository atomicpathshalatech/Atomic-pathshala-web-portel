import "server-only";
import { prisma } from "@/lib/db";
import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";

/**
 * Shared helpers for turning questions into PPT items, plus resolving the
 * ordered question list for a whole source (a Test, DPP, Exercise or Question
 * Bank collection). Used by both the Question-ID lookup route and the by-source
 * /team/ppt/generate endpoint. All reads are live, so a question corrected
 * after it was first authored exports in its current form (§5 requirement).
 */

export type PptSourceType = "test" | "dpp" | "exercise" | "bank";

export function buildSourceLabel(q: {
  pyqExam: string | null;
  pyqYear: number | null;
  pyqSource: string | null;
  ncertBook: string | null;
  category: string | null;
}): string | null {
  const exam = q.pyqExam?.trim();
  const year = q.pyqYear;
  const source = q.pyqSource?.trim();
  const ncert = q.ncertBook?.trim();
  const category = q.category?.trim();

  if (exam && year) {
    const hasPyq = /pyq/i.test(exam);
    return hasPyq ? `${exam} – ${year}` : `${exam} PYQ – ${year}`;
  }
  if (source) return source;
  if (exam) return exam;
  if (ncert) return /ncert/i.test(ncert) ? ncert : `NCERT (${ncert})`;
  if (category && /^(ncert|pyq|exemplar|jee|neet|aiims)/i.test(category)) return category;
  return null;
}

export function isReferenceImageUrl(url?: string | null): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    url.includes("/questions/q_") ||
    url.includes("/ref_") ||
    lower.includes("reference") ||
    lower.includes("question-ref")
  );
}

export function normalizeOptions(raw: unknown): Record<string, string> {
  if (!raw) return {};
  if (Array.isArray(raw)) {
    const out: Record<string, string> = {};
    const keys = ["A", "B", "C", "D", "E", "F"];
    raw.forEach((item, idx) => {
      const k = keys[idx] || String(idx + 1);
      if (typeof item === "string") {
        out[k] = item;
      } else if (item && typeof item === "object") {
        const obj = item as { id?: string; key?: string; text?: string; label?: string; value?: string };
        const key = (obj.id || obj.key || k).toUpperCase();
        out[key] = String(obj.text ?? obj.label ?? obj.value ?? "");
      }
    });
    return out;
  }
  if (typeof raw === "object") {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v !== null && v !== undefined) {
        out[k.toUpperCase()] = String(v);
      }
    }
    return out;
  }
  return {};
}

export function normalizeCorrectIds(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x ?? "").trim().toUpperCase()).filter(Boolean);
  }
  if (typeof raw === "string" && raw.trim()) {
    return [raw.trim().toUpperCase()];
  }
  return [];
}

// The question row shape the mapper needs (translations + ordered assets).
type QuestionRow = Awaited<ReturnType<typeof loadQuestionRows>>[number];

function loadQuestionRows(ids: string[]) {
  return prisma.question.findMany({
    where: { id: { in: ids } },
    include: { translations: true, assets: { orderBy: { order: "asc" } } },
  });
}

/** Map a loaded Question row to the PPT item shape. */
export function questionRowToPptItem(q: QuestionRow): PptQuestionItem {
  const enTrans = q.translations.find((t) => t.language.toUpperCase() === "ENGLISH") || q.translations[0];
  const hiTrans = q.translations.find((t) => t.language.toUpperCase() === "HINDI");

  const english = enTrans
    ? {
        statement: enTrans.statement || "",
        options: normalizeOptions(enTrans.options),
        correctOptionIds: normalizeCorrectIds(enTrans.correctOptionIds),
      }
    : null;
  const hindi = hiTrans
    ? {
        statement: hiTrans.statement || "",
        options: normalizeOptions(hiTrans.options),
        correctOptionIds: normalizeCorrectIds(hiTrans.correctOptionIds),
      }
    : null;

  const diagramAsset = q.assets.find((a) => a.type === "DIAGRAM" && a.publicUrl && !isReferenceImageUrl(a.publicUrl));
  const imageUrl = diagramAsset?.publicUrl || (q.imageUrl && !isReferenceImageUrl(q.imageUrl) ? q.imageUrl : null);

  const warnings: string[] = [];
  const primary = english || hindi;
  if (!primary || !primary.statement.trim()) warnings.push("Missing question statement");
  if (q.type !== "INTEGER" && q.type !== "NUMERICAL") {
    const optCount = Object.values(primary?.options ?? {}).filter((v) => v.trim().length > 0).length;
    if (optCount < 2) warnings.push("Missing or incomplete options");
  }
  if ((primary?.correctOptionIds ?? []).length === 0) warnings.push("Missing correct answer in database");

  return {
    id: q.id,
    questionCode: q.questionCode,
    subject: q.subject,
    chapter: q.chapter,
    topic: q.topic,
    type: q.type,
    difficulty: q.difficulty,
    sourceLabel: buildSourceLabel(q),
    imageUrl,
    camDrawData: q.camDrawData ?? null,
    english,
    hindi,
    warnings,
  };
}

/** Load PPT items for the given question ids, preserving the requested order. */
export async function loadPptQuestionItems(orderedIds: string[]): Promise<PptQuestionItem[]> {
  if (orderedIds.length === 0) return [];
  const rows = await loadQuestionRows(orderedIds);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items: PptQuestionItem[] = [];
  for (const id of orderedIds) {
    const row = byId.get(id);
    if (row) items.push(questionRowToPptItem(row));
  }
  return items;
}

/**
 * De-duplicate the source's question ids (first-seen order) and, if a subset is
 * given, keep only those ids — in SOURCE order, not the order the subset was
 * passed, so a deck always follows the source's own sequence. Pure + exported
 * so the ordering rule is unit-tested without a database.
 */
export function finalizeOrder(ids: string[], subset?: string[]): string[] {
  const seen = new Set<string>();
  let out: string[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  if (subset && subset.length) {
    const want = new Set(subset);
    out = out.filter((id) => want.has(id));
  }
  return out;
}

/**
 * The ordered question ids for a whole source. If `subset` is given, the result
 * is filtered to those ids (kept in source order) so a caller can export just
 * part of a bank/test.
 */
export async function resolveSourceQuestionIds(
  sourceType: PptSourceType,
  sourceId: string,
  subset?: string[]
): Promise<string[]> {
  let ordered: string[] = [];

  if (sourceType === "test") {
    const links = await prisma.sectionQuestion.findMany({
      where: { OR: [{ testId: sourceId }, { section: { testId: sourceId } }] },
      orderBy: [{ sectionId: "asc" }, { order: "asc" }],
      select: { questionId: true },
    });
    ordered = links.map((l) => l.questionId);
  } else if (sourceType === "dpp") {
    const links = await prisma.dppQuestion.findMany({
      where: { dppId: sourceId },
      orderBy: { order: "asc" },
      select: { questionId: true },
    });
    ordered = links.map((l) => l.questionId);
  } else if (sourceType === "exercise") {
    const links = await prisma.exerciseQuestion.findMany({
      where: { exerciseId: sourceId },
      orderBy: { displayOrder: "asc" },
      select: { questionId: true },
    });
    ordered = links.map((l) => l.questionId);
  } else if (sourceType === "bank") {
    const links = await prisma.questionCollectionItem.findMany({
      where: { collectionId: sourceId },
      orderBy: { addedAt: "asc" },
      select: { questionId: true },
    });
    ordered = links.map((l) => l.questionId);
  }

  return finalizeOrder(ordered, subset);
}
