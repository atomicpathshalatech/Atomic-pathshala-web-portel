import "server-only";
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Math as WordMath,
  MathDenominator,
  MathFraction,
  MathNumerator,
  MathRadical,
  MathRun,
  MathSubScript,
  MathSubSuperScript,
  MathSuperScript,
  Packer,
  PageBreak,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type MathComponent,
  type ParagraphChild,
} from "docx";
import type { FormattedExportTest } from "@/lib/pdf/test-export-engine";

export interface DppDocxMeta {
  name: string;
  subject?: string | null;
  className?: string | null;
  exam?: string | null;
  chapter?: string | null;
  teacher?: string | null;
}

const BILINGUAL_FONT = {
  ascii: "Times New Roman",
  hAnsi: "Times New Roman",
  cs: "Kokila",
  eastAsia: "Kokila",
} as const;

const CELL_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  left: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
  right: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" },
} as const;

const LATEX_SYMBOLS: Record<string, string> = {
  longrightarrow: " ⟶ ",
  rightarrow: " → ",
  to: " → ",
  rightleftharpoons: " ⇌ ",
  Rightarrow: " ⇒ ",
  Leftarrow: " ⇐ ",
  leftrightarrow: " ↔ ",
  propto: " ∝ ",
  infty: "∞",
  Delta: "Δ",
  delta: "δ",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  theta: "θ",
  lambda: "λ",
  mu: "μ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  omega: "ω",
  phi: "φ",
  epsilon: "ε",
  eta: "η",
  nu: "ν",
  tau: "τ",
  cdot: "·",
  times: " × ",
  div: " ÷ ",
  pm: "±",
  mp: "∓",
  le: " ≤ ",
  leq: " ≤ ",
  ge: " ≥ ",
  geq: " ≥ ",
  neq: " ≠ ",
  approx: " ≈ ",
  equiv: " ≡ ",
  sim: " ~ ",
  circ: "°",
  degree: "°",
  uparrow: "↑",
  downarrow: "↓",
  ln: "ln",
  log: "log",
  sin: "sin",
  cos: "cos",
  tan: "tan",
  exp: "exp",
};

function readBraceGroup(s: string, startIdx: number): { value: string; nextIdx: number } {
  let i = startIdx;
  while (i < s.length && s[i] === " ") i++;
  if (i >= s.length) return { value: "", nextIdx: i };
  if (s[i] !== "{") {
    return { value: s[i]!, nextIdx: i + 1 };
  }
  let depth = 0;
  const begin = i + 1;
  for (; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}") {
      depth--;
      if (depth === 0) {
        return { value: s.slice(begin, i), nextIdx: i + 1 };
      }
    }
  }
  return { value: s.slice(begin), nextIdx: s.length };
}

function convertChemFormulaToMathNodes(ce: string): MathComponent[] {
  const nodes: MathComponent[] = [];
  let i = 0;
  while (i < ce.length) {
    // Match element/group followed by digits (e.g. NH3, SO4, H2O)
    const ch = ce[i]!;
    if (ch === "^" || ch === "_") {
      const isSup = ch === "^";
      const grp = readBraceGroup(ce, i + 1);
      const prev = nodes.pop() ?? new MathRun("");
      nodes.push(
        isSup
          ? new MathSuperScript({ children: [prev], superScript: [new MathRun(grp.value)] })
          : new MathSubScript({ children: [prev], subScript: [new MathRun(grp.value)] })
      );
      i = grp.nextIdx;
      continue;
    }
    if (/[0-9]/.test(ch) && i > 0 && /[A-Za-z)\]]/.test(ce[i - 1]!)) {
      let j = i;
      while (j < ce.length && /[0-9]/.test(ce[j]!)) j++;
      const prev = nodes.pop() ?? new MathRun("");
      nodes.push(new MathSubScript({ children: [prev], subScript: [new MathRun(ce.slice(i, j))] }));
      i = j;
      continue;
    }
    if ((ch === "+" || ch === "-") && i > 0 && /[A-Za-z0-9)\]]/.test(ce[i - 1]!) && (i + 1 >= ce.length || ce[i + 1] === " ")) {
      const prev = nodes.pop() ?? new MathRun("");
      nodes.push(new MathSuperScript({ children: [prev], superScript: [new MathRun(ch)] }));
      i++;
      continue;
    }
    if (ce.slice(i).startsWith("->")) {
      nodes.push(new MathRun(" → "));
      i += 2;
      continue;
    }
    if (ce.slice(i).startsWith("<=>")) {
      nodes.push(new MathRun(" ⇌ "));
      i += 3;
      continue;
    }
    nodes.push(new MathRun(ch));
    i++;
  }
  return nodes;
}

