export type QuestionContentBlock =
  | { type: "text"; content: string }
  | {
      type: "table";
      headers: string[];
      rows: string[][];
      isMatchColumn: boolean;
    };

export const FONT_ENGLISH = "Times New Roman";
export const FONT_HINDI = "Kokila";

export function containsDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

export function fontForText(text: string): string {
  return containsDevanagari(text) ? FONT_HINDI : FONT_ENGLISH;
}

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  [/\\rightleftharpoons/g, " ⇌ "],
  [/\\leftrightarrow/g, " ↔ "],
  [/\\xrightarrow\{([^}]*)\}/g, " —($1)→ "],
  [/\\xleftarrow\{([^}]*)\}/g, " ←($1)— "],
  [/\\rightarrow|\\to/g, " → "],
  [/\\leftarrow/g, " ← "],
  [/\\Rightarrow/g, " ⇒ "],
  [/\\uparrow/g, "↑"],
  [/\\downarrow/g, "↓"],
  [/\\Delta/g, "Δ"],
  [/\\alpha/g, "α"],
  [/\\beta/g, "β"],
  [/\\gamma/g, "γ"],
  [/\\delta/g, "δ"],
  [/\\theta/g, "θ"],
  [/\\lambda/g, "λ"],
  [/\\mu/g, "μ"],
  [/\\nu/g, "ν"],
  [/\\pi/g, "π"],
  [/\\sigma/g, "σ"],
  [/\\tau/g, "τ"],
  [/\\omega/g, "ω"],
  [/\\Omega/g, "Ω"],
  [/\\phi/g, "φ"],
  [/\\psi/g, "ψ"],
  [/\\rho/g, "ρ"],
  [/\\eta/g, "η"],
  [/\\epsilon|\\varepsilon/g, "ε"],
  [/\\infty/g, "∞"],
  [/\\times/g, "×"],
  [/\\div/g, "÷"],
  [/\\cdot/g, "·"],
  [/\\pm/g, "±"],
  [/\\mp/g, "∓"],
  [/\\approx/g, "≈"],
  [/\\neq/g, "≠"],
  [/\\leq/g, "≤"],
  [/\\geq/g, "≥"],
  [/\\equiv/g, "≡"],
  [/\\propto/g, "∝"],
  [/\\degree|\^\\circ/g, "°"],
  [/\\sqrt\{([^}]*)\}/g, "√($1)"],
  [/\\frac\{([^}]*)\}\{([^}]*)\}/g, "($1)/($2)"],
  [/\\text\{([^}]*)\}/g, "$1"],
  [/\\mathrm\{([^}]*)\}/g, "$1"],
  [/\\mathbf\{([^}]*)\}/g, "$1"],
  [/\\ce\{([^}]*)\}/g, "$1"],
  [/\\left|\\right/g, ""],
];

export function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&rarr;/gi, "→")
    .replace(/&larr;/gi, "←")
    .replace(/&harr;/gi, "↔")
    .replace(/&deg;/gi, "°")
    .replace(/&times;/gi, "×")
    .replace(/&plusmn;/gi, "±")
    .replace(/&Delta;/g, "Δ");
}

export function normalizeLatexToText(raw: string): string {
  let out = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<p[^>]*>/gi, "")
    .replace(/<\/div>/gi, "\n")
    .replace(/<div[^>]*>/gi, "")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<\/li>/gi, "\n")
    .replace(/<sup>(.*?)<\/sup>/gi, "^{$1}")
    .replace(/<sub>(.*?)<\/sub>/gi, "_{$1}")
    .replace(/<[^>]+>/g, "");

  out = decodeHtmlEntities(out);
  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    out = out.replace(pattern, replacement);
  }
  out = out.replace(/\$\$/g, "").replace(/\$/g, "");
  out = out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return out;
}

function isMatchColumnHeader(cells: string[]): boolean {
  if (cells.length !== 2) return false;
  const joined = `${cells[0]} ${cells[1]}`.toLowerCase();
  return (
    /(column|list|match|स्तंभ|सूची)/i.test(joined) ||
    (/(^|\s)i(\s|$)/i.test(cells[0] ?? "") && /(^|\s)ii(\s|$)/i.test(cells[1] ?? ""))
  );
}

function cleanTableCellPreservingLatex(raw: string): string {
  return decodeHtmlEntities(
    raw
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<sup>(.*?)<\/sup>/gi, "^{$1}")
      .replace(/<sub>(.*?)<\/sub>/gi, "_{$1}")
      .replace(/<[^>]+>/g, "")
  ).trim();
}

