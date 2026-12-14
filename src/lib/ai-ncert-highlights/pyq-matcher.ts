import "server-only";
import { prisma } from "@/lib/prisma";
import { retrieve } from "@/lib/ai-rag/retrieve";
import { RETRIEVAL_K, RETRIEVAL_QUERY_MAX_CHARS, type VerifiedPyqMatch } from "./types";

export interface VerifiedPyqRecord {
  sourceId: string;
  provenance: "QuestionBank_PYQ" | "ExtractedQuestion_PYQ" | "RagChunk_PYQ";
  exam: string;
  year: number;
  questionCode?: string;
  chapter?: string | null;
  ncertLine?: string | null;
  snippet: string;
  tokens: Set<string>;
}

const STOPWORDS = new Set([
  "which", "following", "correct", "incorrect", "statement", "statements", "about",
  "between", "during", "among", "where", "there", "these", "those", "their",
  "given", "below", "above", "assertion", "reason", "match", "column", "select",
  "choose", "option", "options", "respectively", "because", "therefore", "called",
  "known", "found", "present", "absent", "process", "system", "value", "number",
  "निम्नलिखित", "कथनों", "सही", "गलत", "विकल्प", "चुनिए", "प्रकार", "कहलाता",
]);

export function tokenizeConceptText(text: string): Set<string> {
  const tokens = new Set<string>();
  const matches = text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  for (const m of matches) {
    if (!STOPWORDS.has(m)) tokens.add(m);
  }
  return tokens;
}

const subjectPyqCache = new Map<string, { expiresAt: number; records: VerifiedPyqRecord[] }>();

/**
 * Loads verified historical PYQs from Question, ExtractedQuestion, and RagChunk
 * for the given subject/chapter. Cached per subject for 5 minutes to avoid
 * redundant cross-region DB/embedding calls across pages of the same chapter.
 */
export async function loadVerifiedPyqsForSubject(opts: {
  subject: string | null;
  chapterTitle?: string | null;
  passage: string;
}): Promise<VerifiedPyqRecord[]> {
  const subj = opts.subject?.trim() || "";
  const cacheKey = subj.toLowerCase() || "__all__";
  const cached = subjectPyqCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.records;
  }

  const records: VerifiedPyqRecord[] = [];

  // 1. Main Question Bank (Question) with verified pyqYear
  try {
    const qRows = await prisma.question.findMany({
      where: {
        pyqYear: { not: null },
        isPublished: true,
        ...(subj ? { subject: { contains: subj, mode: "insensitive" } } : {}),
      },
      select: {
        id: true,
        questionCode: true,
        pyqExam: true,
        pyqYear: true,
        chapter: true,
        topic: true,
        microConcept: true,
        ncertLine: true,
        solution: true,
        translations: {
          take: 1,
          select: { statement: true },
        },
      },
      take: 250,
    });

    for (const q of qRows) {
      if (!q.pyqYear || q.pyqYear < 1988 || q.pyqYear > 2026) continue;
      const stmt = q.translations[0]?.statement || "";
      const combined = [stmt, q.topic, q.microConcept, q.ncertLine, q.solution]
        .filter(Boolean)
        .join(" ");
      if (combined.trim().length < 15) continue;

      records.push({
        sourceId: q.id,
        provenance: "QuestionBank_PYQ",
        exam: q.pyqExam?.trim() || "NEET/AIPMT",
        year: q.pyqYear,
        questionCode: q.questionCode ?? undefined,
        chapter: q.chapter,
        ncertLine: q.ncertLine,
        snippet: (stmt || q.microConcept || q.ncertLine || "").slice(0, 180),
        tokens: tokenizeConceptText(combined),
      });
    }
  } catch (err) {
    console.warn("[pyq-matcher] Question query skipped:", err);
  }

  // 2. ExtractedQuestion with verified pyqYear (excluding placeholder missing rows)
  try {
    const eqRows = await prisma.extractedQuestion.findMany({
      where: {
        pyqYear: { not: null },
        NOT: { statement: { startsWith: "[MISSING QUESTION" } },
        ...(subj ? { subject: { contains: subj, mode: "insensitive" } } : {}),
      },
      select: {
        id: true,
        pyqExam: true,
        pyqYear: true,
        chapter: true,
        topic: true,
        statement: true,
      },
      take: 200,
    });

    for (const eq of eqRows) {
      if (!eq.pyqYear || eq.pyqYear < 1988 || eq.pyqYear > 2026) continue;
      const combined = [eq.statement, eq.topic, eq.chapter].filter(Boolean).join(" ");
      if (combined.trim().length < 15) continue;

      records.push({
        sourceId: eq.id,
        provenance: "ExtractedQuestion_PYQ",
        exam: eq.pyqExam?.trim() || "NEET/AIPMT",
        year: eq.pyqYear,
        chapter: eq.chapter,
        snippet: eq.statement.slice(0, 180),
        tokens: tokenizeConceptText(combined),
      });
    }
  } catch (err) {
    console.warn("[pyq-matcher] ExtractedQuestion query skipped:", err);
  }

  // 3. RAG PYQ chunks (only if RagChunk actually has PYQ rows indexed)
  try {
    const ragCount = await prisma.ragChunk.count({ where: { source: "PYQ" } });
    if (ragCount > 0) {
      const query = opts.passage.slice(0, RETRIEVAL_QUERY_MAX_CHARS);
      const ragHits = await retrieve(
        query,
        subj ? { source: "PYQ", subject: subj } : { source: "PYQ" },
        RETRIEVAL_K
      );
      for (const h of ragHits) {
        if (!h.year || h.year < 1988 || h.year > 2026) continue;
        records.push({
          sourceId: h.sourceId,
          provenance: "RagChunk_PYQ",
          exam: h.exam || "NEET/AIPMT",
          year: h.year,
          chapter: h.chapter,
          snippet: h.content.slice(0, 180),
          tokens: tokenizeConceptText(h.content),
        });
      }
    }
  } catch (err) {
    console.warn("[pyq-matcher] RAG PYQ query skipped:", err);
  }

  subjectPyqCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, records });
  return records;
}

