import "server-only";
import type { RagHit } from "@/lib/ai-rag/retrieve";

/**
 * Prompt 7.3 — NCERT Smart Reader highlight authoring.
 *
 * Strict-JSON instruction. The model must copy every span VERBATIM from the
 * passage; the engine independently drops any span that is not an exact
 * substring of the page text, so hallucinated or paraphrased spans never
 * reach the database.
 */
export const HIGHLIGHT_SYSTEM_PROMPT = `You are a senior NEET faculty member annotating an NCERT textbook passage for exam preparation.

Analyse the passage and identify the spans that matter most for the NEET examination. Return TWO kinds of spans:

(a) category "PYQ_ASKED": spans whose idea has ALREADY been directly asked in a NEET/medical Previous Year Question (PYQ). Only use this category when the retrieved PYQ evidence genuinely covers that span. Cite the evidence.

(b) category "PREDICTION_2027": spans that are MOST LIKELY to be asked in NEET 2027, justified from the trend in the retrieved PYQs (repeatedly examined concepts, high-yield facts, definitions, exceptions, values). These are forward-looking predictions, not spans already asked.

HARD RULES:
- Copy each "quote" CHARACTER-FOR-CHARACTER from the passage. Do NOT paraphrase, fix typos, translate, add ellipses, or merge non-contiguous text. A quote that is not an exact substring of the passage will be discarded.
- Keep each quote a single contiguous span, ideally one sentence or a short phrase (roughly 4–220 characters). Never quote a whole paragraph.
- Only cite "sourceIds" that appear in the provided PYQ EVIDENCE list. Never invent ids.
- "pyqYears" must be integers drawn from the evidence.
- "confidence" is 0.0–1.0.
- Prefer precision over volume: at most ~12 spans total. If the passage has nothing exam-relevant, return an empty array.

Return STRICT JSON only (no markdown, no prose), shaped exactly as:
{"highlights":[{"quote":"<verbatim substring>","category":"PYQ_ASKED"|"PREDICTION_2027","why":"<one short sentence>","pyqYears":[2019,2023],"sourceIds":["<id from evidence>"],"confidence":0.0}]}`;

/** Build the user message: the passage plus the retrieved PYQ evidence block. */
export function buildHighlightUserPrompt(params: {
  subject: string | null;
  pageNumber: number;
  passage: string;
  pyqs: RagHit[];
}): string {
  const { subject, pageNumber, passage, pyqs } = params;

  const evidenceLines =
    pyqs.length > 0
      ? pyqs
          .map((h, i) => {
            const year = h.year ? ` [${h.year}]` : "";
            const exam = h.classExam ? ` ${h.classExam}` : "";
            // Trim each PYQ so the evidence block stays bounded.
            const text = h.text.length > 500 ? `${h.text.slice(0, 500)}…` : h.text;
            return `${i + 1}. id=${h.sourceId}${exam}${year}: ${text}`;
          })
          .join("\n")
      : "(no related PYQs were retrieved — base PREDICTION_2027 spans on general NEET high-yield judgement and return no PYQ_ASKED spans)";

  return [
    `SUBJECT: ${subject || "Unknown"}`,
    `NCERT PAGE: ${pageNumber}`,
    "",
    "PASSAGE (copy quotes verbatim from this exact text):",
    '"""',
    passage,
    '"""',
    "",
    "PYQ EVIDENCE (retrieved related past questions):",
    evidenceLines,
  ].join("\n");
}
