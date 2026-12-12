import "server-only";
import path from "node:path";
import { existsSync } from "node:fs";
import { createCanvas, loadImage, GlobalFonts, type Canvas } from "@napi-rs/canvas";
import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";

/**
 * Server-side LaTeX → PNG renderer for the PPT exporter.
 *
 * The slide deck is raster-first for complex maths: expressions that the
 * Unicode converter cannot represent (integrals, matrices, stacked chemistry,
 * big fractions, vectors/accents) are rendered to a transparent PNG by MathJax
 * (TeX → SVG) and rasterized with @napi-rs/canvas, then dropped onto the slide
 * as an image so they look exactly as in a textbook. Simple text keeps using
 * native PowerPoint text; see ppt-render.ts for where the two meet.
 */

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

const texInput = new TeX({ packages: AllPackages });
// fontCache "none" => every SVG is self-contained (glyph paths inlined), which
// is what the standalone rasterizer needs; "local" would emit <use> refs to a
// <defs> cache the image loader may not resolve.
const svgOutput = new SVG({ fontCache: "none" });
const mjDoc = mathjax.document("", { InputJax: texInput, OutputJax: svgOutput });

export interface LatexImage {
  /** Rendered pixel size. */
  widthPx: number;
  heightPx: number;
  /** Distance from the top of the image down to the maths baseline (px). */
  baselinePx: number;
}
export interface LatexPng extends LatexImage {
  /** PNG as a data URL, ready for pptxgenjs addImage({ data }). */
  dataUrl: string;
}
interface LatexCanvas extends LatexImage {
  canvas: Canvas;
}

export interface LatexPngOptions {
  /** Target cap/ascender size in px (roughly matches slide text of this size). */
  fontSizePx?: number;
  /** Glyph colour, 6-hex no "#". Default white for the dark slide background. */
  colorHex?: string;
  /** Display (block) vs inline style. */
  display?: boolean;
}

/** How many device px one MathJax "ex" unit maps to, per px of target font. */
const EX_PER_PX = 0.86;

const FONT_LATIN = "Liberation Sans";
const FONT_DEVANAGARI = "Noto Sans Devanagari";

let fontsReady = false;
/** Register bundled fonts once. The server has no system fonts, so composite
 * text (both Latin and Hindi) needs these explicitly registered. */
function ensureFonts(): void {
  if (fontsReady) return;
  fontsReady = true;
  // Latin: Liberation Sans shipped with pdf.js (already a dependency).
  const latinDir = path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts");
  for (const f of ["LiberationSans-Regular.ttf", "LiberationSans-Bold.ttf"]) {
    const p = path.join(latinDir, f);
    if (existsSync(p)) GlobalFonts.registerFromPath(p, FONT_LATIN);
  }
  // Devanagari: bundled Noto Sans Devanagari (for Hindi question text).
  const dev = path.join(process.cwd(), "src", "lib", "questions", "fonts", "NotoSansDevanagari-Regular.ttf");
  if (existsSync(dev)) GlobalFonts.registerFromPath(dev, FONT_DEVANAGARI);
}

function hasDevanagari(text: string): boolean {
  return /[ऀ-ॿ]/.test(text);
}
/** Pick a font family that can draw the given word. */
function fontFamilyFor(text: string): string {
  return hasDevanagari(text) ? FONT_DEVANAGARI : FONT_LATIN;
}

function num(re: RegExp, s: string, d: number): number {
  const m = s.match(re);
  return m && m[1] ? Number(m[1]) : d;
}

/** Render one LaTeX expression (no surrounding $) to an in-memory canvas. */
async function renderLatexToCanvas(
  latex: string,
  options: LatexPngOptions = {}
): Promise<LatexCanvas | null> {
  const fontSizePx = options.fontSizePx ?? 20;
  const colorHex = (options.colorHex ?? "FFFFFF").replace(/^#/, "");
  const display = options.display ?? false;

  const expr = latex.trim();
  if (!expr) return null;

  try {
    const node = mjDoc.convert(expr, { display });
    let svg = adaptor.outerHTML(node);
    const svgMatch = svg.match(/<svg[\s\S]*<\/svg>/i);
    if (!svgMatch) return null;
    svg = svgMatch[0];

    const widthEx = num(/width="([\d.]+)ex"/, svg, 0);
    const heightEx = num(/height="([\d.]+)ex"/, svg, 0);
    const vAlignEx = num(/vertical-align:\s*(-?[\d.]+)ex/, svg, 0);
    if (!widthEx || !heightEx) return null;

    const scale = fontSizePx * EX_PER_PX;
    const widthPx = Math.max(1, Math.ceil(widthEx * scale));
    const heightPx = Math.max(1, Math.ceil(heightEx * scale));
    const depthPx = Math.abs(vAlignEx) * scale;
    const baselinePx = heightPx - depthPx;

    svg = svg
      .replace(/width="[\d.]+ex"/, `width="${widthPx}"`)
      .replace(/height="[\d.]+ex"/, `height="${heightPx}"`)
      .replace(/currentColor/g, `#${colorHex}`);
    if (!/<svg[^>]*\bcolor=/.test(svg)) {
      svg = svg.replace(/<svg /, `<svg color="#${colorHex}" `);
    }

    const img = await loadImage(Buffer.from(svg));
    const canvas = createCanvas(widthPx, heightPx);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, widthPx, heightPx);
    return { canvas, widthPx, heightPx, baselinePx };
  } catch {
    return null;
  }
}

