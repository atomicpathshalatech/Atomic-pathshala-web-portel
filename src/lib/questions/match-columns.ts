import { tableOf } from "@/lib/ai-question-engine/type-formats";

/**
 * Finding F-03 / F-13 — canonical Match-the-Following structure.
 *
 * The required product layout is FOUR visual columns:
 *   | Col-I label | Col-I content | Col-II label | Col-II content |
 * (six for a 3-column match). The AI and legacy data store a match as a 2-column
 * markdown table with the label and content merged in each cell ("(A) Benzene").
 *
 * This module normalises BOTH representations — explicit structured columns and
 * a markdown pipe-table embedded in the stem — into separate {label, text}
 * cells so a single renderer can show four distinct columns everywhere
 * (student practice, teacher preview, tests, DPP, question bank, PDF export).
 *
 * Pure (no React / prisma / network) so it is unit-testable.
 */

export interface MatchCell {
  label: string;
  text: string;
}

export interface MatchColumns {
  titleI: string;
  titleII: string;
  titleIII?: string;
  colI: MatchCell[];
  colII: MatchCell[];
  colIII?: MatchCell[];
}

export interface MatchColumnsSource {
  columnI?: Array<{ label?: string; text: string }> | null;
  columnII?: Array<{ label?: string; text: string }> | null;
  columnIII?: Array<{ label?: string; text: string }> | null;
  statement?: string | null;
  text?: string | null;
}

/** Splits a merged "(A) Benzene" / "A. Benzene" / "I - something" cell into label + text. */
export function splitLabelledCell(cell: string): MatchCell {
  const raw = (cell || "").trim();
  const m = raw.match(/^\(?\s*([A-Za-z]{1,3}|\d{1,2}|[ivxIVX]{1,4})\s*[).:\-–]\s*(.+)$/);
  if (m && m[2]) return { label: m[1]!.toUpperCase(), text: m[2].trim() };
  return { label: "", text: raw };
}

const toCells = (arr: Array<{ label?: string; text: string }>): MatchCell[] =>
  arr.map((c) => {
    const label = String(c.label || "").trim();
    // If no explicit label but the text is merged ("(A) …"), split it out.
    if (!label) return splitLabelledCell(c.text);
    return { label: label.replace(/^\(|\)$/g, "").toUpperCase(), text: String(c.text || "").trim() };
  });

/**
 * Returns a normalised 2- or 3-column match structure, or null when the input
 * is not a match question. Prefers explicit structured columns; otherwise parses
 * a markdown pipe-table out of the statement/stem.
 */
export function getMatchColumns(q: MatchColumnsSource): MatchColumns | null {
  if (q.columnI?.length && q.columnII?.length) {
    const colIII = q.columnIII?.length ? toCells(q.columnIII) : undefined;
    return {
      titleI: "Column-I",
      titleII: "Column-II",
      titleIII: colIII ? "Column-III" : undefined,
      colI: toCells(q.columnI),
      colII: toCells(q.columnII),
      colIII,
    };
  }

  const src = q.statement || q.text || "";
  const rows = tableOf(src);
  if (!rows || rows.length < 2) return null;
  const header = rows[0]!;
  if (header.length < 2) return null;
  const body = rows.slice(1).filter((r) => r.length >= 2);
  if (body.length < 2) return null;

  const hasThree = header.length >= 3 && body.every((r) => r.length >= 3);
  return {
    titleI: header[0]?.trim() || "Column-I",
    titleII: header[1]?.trim() || "Column-II",
    titleIII: hasThree ? header[2]?.trim() || "Column-III" : undefined,
    colI: body.map((r) => splitLabelledCell(r[0] || "")),
    colII: body.map((r) => splitLabelledCell(r[1] || "")),
    colIII: hasThree ? body.map((r) => splitLabelledCell(r[2] || "")) : undefined,
  };
}

/**
 * Removes a markdown pipe-table (the match grid) from a stem so the structured
 * 4-column renderer does not show the same grid twice. Only strips when a match
 * table is actually present; other "|" usages are left alone when no table row
 * is detected.
 */
export function stripMatchTableText(text: string): string {
  if (!text || !tableOf(text)) return text || "";
  const lines = text.split(/\n/);
  const kept = lines.filter((l) => {
    const t = l.trim();
    if (!t.includes("|")) return true;
    // Drop table rows and divider rows.
    if (/^[-|:\s]+$/.test(t)) return false;
    return t.split("|").length < 2;
  });
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