/**
 * Matches a single verbatim NCERT segment against verified DB PYQs.
 * Requires >= 2 shared scientific/domain tokens and confidence >= 0.55.
 */
export function matchSegmentAgainstPyqs(
  segment: string,
  pyqs: VerifiedPyqRecord[],
  chapterTitle?: string | null
): VerifiedPyqMatch[] {
  if (pyqs.length === 0) return [];
  const segTokens = tokenizeConceptText(segment);
  if (segTokens.size < 3) return [];

  const segLower = segment.toLowerCase();
  const chapterLower = chapterTitle?.toLowerCase().trim() || "";
  const matches: VerifiedPyqMatch[] = [];

  for (const pyq of pyqs) {
    let shared = 0;
    for (const t of segTokens) {
      if (pyq.tokens.has(t)) shared += 1;
    }

    const ncertLineMatch =
      pyq.ncertLine && pyq.ncertLine.trim().length >= 20
        ? segLower.includes(pyq.ncertLine.trim().toLowerCase().slice(0, 35))
        : false;

    if (!ncertLineMatch && shared < 3) continue;

    const overlapRatio = shared / Math.max(4, Math.min(segTokens.size, 10));
    const chapterBoost =
      chapterLower && pyq.chapter?.toLowerCase().includes(chapterLower.slice(0, 12)) ? 0.12 : 0;
    const lineBoost = ncertLineMatch ? 0.35 : 0;
    const confidence = Math.min(0.98, Math.round((0.35 + overlapRatio * 0.5 + chapterBoost + lineBoost) * 100) / 100);

    if (confidence >= 0.55) {
      matches.push({
        sourceId: pyq.sourceId,
        provenance: pyq.provenance,
        exam: pyq.exam,
        year: pyq.year,
        questionCode: pyq.questionCode,
        snippet: pyq.snippet,
        confidence,
      });
    }
  }

  return matches
    .sort((a, b) => b.confidence - a.confidence || b.year - a.year)
    .slice(0, 3);
}