/**
 * Render a single LaTeX expression (no surrounding $) to a PNG data URL.
 * Returns null if it cannot be rendered, so the caller can fall back to text.
 */
export async function renderLatexToPng(
  latex: string,
  options: LatexPngOptions = {}
): Promise<LatexPng | null> {
  const r = await renderLatexToCanvas(latex, options);
  if (!r) return null;
  return {
    dataUrl: r.canvas.toDataURL("image/png"),
    widthPx: r.widthPx,
    heightPx: r.heightPx,
    baselinePx: r.baselinePx,
  };
}

// --- Rich text (text + inline maths) composite renderer -------------------

/** LaTeX commands the Unicode converter cannot represent — these force the
 * whole text block to be rendered as an image for textbook fidelity. */
// Use a non-letter lookahead instead of \b: \b fails after a command when the
// next char is "_" (e.g. "\int_0"), since "_" counts as a word char.
const COMPLEX_LATEX =
  /\\(begin|frac|dfrac|tfrac|sqrt|int|iint|oint|sum|prod|lim|overset|underset|substack|binom|matrix|pmatrix|bmatrix|vmatrix|cases|array|vec|overrightarrow|hat|bar|overline|underline|partial|nabla|boxed)(?![a-zA-Z])/;

/** True if the text has maths the Unicode path would mangle (so we image it). */
export function hasComplexMath(text: string | null | undefined): boolean {
  if (!text) return false;
  return COMPLEX_LATEX.test(text);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/** Strip HTML to plain text, keeping line breaks. */
function cleanTextSegment(s: string): string {
  return decodeEntities(
    s
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>|<\/div>|<\/li>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<[^>]+>/g, "")
  );
}

type Piece =
  | { kind: "word"; text: string; w: number; ascent: number; descent: number; font: string }
  | { kind: "space"; w: number }
  | { kind: "break" }
  | { kind: "math"; canvas: Canvas; w: number; ascent: number; descent: number };

/**
 * Render a block of text that may contain inline `$...$` maths into one PNG,
 * wrapping at maxWidthPx. Latin words use Liberation Sans and Devanagari words
 * Noto Sans Devanagari (both registered from bundled files, since the server has
 * no system fonts). Returns null if nothing renders, so the caller can fall back.
 */