/**
 * Recursive-descent LaTeX -> native Word OMML (`MathComponent[]`) parser.
 * Produces real editable Word equations (fractions, radicals, sub/superscripts).
 */
export function parseLatexToMathNodes(latex: string): MathComponent[] {
  const s = latex
    .replace(/\\left\s*([(\[{|])/g, "$1")
    .replace(/\\right\s*([)\]}|])/g, "$1")
    .replace(/\\left\s*\./g, "")
    .replace(/\\right\s*\./g, "")
    .replace(/\\[,;!]/g, " ");

  const nodes: MathComponent[] = [];
  let i = 0;

  const flushAtomWithScripts = (atom: MathComponent) => {
    let sup: MathComponent[] | null = null;
    let sub: MathComponent[] | null = null;

    while (i < s.length) {
      while (i < s.length && s[i] === " ") i++;
      if (s[i] === "^" && !sup) {
        const grp = readBraceGroup(s, i + 1);
        sup = parseLatexToMathNodes(grp.value);
        i = grp.nextIdx;
      } else if (s[i] === "_" && !sub) {
        const grp = readBraceGroup(s, i + 1);
        sub = parseLatexToMathNodes(grp.value);
        i = grp.nextIdx;
      } else {
        break;
      }
    }

    if (sup && sub) {
      nodes.push(
        new MathSubSuperScript({
          children: [atom],
          subScript: sub,
          superScript: sup,
        })
      );
    } else if (sup) {
      nodes.push(new MathSuperScript({ children: [atom], superScript: sup }));
    } else if (sub) {
      nodes.push(new MathSubScript({ children: [atom], subScript: sub }));
    } else {
      nodes.push(atom);
    }
  };

  while (i < s.length) {
    const ch = s[i]!;

    if (ch === "\\") {
      const cmdMatch = s.slice(i + 1).match(/^([a-zA-Z]+)/);
      if (!cmdMatch) {
        const esc = s[i + 1] ?? "";
        i += 2;
        flushAtomWithScripts(new MathRun(esc));
        continue;
      }
      const cmd = cmdMatch[1]!;
      i += 1 + cmd.length;

      if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
        const numGrp = readBraceGroup(s, i);
        const denGrp = readBraceGroup(s, numGrp.nextIdx);
        i = denGrp.nextIdx;
        flushAtomWithScripts(
          new MathFraction({
            numerator: [new MathNumerator(parseLatexToMathNodes(numGrp.value))],
            denominator: [new MathDenominator(parseLatexToMathNodes(denGrp.value))],
          })
        );
        continue;
      }

      if (cmd === "sqrt") {
        let deg: MathComponent[] | undefined;
        if (s[i] === "[") {
          const close = s.indexOf("]", i + 1);
          if (close !== -1) {
            deg = parseLatexToMathNodes(s.slice(i + 1, close));
            i = close + 1;
          }
        }
        const radGrp = readBraceGroup(s, i);
        i = radGrp.nextIdx;
        flushAtomWithScripts(
          new MathRadical({
            children: parseLatexToMathNodes(radGrp.value),
            ...(deg ? { degree: deg } : {}),
          })
        );
        continue;
      }

      if (cmd === "text" || cmd === "mathrm" || cmd === "mathbf" || cmd === "mathit" || cmd === "textbf") {
        const txtGrp = readBraceGroup(s, i);
        i = txtGrp.nextIdx;
        flushAtomWithScripts(new MathRun(txtGrp.value));
        continue;
      }

      if (cmd === "ce") {
        const ceGrp = readBraceGroup(s, i);
        i = ceGrp.nextIdx;
        const ceNodes = convertChemFormulaToMathNodes(ceGrp.value);
        nodes.push(...ceNodes);
        continue;
      }

      if (cmd === "xrightarrow") {
        if (s[i] === "[") {
          const close = s.indexOf("]", i + 1);
          if (close !== -1) i = close + 1;
        }
        const lblGrp = readBraceGroup(s, i);
        i = lblGrp.nextIdx;
        const lbl = lblGrp.value.replace(/\\text\{([^{}]*)\}/g, "$1").trim();
        nodes.push(new MathRun(lbl ? ` —(${lbl})→ ` : " → "));
        continue;
      }

      if (cmd in LATEX_SYMBOLS) {
        flushAtomWithScripts(new MathRun(LATEX_SYMBOLS[cmd]!));
        continue;
      }

      flushAtomWithScripts(new MathRun(cmd));
      continue;
    }

    if (ch === "{") {
      const grp = readBraceGroup(s, i);
      i = grp.nextIdx;
      const inner = parseLatexToMathNodes(grp.value);
      if (inner.length === 1) {
        flushAtomWithScripts(inner[0]!);
      } else {
        nodes.push(...inner);
      }
      continue;
    }

    if (ch === "^" || ch === "_") {
      const isSup = ch === "^";
      const grp = readBraceGroup(s, i + 1);
      i = grp.nextIdx;
      const prev = nodes.pop() ?? new MathRun("");
      const scriptNodes = parseLatexToMathNodes(grp.value);
      nodes.push(
        isSup
          ? new MathSuperScript({ children: [prev], superScript: scriptNodes })
          : new MathSubScript({ children: [prev], subScript: scriptNodes })
      );
      continue;
    }

    // Group contiguous non-special characters if no immediate script follows single char
    if (ch === " ") {
      nodes.push(new MathRun(" "));
      i++;
      continue;
    }

    // Read single token (variable, bracket, or number) so ^ / _ attaches accurately to the right base
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j]!)) j++;
      const numStr = s.slice(i, j);
      i = j;
      flushAtomWithScripts(new MathRun(numStr));
      continue;
    }

    i++;
    flushAtomWithScripts(new MathRun(ch));
  }

  return nodes.length > 0 ? nodes : [new MathRun(latex)];
}