function parseHtmlTableBlock(htmlTable: string): QuestionContentBlock | null {
  const rowMatches = htmlTable.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  const allRows: Array<{ cells: string[]; isHeader: boolean }> = [];
  for (const rowHtml of rowMatches) {
    const hasTh = /<th[\s>]/i.test(rowHtml);
    const cellMatches = rowHtml.match(/<(?:td|th)[^>]*>[\s\S]*?<\/(?:td|th)>/gi) ?? [];
    const cells = cellMatches.map((c) => cleanTableCellPreservingLatex(c));
    if (cells.length > 0) allRows.push({ cells, isHeader: hasTh });
  }
  if (allRows.length === 0) return null;

  const first = allRows[0]!;
  const hasExplicitHeader = first.isHeader || isMatchColumnHeader(first.cells);
  const headers = hasExplicitHeader ? first.cells : [];
  const rows = hasExplicitHeader ? allRows.slice(1).map((r) => r.cells) : allRows.map((r) => r.cells);
  const isMatchColumn =
    (headers.length === 2 && isMatchColumnHeader(headers)) ||
    (rows.length >= 2 &&
      rows.every((r) => r.length === 2) &&
      /^[A-Da-d][.)\s]/.test(rows[0]?.[0] ?? "") &&
      /^[1-4iIvV]+[.)\s]/.test(rows[0]?.[1] ?? ""));

  return { type: "table", headers, rows, isMatchColumn };
}

function parseMarkdownPipeTable(lines: string[]): QuestionContentBlock | null {
  if (lines.length < 2) return null;
  const splitRow = (line: string): string[] => {
    const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
    return trimmed.split("|").map((c) => cleanTableCellPreservingLatex(c.trim()));
  };
  const isSeparator = (line: string): boolean =>
    /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line);

  const headerCells = splitRow(lines[0]!);
  let dataStart = 1;
  if (isSeparator(lines[1]!)) {
    dataStart = 2;
  }
  const rows = lines
    .slice(dataStart)
    .filter((l) => !isSeparator(l))
    .map(splitRow)
    .filter((r) => r.some((c) => c.length > 0));

  if (rows.length === 0) return null;
  const isMatchColumn =
    isMatchColumnHeader(headerCells) ||
    (headerCells.length === 2 &&
      rows.length >= 2 &&
      /^[A-Da-d][.)\s]/.test(rows[0]?.[0] ?? "") &&
      /^[1-4iIvV]+[.)\s]/.test(rows[0]?.[1] ?? ""));

  return {
    type: "table",
    headers: headerCells,
    rows,
    isMatchColumn,
  };
}

/**
 * Splits text into ordered text and structured table/Match-the-Column blocks.
 * Supports HTML <table>, Markdown pipe tables (| A | B |), and structured
 * Column I / Column II blocks without corrupting surrounding text.
 */
export function parseQuestionBlocks(raw: string): QuestionContentBlock[] {
  if (!raw || !raw.trim()) return [];
  const blocks: QuestionContentBlock[] = [];

  // 1. First split out any HTML <table>...</table> blocks
  const htmlTableRe = /<table[\s\S]*?<\/table>/gi;
  let lastIdx = 0;
  const segments: Array<{ kind: "raw" | "htmlTable"; value: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = htmlTableRe.exec(raw)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ kind: "raw", value: raw.slice(lastIdx, match.index) });
    }
    segments.push({ kind: "htmlTable", value: match[0] });
    lastIdx = htmlTableRe.lastIndex;
  }
  if (lastIdx < raw.length) {
    segments.push({ kind: "raw", value: raw.slice(lastIdx) });
  }

  for (const seg of segments) {
    if (seg.kind === "htmlTable") {
      const tbl = parseHtmlTableBlock(seg.value);
      if (tbl) blocks.push(tbl);
      continue;
    }

    // 2. Inside non-HTML segments, detect Markdown pipe tables line-by-line
    const lines = seg.value.replace(/\r\n/g, "\n").split("\n");
    let textAcc: string[] = [];
    let i = 0;

    const flushText = () => {
      const joined = textAcc.join("\n").trim();
      if (joined) blocks.push({ type: "text", content: joined });
      textAcc = [];
    };

    while (i < lines.length) {
      const line = lines[i]!;
      const looksLikePipeRow = /^\s*\|.+\|\s*$/.test(line);
      if (looksLikePipeRow) {
        const tableLines: string[] = [];
        while (i < lines.length && /^\s*\|.+\|\s*$/.test(lines[i]!)) {
          tableLines.push(lines[i]!);
          i++;
        }
        const parsed = parseMarkdownPipeTable(tableLines);
        if (parsed) {
          flushText();
          blocks.push(parsed);
          continue;
        }
        textAcc.push(...tableLines);
        continue;
      }
      textAcc.push(line);
      i++;
    }
    flushText();
  }

  return blocks;
}