export async function renderRichTextToPng(
  raw: string,
  opts: { maxWidthPx: number; fontSizePx: number; colorHex?: string }
): Promise<LatexPng | null> {
  ensureFonts();
  const colorHex = (opts.colorHex ?? "FFFFFF").replace(/^#/, "");
  const fontPx = opts.fontSizePx;
  const maxW = Math.max(60, Math.floor(opts.maxWidthPx));

  const fontStr = (fam: string) => `${fontPx}px "${fam}"`;
  // Measuring context.
  const probe = createCanvas(10, 10);
  const pctx = probe.getContext("2d");
  pctx.font = fontStr(FONT_LATIN);
  const spaceW = pctx.measureText(" ").width || fontPx * 0.3;
  const textAscent = fontPx * 0.8;
  const textDescent = fontPx * 0.25;

  // 1) Split into text / maths segments on $...$ (and $$...$$).
  const segments: Array<{ type: "text" | "math"; value: string; display: boolean }> = [];
  const re = /\$\$([\s\S]+?)\$\$|\$([^$]+?)\$/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m.index > last) segments.push({ type: "text", value: raw.slice(last, m.index), display: false });
    const disp = m[1] !== undefined;
    segments.push({ type: "math", value: (m[1] ?? m[2] ?? "").trim(), display: disp });
    last = re.lastIndex;
  }
  if (last < raw.length) segments.push({ type: "text", value: raw.slice(last), display: false });

  // 2) Flatten into layout pieces.
  const pieces: Piece[] = [];
  for (const seg of segments) {
    if (seg.type === "math") {
      // Maths cap-height runs larger than text at the same px; scale down to match.
      const mc = await renderLatexToCanvas(seg.value, { fontSizePx: Math.round(fontPx * 0.82), colorHex, display: seg.display });
      if (mc) {
        pieces.push({ kind: "math", canvas: mc.canvas, w: mc.widthPx, ascent: mc.baselinePx, descent: mc.heightPx - mc.baselinePx });
      } else {
        // Could not render maths — drop the raw command in as text.
        const t = cleanTextSegment(seg.value);
        pushWords(t);
      }
    } else {
      pushWords(cleanTextSegment(seg.value));
    }
  }

  function pushWords(text: string) {
    const lines = text.split(/\n/);
    lines.forEach((line, li) => {
      if (li > 0) pieces.push({ kind: "break" });
      const parts = line.split(/(\s+)/);
      for (const p of parts) {
        if (p === "") continue;
        if (/^\s+$/.test(p)) {
          pieces.push({ kind: "space", w: spaceW * p.length });
        } else {
          const fam = fontFamilyFor(p);
          pctx.font = fontStr(fam);
          pieces.push({ kind: "word", text: p, w: pctx.measureText(p).width, ascent: textAscent, descent: textDescent, font: fam });
        }
      }
    });
  }

  if (pieces.length === 0) return null;

  // 3) Line-break into rows.
  type Row = { items: Piece[]; ascent: number; descent: number; width: number };
  const rows: Row[] = [];
  let cur: Row = { items: [], ascent: 0, descent: 0, width: 0 };
  const pushRow = () => {
    // Trim trailing space.
    while (cur.items.length && cur.items[cur.items.length - 1]!.kind === "space") {
      const sp = cur.items.pop()! as Extract<Piece, { kind: "space" }>;
      cur.width -= sp.w;
    }
    rows.push(cur);
    cur = { items: [], ascent: 0, descent: 0, width: 0 };
  };
  for (const p of pieces) {
    if (p.kind === "break") { pushRow(); continue; }
    const w = p.kind === "space" ? p.w : p.w;
    if (p.kind !== "space" && cur.width + w > maxW && cur.items.length > 0) pushRow();
    if (p.kind === "space" && cur.items.length === 0) continue; // no leading space
    cur.items.push(p);
    cur.width += w;
    if (p.kind === "word" || p.kind === "math") {
      cur.ascent = Math.max(cur.ascent, p.ascent);
      cur.descent = Math.max(cur.descent, p.descent);
    }
  }
  if (cur.items.length) pushRow();

  const rowsNonEmpty = rows.filter((r) => r.items.length > 0 || true); // keep blank rows as spacing
  const LEADING = Math.round(fontPx * 0.35);
  let totalH = 0;
  for (const r of rowsNonEmpty) {
    const a = r.ascent || textAscent;
    const d = r.descent || textDescent;
    totalH += a + d + LEADING;
  }
  const totalW = Math.min(maxW, Math.max(1, ...rowsNonEmpty.map((r) => Math.ceil(r.width))));
  if (totalH < 1) return null;

  // 4) Draw.
  const canvas = createCanvas(totalW, Math.ceil(totalH));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = `#${colorHex}`;
  ctx.textBaseline = "alphabetic";
  let y = 0;
  let firstBaseline = 0;
  let setFirst = false;
  for (const r of rowsNonEmpty) {
    const a = r.ascent || textAscent;
    const d = r.descent || textDescent;
    const baseline = y + a;
    if (!setFirst) { firstBaseline = baseline; setFirst = true; }
    let x = 0;
    for (const it of r.items) {
      if (it.kind === "space") { x += it.w; continue; }
      if (it.kind === "word") {
        ctx.font = fontStr(it.font);
        ctx.fillText(it.text, x, baseline);
        x += it.w;
      } else if (it.kind === "math") {
        ctx.drawImage(it.canvas, x, baseline - it.ascent);
        x += it.w;
      }
    }
    y += a + d + LEADING;
  }

  return {
    dataUrl: canvas.toDataURL("image/png"),
    widthPx: totalW,
    heightPx: Math.ceil(totalH),
    baselinePx: firstBaseline,
  };
}
