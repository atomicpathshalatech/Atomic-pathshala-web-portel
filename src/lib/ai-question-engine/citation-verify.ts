/**
 * Source citation verification (Finding F-14).
 *
 * The model is asked to cite the PDF it drew a question from: a verbatim
 * `sourceExcerpt` and the `sourcePageNumbers` it came from. Models hallucinate
 * both — they invent plausible-looking excerpts and page numbers that are not
 * actually in the supplied source. Per rule 8 ("Never invent ... source page
 * numbers, source excerpts ... or citations") we must verify each citation
 * against the extracted source text BEFORE persisting it, and drop (not
 * fabricate) anything we cannot confirm.
 *
 * The supplied source text is a concatenation of chunks tagged `[Page N] ...`.
 * Pure module (no I/O) so it is cheap to unit-test.
 */

/** Normalize text for tolerant comparison (lowercase, collapse whitespace, drop punctuation). */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .trim();
}

/** Page numbers that actually appear as `[Page N]` markers in the source text. */
export function extractSourcePages(sourceText: string): Set<number> {
  const pages = new Set<number>();
  const re = /\[page\s+(\d+)\]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sourceText)) !== null) {
    pages.add(parseInt(m[1]!, 10));
  }
  return pages;
}

/** Source text with the `[Page N]` markers removed, for excerpt matching. */
export function stripPageMarkers(sourceText: string): string {
  return sourceText.replace(/\[page\s+\d+\]/gi, " ");
}

/**
 * True when the excerpt is genuinely supported by the source text: either a
 * normalized substring match, or a high (≥ 80%) token-overlap match that
 * tolerates minor model paraphrasing/whitespace differences. Very short
 * excerpts (< 12 normalized chars) are never accepted as verbatim citations.
 */
export function verifyExcerpt(excerpt: string | null | undefined, sourceText: string): boolean {
  if (!excerpt || !excerpt.trim() || !sourceText) return false;
  const e = normalize(excerpt);
  if (e.length < 12) return false;
  const src = normalize(stripPageMarkers(sourceText));
  if (!src) return false;
  if (src.includes(e)) return true;

  const tokens = e.split(" ").filter((w) => w.length > 3);
  if (tokens.length === 0) return false;
  const srcTokens = new Set(src.split(" "));
  const hits = tokens.filter((w) => srcTokens.has(w)).length;
  return hits / tokens.length >= 0.8;
}

export interface SanitizedCitation {
  sourceExcerpt: string | null;
  sourcePageNumbers: number[];
  /** True when something the model claimed was dropped because it could not be verified. */
  unverified: boolean;
  /** Human-readable note when a citation was dropped. */
  note?: string;
}

/**
 * Verify a question's claimed citation against the source text. Drops an
 * unverifiable excerpt and any page number not present in the source. Never
 * invents a citation. When there is no source text at all (non-PDF generation),
 * the citation fields are cleared — there is nothing to cite.
 */
export function sanitizeCitation(
  claimed: { sourceExcerpt?: string | null; sourcePageNumbers?: number[] | null },
  sourceText: string | null | undefined
): SanitizedCitation {
  const claimedPages = Array.isArray(claimed.sourcePageNumbers) ? claimed.sourcePageNumbers : [];

  if (!sourceText || !sourceText.trim()) {
    const hadClaim = Boolean(claimed.sourceExcerpt) || claimedPages.length > 0;
    return {
      sourceExcerpt: null,
      sourcePageNumbers: [],
      unverified: hadClaim,
      note: hadClaim ? "Citation dropped: no source document to verify against." : undefined,
    };
  }

  const validPages = extractSourcePages(sourceText);
  const keptPages = claimedPages.filter((p) => validPages.has(p));
  const excerptOk = verifyExcerpt(claimed.sourceExcerpt, sourceText);

  const droppedExcerpt = Boolean(claimed.sourceExcerpt) && !excerptOk;
  const droppedPages = claimedPages.length !== keptPages.length;

  return {
    sourceExcerpt: excerptOk ? (claimed.sourceExcerpt as string) : null,
    sourcePageNumbers: keptPages,
    unverified: droppedExcerpt || droppedPages,
    note:
      droppedExcerpt || droppedPages
        ? `Citation adjusted: ${droppedExcerpt ? "excerpt not found in source" : ""}${
            droppedExcerpt && droppedPages ? "; " : ""
          }${droppedPages ? "page number(s) not in source" : ""}.`
        : undefined,
  };
}
