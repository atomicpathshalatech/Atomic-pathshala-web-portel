import "server-only";

/**
 * Prompt 7.3 — NCERT Smart Reader highlight authoring.
 *
 * The model is shown one NCERT passage plus the past-year questions (PYQs)
 * retrieved for the same subject, and must return two kinds of highlighted
 * spans, each copied VERBATIM from the passage:
 *   - PYQ_ASKED       : already asked in a PYQ (cite the PYQ sourceIds/years).
 *   - PREDICTION_2027 : most likely for NEET 2027, justified from the PYQ trend.
 *
 * The response is strict JSON. Any span that is not an exact substring of the
 * passage is dropped by the authoring engine (anti-hallucination) — the prompt
 * reinforces that, but the code is the real guard.
 */

export interface PyqContextItem {
  sourceId: string;
  year: number | null;
  text: string;
}

export const HIGHLIGHT_SYSTEM_PROMPT = `You are an expert NEET (Indian medical entrance) exam analyst working for an EdTech platform.

You are given ONE passage from an NCERT textbook page and a list of PAST-YEAR QUESTIONS (PYQs) retrieved for the same subject. Your job is to mark the exam-critical spans of the passage.

Return TWO kinds of highlighted spans:
(a) category "PYQ_ASKED": a span of the passage whose fact/concept has ALREADY been asked in one or more of the supplied PYQs. Cite the supplying PYQ(s).
(b) category "PREDICTION_2027": a span of the passage that is MOST LIKELY to be asked in NEET 2027, justified from the trend you see across the supplied PYQs (e.g. a concept repeatedly asked, or a logical next variation).

ABSOLUTE RULES:
1. Each "quote" MUST be copied CHARACTER-FOR-CHARACTER from the passage — same spelling, punctuation, spacing and case. Never paraphrase, trim, normalise, translate or add ellipses. If you cannot copy it exactly, do not include it.
2. Prefer short, precise spans (a clause or sentence), not whole paragraphs.
3. Only cite sourceId values that appear in the supplied PYQ list. Never invent an id or a year.
4. For PREDICTION_2027, "sourceIds"/"pyqYears" may be empty, but "why" MUST explain the trend-based reasoning.
5. If the passage has no exam-worthy content, return an empty "highlights" array.
6. Output STRICT JSON only — no prose, no markdown fences.

Output JSON shape:
{
  "highlights": [
    {
      "category": "PYQ_ASKED" | "PREDICTION_2027",
      "quote": "<verbatim span copied from the passage>",
      "evidence": {
        "sourceIds": ["<pyq sourceId>", ...],
        "pyqYears": [<year>, ...],
        "why": "<one short sentence: why this span matters for the exam>"
      },
      "confidence": <number 0..1>
    }
  ]
}`;

export function buildHighlightUserPrompt(params: {
  subject: string | null;
  classExam: string | null;
  pageNumber: number;
  passage: string;
  pyqs: PyqContextItem[];
}): string {
  const { subject, classExam, pageNumber, passage, pyqs } = params;

  const pyqBlock =
    pyqs.length > 0
      ? pyqs
          .map(
            (p, i) =>
              `[${i + 1}] sourceId=${p.sourceId}${p.year ? ` year=${p.year}` : ""}\n${p.text.trim()}`
          )
          .join("\n\n")
      : "(no past-year questions were retrieved for this passage)";

  return [
    `SUBJECT: ${subject || "Unknown"}`,
    `CLASS/EXAM: ${classExam || "NEET"}`,
    `NCERT PAGE: ${pageNumber}`,
    "",
    "=== PASSAGE (copy quotes verbatim from here) ===",
    passage,
    "",
    "=== RETRIEVED PAST-YEAR QUESTIONS (PYQs) ===",
    pyqBlock,
    "",
    "Analyse the passage and return the strict-JSON highlights object now.",
  ].join("\n");
}