/**
 * Splits prose + LaTeX ($...$, $$...$$, \(...\), \[...\]) into ParagraphChild[]
 * containing TextRuns (with Times New Roman + Kokila Complex Script) and native WordMath equations.
 */
function textToParagraphChildren(
  raw: string,
  opts: { size?: number; bold?: boolean; color?: string } = {}
): ParagraphChild[] {
  const { size = 21, bold = false, color = "111827" } = opts;
  const children: ParagraphChild[] = [];
  const normalized = String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, expr) => `$$${expr}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, expr) => `$${expr}$`);

  // Match $$...$$ or $...$
  const mathRe = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  let last = 0;
  let m: RegExpExecArray | null;

  const pushPlain = (segment: string) => {
    if (!segment) return;
    const boldParts = segment.split(/(\*\*[^*]+\*\*)/g);
    for (const bp of boldParts) {
      if (!bp) continue;
      if (bp.startsWith("**") && bp.endsWith("**") && bp.length > 4) {
        children.push(
          new TextRun({
            text: bp.slice(2, -2),
            font: BILINGUAL_FONT,
            size,
            bold: true,
            color,
          })
        );
      } else {
        children.push(
          new TextRun({
            text: bp,
            font: BILINGUAL_FONT,
            size,
            bold,
            color,
          })
        );
      }
    }
  };

  while ((m = mathRe.exec(normalized)) !== null) {
    if (m.index > last) {
      pushPlain(normalized.slice(last, m.index));
    }
    const token = m[0];
    const expr = token.startsWith("$$") ? token.slice(2, -2).trim() : token.slice(1, -1).trim();
    if (expr) {
      try {
        const mathNodes = parseLatexToMathNodes(expr);
        children.push(new WordMath({ children: mathNodes }));
      } catch {
        pushPlain(expr);
      }
    }
    last = m.index + token.length;
  }

  if (last < normalized.length) {
    pushPlain(normalized.slice(last));
  }

  return children;
}

const imageCache = new Map<string, { buffer: Buffer; type: "png" | "jpg"; width: number; height: number }>();

async function fetchImageForDocx(url: string) {
  if (imageCache.has(url)) return imageCache.get(url)!;
  try {
    // Bound each image download so one slow/dead URL can't stall the whole
    // export past the serverless time limit.
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    let width = 220;
    let height = 160;
    let type: "png" | "jpg" = "png";

    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      type = "png";
      width = buf.readUInt32BE(16);
      height = buf.readUInt32BE(20);
    } else if (buf[0] === 0xff && buf[1] === 0xd8) {
      type = "jpg";
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] === 0xff && (buf[i + 1] === 0xc0 || buf[i + 1] === 0xc2)) {
          height = buf.readUInt16BE(i + 5);
          width = buf.readUInt16BE(i + 7);
          break;
        }
        if (buf[i] === 0xff && buf[i + 1] !== 0xff) {
          const len = buf.readUInt16BE(i + 2);
          i += 2 + len;
        } else {
          i++;
        }
      }
    }

    const maxW = 240;
    const scale = width > maxW ? maxW / width : 1;
    const out = {
      buffer: buf,
      type,
      width: Math.max(60, Math.round(width * scale)),
      height: Math.max(40, Math.round(height * scale)),
    };
    imageCache.set(url, out);
    return out;
  } catch {
    return null;
  }
}

const MARKDOWN_IMG_RE = /!\[[^\]]*\]\((https?:\/\/[^)]+)\)/g;

/** Every image URL the export will embed: question/solution/option markdown + diagram imageUrl. */
function collectImageUrls(testData: FormattedExportTest): string[] {
  const urls = new Set<string>();
  const scanText = (t?: string | null) => {
    if (!t) return;
    for (const m of String(t).matchAll(MARKDOWN_IMG_RE)) urls.add(m[1]!);
  };
  for (const q of testData.allQuestions) {
    if (q.imageUrl) urls.add(q.imageUrl);
    scanText(q.statementEn);
    scanText(q.statementHi);
    scanText(q.solutionEn);
    scanText(q.solutionHi);
    for (const opt of q.options) {
      scanText(opt.textEn);
      scanText(opt.textHi);
    }
  }
  return [...urls];
}

/**
 * Download every image up front with bounded concurrency so they land in
 * `imageCache` before the (sequential) document build reads them. Turns dozens
 * of serial network round-trips into a handful of parallel batches — the main
 * reason a large DPP's Word export used to exceed the serverless time limit.
 */
async function prewarmImages(testData: FormattedExportTest, concurrency = 8): Promise<void> {
  const urls = collectImageUrls(testData).filter((u) => !imageCache.has(u));
  for (let i = 0; i < urls.length; i += concurrency) {
    await Promise.all(urls.slice(i, i + concurrency).map((u) => fetchImageForDocx(u)));
  }
}

function parseMarkdownTable(lines: string[]) {
  const rows = lines
    .filter((l) => !/^\s*\|?\s*:?-{2,}/.test(l.replace(/\|/g, " ").trim()))
    .map((l) =>
      l
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim())
    );
  if (rows.length === 0) return null;
  const colCount = Math.max(...rows.map((r) => r.length));
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: rows.map((r, rIdx) => {
      const cells: TableCell[] = [];
      for (let c = 0; c < colCount; c++) {
        cells.push(
          new TableCell({
            borders: CELL_BORDERS,
            shading: rIdx === 0 ? { fill: "F1F5F9", type: ShadingType.CLEAR } : undefined,
            children: [
              new Paragraph({
                spacing: { before: 40, after: 40 },
                children: textToParagraphChildren(r[c] ?? "", { size: 19, bold: rIdx === 0 }),
              }),
            ],
          })
        );
      }
      return new TableRow({ children: cells });
    }),
  });
}

async function renderRichBlocks(
  text: string,
  opts: { size?: number; prefixRuns?: ParagraphChild[] } = {}
): Promise<(Paragraph | Table)[]> {
  const { size = 21, prefixRuns = [] } = opts;
  const blocks: (Paragraph | Table)[] = [];
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  let usedPrefix = false;

  while (i < lines.length) {
    const line = lines[i]!;
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}/.test(lines[i + 1]!.replace(/\|/g, "|").trim().replace(/^\|/, ""))
    ) {
      const tblLines = [line];
      i++;
      while (i < lines.length && lines[i]!.includes("|")) {
        tblLines.push(lines[i]!);
        i++;
      }
      const tbl = parseMarkdownTable(tblLines);
      if (tbl) blocks.push(tbl);
      continue;
    }

    const imgMatch = line.match(/!\[[^\]]*\]\((https?:\/\/[^)]+)\)/);
    if (imgMatch) {
      const before = line.slice(0, imgMatch.index).trim();
      const after = line.slice((imgMatch.index ?? 0) + imgMatch[0].length).trim();
      const imgData = await fetchImageForDocx(imgMatch[1]!);
      const pChildren: ParagraphChild[] = [];
      if (!usedPrefix && prefixRuns.length) {
        pChildren.push(...prefixRuns);
        usedPrefix = true;
      }
      if (before) pChildren.push(...textToParagraphChildren(before + " ", { size }));
      if (imgData) {
        pChildren.push(
          new ImageRun({
            data: imgData.buffer,
            type: imgData.type,
            transformation: { width: imgData.width, height: imgData.height },
          })
        );
      } else {
        pChildren.push(new TextRun({ text: `[Image: ${imgMatch[1]}]`, font: BILINGUAL_FONT, size: 18, color: "64748B" }));
      }
      if (after) pChildren.push(...textToParagraphChildren(" " + after, { size }));
      blocks.push(new Paragraph({ spacing: { before: 40, after: 60 }, children: pChildren }));
      i++;
      continue;
    }

    if (line.trim() === "") {
      i++;
      continue;
    }

    const pChildren: ParagraphChild[] = [];
    if (!usedPrefix && prefixRuns.length) {
      pChildren.push(...prefixRuns);
      usedPrefix = true;
    }
    pChildren.push(...textToParagraphChildren(line, { size }));
    blocks.push(new Paragraph({ spacing: { before: 30, after: 50, line: 276 }, children: pChildren }));
    i++;
  }

  if (blocks.length === 0 && prefixRuns.length) {
    blocks.push(new Paragraph({ children: prefixRuns }));
  }
  return blocks;
}

export async function buildDppDocxBuffer(
  testData: FormattedExportTest,
  meta: DppDocxMeta
): Promise<Buffer> {
  // Fetch all embedded images in parallel first; the build below then reads
  // them from cache instead of making dozens of serial network calls.
  await prewarmImages(testData);

  const children: (Paragraph | Table)[] = [];

  // Header
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 60 },
      children: [
        new TextRun({ text: "ATOMIC ", bold: true, size: 40, color: "0F172A", font: BILINGUAL_FONT }),
        new TextRun({ text: "PATHSHALA", bold: true, size: 40, color: "EA580C", font: BILINGUAL_FONT }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `LEARN · EXPLORE · EXCEL — ${meta.name.toUpperCase()}`,
          bold: true,
          size: 20,
          color: "475569",
          font: BILINGUAL_FONT,
        }),
      ],
    })
  );

  // Metadata table
  const metaRows: [string, string][] = [
    ["Chapter / DPP", meta.chapter || meta.name],
    ["Subject", meta.subject || "General"],
    ["Class / Exam", `${meta.className || "—"} · ${meta.exam || "NEET"}`],
    ["Faculty", meta.teacher || "Atomic Pathshala Faculty"],
    [
      "Total Questions",
      `${testData.totalQuestions} Questions (${testData.durationMin} min · +${testData.correctMarks} / ${testData.incorrectMarks})`,
    ],
  ];
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: metaRows.map(
        ([k, v]) =>
          new TableRow({
            children: [
              new TableCell({
                width: { size: 32, type: WidthType.PERCENTAGE },
                borders: CELL_BORDERS,
                shading: { fill: "FFF7ED", type: ShadingType.CLEAR },
                children: [
                  new Paragraph({
                    spacing: { before: 50, after: 50 },
                    children: [new TextRun({ text: k, bold: true, size: 20, font: BILINGUAL_FONT, color: "9A3412" })],
                  }),
                ],
              }),
              new TableCell({
                width: { size: 68, type: WidthType.PERCENTAGE },
                borders: CELL_BORDERS,
                children: [
                  new Paragraph({
                    spacing: { before: 50, after: 50 },
                    children: [new TextRun({ text: v, bold: true, size: 20, font: BILINGUAL_FONT, color: "0F172A" })],
                  }),
                ],
              }),
            ],
          })
      ),
    }),
    new Paragraph({
      spacing: { before: 260, after: 120 },
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({
          text: "SECTION 1: QUESTION PAPER (HINDI + ENGLISH)",
          bold: true,
          size: 26,
          color: "0F172A",
          font: BILINGUAL_FONT,
        }),
      ],
    })
  );

  // Section 1: Questions
  for (const q of testData.allQuestions) {
    children.push(
      new Paragraph({
        spacing: { before: 180, after: 60 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "CBD5E1" } },
        children: [
          new TextRun({ text: `Question ${q.number}`, bold: true, size: 23, color: "EA580C", font: BILINGUAL_FONT }),
        ],
      })
    );

    if (q.statementHi && q.statementHi.trim() !== q.statementEn.trim()) {
      children.push(
        ...(await renderRichBlocks(q.statementHi, {
          size: 21,
          prefixRuns: [new TextRun({ text: `${q.number}. `, bold: true, size: 21, font: BILINGUAL_FONT })],
        }))
      );
    }
    children.push(
      ...(await renderRichBlocks(q.statementEn, {
        size: 21,
        prefixRuns: [new TextRun({ text: `${q.number}. `, bold: true, size: 21, font: BILINGUAL_FONT })],
      }))
    );

    if (q.imageUrl) {
      const imgData = await fetchImageForDocx(q.imageUrl);
      if (imgData) {
        children.push(
          new Paragraph({
            spacing: { before: 40, after: 60 },
            children: [
              new ImageRun({
                data: imgData.buffer,
                type: imgData.type,
                transformation: { width: imgData.width, height: imgData.height },
              }),
            ],
          })
        );
      }
    }

    for (const opt of q.options) {
      if (opt.textHi.trim() === opt.textEn.trim()) {
        children.push(
          ...(await renderRichBlocks(opt.textEn, {
            size: 20,
            prefixRuns: [new TextRun({ text: `   ${opt.label} `, bold: true, size: 20, font: BILINGUAL_FONT })],
          }))
        );
      } else {
        children.push(
          ...(await renderRichBlocks(opt.textHi, {
            size: 20,
            prefixRuns: [new TextRun({ text: `   ${opt.label} `, bold: true, size: 20, font: BILINGUAL_FONT })],
          })),
          ...(await renderRichBlocks(opt.textEn, {
            size: 20,
            prefixRuns: [new TextRun({ text: `   ${opt.label} `, bold: true, size: 20, font: BILINGUAL_FONT })],
          }))
        );
      }
    }
  }

  // Section 2: Answer Key
  children.push(
    new Paragraph({ children: [new PageBreak()] }),
    new Paragraph({
      spacing: { before: 120, after: 120 },
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({
          text: "SECTION 2: ANSWER KEY / उत्तर कुंजी",
          bold: true,
          size: 26,
          color: "0F172A",
          font: BILINGUAL_FONT,
        }),
      ],
    })
  );

  const akRows: TableRow[] = [];
  const PER_ROW = 10;
  for (let i = 0; i < testData.allQuestions.length; i += PER_ROW) {
    const chunk = testData.allQuestions.slice(i, i + PER_ROW);
    akRows.push(
      new TableRow({
        children: [
          new TableCell({
            borders: CELL_BORDERS,
            shading: { fill: "F1F5F9", type: ShadingType.CLEAR },
            children: [
              new Paragraph({ children: [new TextRun({ text: "Q. No.", bold: true, size: 19, font: BILINGUAL_FONT })] }),
            ],
          }),
          ...chunk.map(
            (q) =>
              new TableCell({
                borders: CELL_BORDERS,
                shading: { fill: "F1F5F9", type: ShadingType.CLEAR },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: String(q.number), bold: true, size: 19, font: BILINGUAL_FONT })],
                  }),
                ],
              })
          ),
        ],
      }),
      new TableRow({
        children: [
          new TableCell({
            borders: CELL_BORDERS,
            children: [
              new Paragraph({ children: [new TextRun({ text: "Ans.", bold: true, size: 19, font: BILINGUAL_FONT })] }),
            ],
          }),
          ...chunk.map(
            (q) =>
              new TableCell({
                borders: CELL_BORDERS,
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                      new TextRun({
                        text: `(${q.correctOptionKey})`,
                        bold: true,
                        size: 19,
                        color: "15803D",
                        font: BILINGUAL_FONT,
                      }),
                    ],
                  }),
                ],
              })
          ),
        ],
      })
    );
  }
  children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: akRows }));

  // Section 3: Solutions
  children.push(
    new Paragraph({
      spacing: { before: 260, after: 120 },
      heading: HeadingLevel.HEADING_1,
      children: [
        new TextRun({
          text: "SECTION 3: DETAILED SOLUTIONS (HINDI + ENGLISH)",
          bold: true,
          size: 26,
          color: "0F172A",
          font: BILINGUAL_FONT,
        }),
      ],
    })
  );

  for (const q of testData.allQuestions) {
    children.push(
      new Paragraph({
        spacing: { before: 160, after: 40 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" } },
        children: [
          new TextRun({ text: `Q${q.number}. `, bold: true, size: 22, color: "0F172A", font: BILINGUAL_FONT }),
          new TextRun({
            text: `Correct Answer: (${q.correctOptionKey})`,
            bold: true,
            size: 21,
            color: "15803D",
            font: BILINGUAL_FONT,
          }),
        ],
      })
    );

    if (q.solutionHi && q.solutionHi.trim() !== q.solutionEn.trim()) {
      children.push(
        ...(await renderRichBlocks(q.solutionHi, {
          size: 20,
          prefixRuns: [
            new TextRun({ text: "हल (Hindi): ", bold: true, size: 20, color: "9A3412", font: BILINGUAL_FONT }),
          ],
        }))
      );
    }
    children.push(
      ...(await renderRichBlocks(q.solutionEn, {
        size: 20,
        prefixRuns: [
          new TextRun({ text: "Sol. (English): ", bold: true, size: 20, color: "1D4ED8", font: BILINGUAL_FONT }),
        ],
      }))
    );
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: { margin: { top: 720, right: 720, bottom: 720, left: 720 } },
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
