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
  /** Optional Hindi content for a bilingual match (shown under the English line). */
  textHi?: string;
}

export interface MatchColumns {
  titleI: string;
  titleII: string;
  titleIII?: string;
  colI: MatchCell[];
  colII: MatchCell[];
  colIII?: MatchCell[];
}

type PlainCol = Array<{ label?: string; text: string }> | null | undefined;
type BilingualCol = Array<{ label?: string; en?: string; hi?: string; text?: string }> | null | undefined;

export interface MatchColumnsSource {
  columnI?: PlainCol;
  columnII?: PlainCol;
  columnIII?: PlainCol;
  /** Bilingual columns (RichBilingualQuestion) — preferred over the plain ones when present. */
  columnIBilingual?: BilingualCol;
  columnIIBilingual?: BilingualCol;
  columnIIIBilingual?: BilingualCol;
  statement?: string | null;
  /** Hindi stem — parsed for Hindi cell text when no bilingual columns are given. */
  statementHi?: string | null;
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

const toBilingualCells = (arr: NonNullable<BilingualCol>): MatchCell[] =>
  arr.map((c) => {
    const en = String(c.en ?? c.text ?? "").trim();
    const hi = String(c.hi ?? "").trim();
    const label = String(c.label || "").trim();
    const base = label
      ? { label: label.replace(/^\(|\)$/g, "").toUpperCase(), text: en }
      : splitLabelledCell(en);
    return hi ? { ...base, textHi: hi } : base;
  });

/** Attach Hindi cell text (parsed from the Hindi stem table) onto EN cells by index. */
function mergeHindiByIndex(cells: MatchCell[], hiCells: MatchCell[]): MatchCell[] {
  return cells.map((c, i) => {
    const hi = hiCells[i]?.text?.trim();
    return hi ? { ...c, textHi: hi } : c;
  });
}

/**
 * Returns a normalised 2- or 3-column match structure, or null when the input
 * is not a match question. Prefers explicit structured columns (bilingual first);
 * otherwise parses a markdown pipe-table out of the statement/stem (and, when
 * given, the Hindi stem for the Hindi cell text).
 */
export function getMatchColumns(q: MatchColumnsSource): MatchColumns | null {
  // 1. Bilingual structured columns (only if at least one cell has non-empty content).
  const hasNonEmptyBilingual =
    Boolean(q.columnIBilingual?.some((c) => (c.en || c.text || c.hi || "").trim())) ||
    Boolean(q.columnIIBilingual?.some((c) => (c.en || c.text || c.hi || "").trim()));
  if (hasNonEmptyBilingual && q.columnIBilingual?.length && q.columnIIBilingual?.length) {
    const colIII = q.columnIIIBilingual?.length ? toBilingualCells(q.columnIIIBilingual) : undefined;
    return {
      titleI: "Column-I",
      titleII: "Column-II",
      titleIII: colIII ? "Column-III" : undefined,
      colI: toBilingualCells(q.columnIBilingual),
      colII: toBilingualCells(q.columnIIBilingual),
      colIII,
    };
  }

  // 2. Plain structured columns (only if at least one cell has non-empty content).
  const hasNonEmptyPlain =
    Boolean(q.columnI?.some((c) => (c.text || "").trim())) ||
    Boolean(q.columnII?.some((c) => (c.text || "").trim()));
  if (hasNonEmptyPlain && q.columnI?.length && q.columnII?.length) {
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

  // 3. Parse a markdown pipe-table out of the stem.
  const src = q.statement || q.text || "";
  const rows = tableOf(src);
  if (!rows || rows.length < 2) return null;
  const header = rows[0]!;
  if (header.length < 2) return null;
  const body = rows.slice(1).filter((r) => r.length >= 2);
  if (body.length < 2) return null;

  const hasThree = header.length >= 3 && body.every((r) => r.length >= 3);
  let colI = body.map((r) => splitLabelledCell(r[0] || ""));
  let colII = body.map((r) => splitLabelledCell(r[1] || ""));
  let colIII = hasThree ? body.map((r) => splitLabelledCell(r[2] || "")) : undefined;

  // Hindi stem → attach Hindi text to each cell by row index.
  const hiRows = q.statementHi ? tableOf(q.statementHi) : null;
  if (hiRows && hiRows.length >= 2) {
    const hiBody = hiRows.slice(1).filter((r) => r.length >= 2);
    if (hiBody.length) {
      colI = mergeHindiByIndex(colI, hiBody.map((r) => splitLabelledCell(r[0] || "")));
      colII = mergeHindiByIndex(colII, hiBody.map((r) => splitLabelledCell(r[1] || "")));
      if (colIII) colIII = mergeHindiByIndex(colIII, hiBody.map((r) => splitLabelledCell(r[2] || "")));
    }
  }

  return {
    titleI: header[0]?.trim() || "Column-I",
    titleII: header[1]?.trim() || "Column-II",
    titleIII: hasThree ? header[2]?.trim() || "Column-III" : undefined,
    colI,
    colII,
    colIII,
  };
}

/**
 * Removes a markdown pipe-table (the match grid) from a stem so the structured
 * 4-column renderer does not show the same grid twice. Only strips when a match
 * table is actually present; other "|" usages are left alone when no table row
 * is detected.
 */
function escapeHtmlBasic(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Pure HTML renderer for the canonical four-column Match layout, shared by the
 * PDF string-builders (practice/DPP PDF and the test export engine) so they
 * render identically to the on-screen `MatchColumnsTable`. Label and content
 * are separate cells; Hindi (when present) appears as a sub-line.
 *
 * `renderText` lets the caller run the engine's own formula/LaTeX renderer over
 * each cell; it defaults to basic HTML escaping.
 */
export function renderMatchColumnsHtml(
  data: MatchColumns,
  opts: { renderText?: (s: string) => string } = {}
): string {
  const render = opts.renderText || escapeHtmlBasic;
  const hasThird = Boolean(data.colIII && data.colIII.length);
  const rowCount = Math.max(data.colI.length, data.colII.length, data.colIII?.length ?? 0);

  const th = `padding:4px 6px;border:1px solid #475569;font-weight:700;text-align:center;background:#f1f5f9;`;
  const labelTd = `padding:4px 6px;border:1px solid #475569;font-weight:700;text-align:center;white-space:nowrap;vertical-align:top;`;
  const contentTd = `padding:4px 8px;border:1px solid #475569;vertical-align:top;`;

  const cellHtml = (c?: MatchCell) => {
    if (!c) return "";
    const en = render(c.text || "");
    const hi = c.textHi ? `<div style="font-size:0.85em;color:#334155;">${render(c.textHi)}</div>` : "";
    return `${en}${hi}`;
  };

  const head =
    `<tr>` +
    `<th colspan="2" style="${th}">${escapeHtmlBasic(data.titleI || "Column-I")}</th>` +
    `<th colspan="2" style="${th}">${escapeHtmlBasic(data.titleII || "Column-II")}</th>` +
    (hasThird ? `<th colspan="2" style="${th}">${escapeHtmlBasic(data.titleIII || "Column-III")}</th>` : "") +
    `</tr>`;

  const rows = Array.from({ length: rowCount })
    .map((_, i) => {
      const a = data.colI[i];
      const b = data.colII[i];
      const c = hasThird ? data.colIII![i] : undefined;
      return (
        `<tr>` +
        `<td style="${labelTd}">${a?.label ? `(${escapeHtmlBasic(a.label)})` : ""}</td>` +
        `<td style="${contentTd}">${cellHtml(a)}</td>` +
        `<td style="${labelTd}">${b?.label ? `(${escapeHtmlBasic(b.label)})` : ""}</td>` +
        `<td style="${contentTd}">${cellHtml(b)}</td>` +
        (hasThird
          ? `<td style="${labelTd}">${c?.label ? `(${escapeHtmlBasic(c.label)})` : ""}</td>` +
            `<td style="${contentTd}">${cellHtml(c)}</td>`
          : "") +
        `</tr>`
      );
    })
    .join("");

  return `<table class="ap-match-table" style="width:100%;border-collapse:collapse;margin:6px 0 8px;border:1px solid #334155;font-size:0.95em;"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
}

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

/**
 * F-03/F-13: rewrite a Match-the-Following pipe-table embedded in a stem so each
 * column becomes a LABEL column + a CONTENT column (four/six markdown columns),
 * leaving surrounding text intact. Used by the markdown-based PDF engines (e.g.
 * the test export engine) so their own table renderer produces four visual
 * columns without injecting raw HTML. Returns the text unchanged when no match
 * table is present, so non-match content is never altered.
 */
export function expandMatchTableMarkdown(text: string): string {
  if (!text || !tableOf(text)) return text || "";
  const m = getMatchColumns({ statement: text });
  if (!m) return text || "";

  const hasThird = Boolean(m.colIII && m.colIII.length);
  const rowCount = Math.max(m.colI.length, m.colII.length, m.colIII?.length ?? 0);
  const esc = (s: string) => String(s ?? "").replace(/\|/g, "\\|").trim();

  const headerCells = [m.titleI || "Column-I", "", m.titleII || "Column-II", ""];
  if (hasThird) headerCells.push(m.titleIII || "Column-III", "");
  const mdLines = [
    `| ${headerCells.map(esc).join(" | ")} |`,
    `| ${headerCells.map(() => "---").join(" | ")} |`,
    ...Array.from({ length: rowCount }).map((_, i) => {
      const a = m.colI[i];
      const b = m.colII[i];
      const c = hasThird ? m.colIII![i] : undefined;
      const cells = [a?.label ? `(${a.label})` : "", a ? esc(a.text) : "", b?.label ? `(${b.label})` : "", b ? esc(b.text) : ""];
      if (hasThird) cells.push(c?.label ? `(${c.label})` : "", c ? esc(c.text) : "");
      return `| ${cells.join(" | ")} |`;
    }),
  ];

  // Replace the original pipe-table region (rows + divider) with the expanded
  // table, keeping any intro/trailing prose.
  const out: string[] = [];
  let inserted = false;
  for (const l of text.split(/\n/)) {
    const t = l.trim();
    const isDivider = t.includes("|") && /^[-|:\s]+$/.test(t);
    const isRow = t.includes("|") && t.split("|").length >= 2 && !isDivider;
    if (isRow || isDivider) {
      if (!inserted) {
        out.push(...mdLines);
        inserted = true;
      }
      continue;
    }
    out.push(l);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
