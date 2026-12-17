import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import PptxGenJS from "pptxgenjs";
import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";
import {
  buildSlidePlan,
  validateSlidesBeforeExport,
  type PptExportSettings,
  type PlannedOption,
} from "@/lib/questions/question-ppt-plan";
import { hasComplexMath, renderRichTextToPng } from "@/lib/questions/latex-image";
import {
  FONT_ENGLISH,
  FONT_HINDI,
  containsDevanagari,
  fontForText,
  normalizeLatexToText,
  parseQuestionBlocks,
  type QuestionContentBlock,
} from "@/lib/questions/question-layout";

/** Screen px per inch used when sizing rendered maths images onto slides. */
const PX_PER_IN = 96;

const BRAND_ORANGE = "F97316";
const PURE_BLACK = "000000";
const PURE_WHITE = "FFFFFF";
const BADGE_YELLOW = "FACC15";
const DIVIDER_GRAY = "27272A";
const TABLE_HEADER_BG = "18181B";
const TABLE_BORDER = "52525B";

/** Complex maths is imaged only for non-Devanagari text; Hindi blocks use Kokila native text. */
function shouldImageMaths(text: string): boolean {
  return hasComplexMath(text) && !containsDevanagari(text);
}

/** Render a text block (with inline maths) to a slide-ready image, or null. */
async function renderBlockImage(
  text: string,
  widthIn: number,
  fontPt: number
): Promise<{ dataUrl: string; wIn: number; hIn: number } | null> {
  const img = await renderRichTextToPng(text, {
    maxWidthPx: widthIn * PX_PER_IN,
    fontSizePx: (fontPt * PX_PER_IN) / 72,
    colorHex: "FFFFFF",
  });
  if (!img) return null;
  return { dataUrl: img.dataUrl, wIn: img.widthPx / PX_PER_IN, hIn: img.heightPx / PX_PER_IN };
}

function toPptxRichRuns(
  rawText: string,
  baseOpts: { fontSize: number; color: string; bold?: boolean; forceFont?: string }
): PptxGenJS.TextProps[] {
  const normalized = normalizeLatexToText(rawText);
  const isHindi = containsDevanagari(normalized);
  const fontFace = baseOpts.forceFont ?? (isHindi ? FONT_HINDI : FONT_ENGLISH);
  // Kokila has a smaller x-height than Times New Roman; +2pt keeps visual parity
  const fontSize = isHindi ? baseOpts.fontSize + 2 : baseOpts.fontSize;

  const runs: PptxGenJS.TextProps[] = [];
  const tokenRegex = /(\^\{[^}]+\}|_\{[^}]+\}|\^[A-Za-z0-9+\-]|_[A-Za-z0-9+\-])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      runs.push({
        text: normalized.slice(lastIndex, match.index),
        options: { fontSize, color: baseOpts.color, bold: baseOpts.bold, fontFace },
      });
    }
    const token = match[0];
    const isSup = token.startsWith("^");
    const inner = token.slice(1).replace(/^\{|\}$/g, "");
    runs.push({
      text: inner,
      options: {
        fontSize,
        color: baseOpts.color,
        bold: baseOpts.bold,
        fontFace,
        superscript: isSup,
        subscript: !isSup,
      },
    });
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < normalized.length) {
    runs.push({
      text: normalized.slice(lastIndex),
      options: { fontSize, color: baseOpts.color, bold: baseOpts.bold, fontFace },
    });
  }

  if (runs.length === 0) {
    runs.push({
      text: normalized,
      options: { fontSize, color: baseOpts.color, bold: baseOpts.bold, fontFace },
    });
  }

  return runs;
}

function estimateLines(text: string, widthIn: number, fontPt: number): number {
  const plain = normalizeLatexToText(text);
  if (!plain) return 0;
  const charsPerLine = Math.max(22, Math.floor((widthIn * 72) / (fontPt * 0.52)));
  const paragraphs = plain.split("\n");
  let lines = 0;
  for (const p of paragraphs) {
    lines += Math.max(1, Math.ceil(p.length / charsPerLine));
  }
  return lines;
}

async function fetchImageDataUrlServer(imageUrl: string): Promise<string | null> {
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "image/png";
    const arrayBuffer = await res.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString("base64");
    return `data:${contentType};base64,${base64}`;
  } catch {
    return null;
  }
}

let cachedBrandLogoDataUrl: string | null = null;
async function getBrandLogoDataUrl(): Promise<string | null> {
  if (cachedBrandLogoDataUrl) return cachedBrandLogoDataUrl;
  try {
    const logoPath = path.join(process.cwd(), "public", "brand", "logo.png");
    const buf = await fs.readFile(logoPath);
    cachedBrandLogoDataUrl = `data:image/png;base64,${buf.toString("base64")}`;
    return cachedBrandLogoDataUrl;
  } catch {
    return null;
  }
}

async function renderColumnBlocks(params: {
  slide: PptxGenJS.Slide;
  rawStatement: string;
  x: number;
  startY: number;
  w: number;
  maxY: number;
  fontPt: number;
  forceFont: string;
}): Promise<number> {
  const { slide, rawStatement, x, startY, w, maxY, fontPt, forceFont } = params;
  const blocks: QuestionContentBlock[] = parseQuestionBlocks(rawStatement);
  let cy = startY;

  for (const block of blocks) {
    if (cy >= maxY - 0.3) break;

    if (block.type === "table") {
      const allTableRows: PptxGenJS.TableRow[] = [];
      const tableFontPt = Math.max(10, fontPt - 1.5);
      if (block.headers.length > 0) {
        allTableRows.push(
          block.headers.map((h) => {
            const cleanH = normalizeLatexToText(h);
            return {
              text: cleanH,
              options: {
                fontSize: containsDevanagari(cleanH) ? tableFontPt + 2 : tableFontPt,
                fontFace: fontForText(cleanH),
                bold: true,
                fill: { color: TABLE_HEADER_BG },
                color: BRAND_ORANGE,
                border: { pt: 1, color: TABLE_BORDER },
                valign: "middle",
                align: block.isMatchColumn ? "left" : "center",
              },
            };
          })
        );
      }
      for (const r of block.rows) {
        allTableRows.push(
          r.map((cell) => {
            const cleanCell = normalizeLatexToText(cell);
            return {
              text: cleanCell,
              options: {
                fontSize: containsDevanagari(cleanCell) ? tableFontPt + 2 : tableFontPt,
                fontFace: fontForText(cleanCell),
                fill: { color: PURE_BLACK },
                color: PURE_WHITE,
                border: { pt: 1, color: TABLE_BORDER },
                valign: "middle",
              },
            };
          })
        );
      }
      const rowH = 0.28;
      const tableH = Math.min(maxY - cy - 0.08, Math.max(0.5, allTableRows.length * rowH));
      slide.addTable(allTableRows, {
        x,
        y: cy,
        w,
        h: tableH,
        autoPage: false,
      });
      cy += tableH + 0.1;
      continue;
    }

    if (shouldImageMaths(block.content)) {
      const img = await renderBlockImage(block.content, w, fontPt);
      if (img) {
        const h = Math.min(img.hIn, Math.max(0.4, maxY - cy - 0.08));
        slide.addImage({
          data: img.dataUrl,
          x,
          y: cy,
          w: Math.min(w, img.wIn),
          h,
          sizing: { type: "contain", w: Math.min(w, img.wIn), h },
        });
        cy += h + 0.08;
        continue;
      }
    }

    const lines = estimateLines(block.content, w, fontPt);
    const boxH = Math.min(maxY - cy - 0.05, Math.max(0.38, lines * (fontPt / 72) * 1.32));
    slide.addText(
      toPptxRichRuns(block.content, { fontSize: fontPt, color: PURE_WHITE, forceFont }),
      {
        x,
        y: cy,
        w,
        h: boxH,
        valign: "top",
        margin: 0,
        wrap: true,
        lineSpacingMultiple: 1.15,
      }
    );
    cy += boxH + 0.08;
  }

  return cy;
}

async function renderOptionsColumn(params: {
  slide: PptxGenJS.Slide;
  pptx: PptxGenJS;
  options: PlannedOption[];
  x: number;
  startY: number;
  w: number;
  fontPt: number;
  forceFont: string;
}): Promise<number> {
  const { slide, pptx, options, x, startY, w, fontPt, forceFont } = params;
  const optFontPt = Math.max(10.5, fontPt - 0.5);
  let oy = startY;

  for (const opt of options) {
    slide.addShape(pptx.ShapeType.ellipse, {
      x,
      y: oy + 0.03,
      w: 0.24,
      h: 0.24,
      fill: { color: BRAND_ORANGE },
      line: { color: BRAND_ORANGE, width: 0 },
    });
    slide.addText(opt.marker, {
      x,
      y: oy + 0.03,
      w: 0.24,
      h: 0.24,
      align: "center",
      valign: "middle",
      fontSize: 10,
      bold: true,
      color: PURE_BLACK,
      fontFace: FONT_ENGLISH,
      margin: 0,
    });

    const textX = x + 0.32;
    const textW = Math.max(1.2, w - 0.32);
    let rowH = 0.34;

    if (shouldImageMaths(opt.text)) {
      const optImg = await renderBlockImage(opt.text, textW, optFontPt);
      if (optImg) {
        const h = Math.min(optImg.hIn, 1.0);
        slide.addImage({
          data: optImg.dataUrl,
          x: textX,
          y: oy,
          w: Math.min(textW, optImg.wIn),
          h,
          sizing: { type: "contain", w: Math.min(textW, optImg.wIn), h },
        });
        rowH = Math.max(0.34, h + 0.06);
        oy += rowH;
        continue;
      }
    }

    const lines = estimateLines(opt.text, textW, optFontPt);
    rowH = Math.max(0.34, lines * (optFontPt / 72) * 1.32 + 0.06);
    slide.addText(
      toPptxRichRuns(opt.text, { fontSize: optFontPt, color: PURE_WHITE, forceFont }),
      {
        x: textX,
        y: oy,
        w: textW,
        h: rowH,
        valign: "middle",
        margin: 0,
        wrap: true,
      }
    );
    oy += rowH;
  }

  return oy;
}

export type RenderResult = { buffer: Buffer; slideCount: number };

/**
 * Server-side PPTX renderer:
 * - One indivisible slide per question (never separates statement & options).
 * - Compact Header: Atomic Pathshala Logo (TOP-LEFT), Question No. box (TOP-RIGHT).
 * - Bilingual: Two columns (LEFT = English in Times New Roman, RIGHT = Hindi in Kokila).
 * - Single-language: Full content width.
 * - Match-the-Column & Markdown/HTML tables rendered as structured native tables.
 */
export async function renderQuestionsToPptx(
  questions: PptQuestionItem[],
  settings: PptExportSettings,
  opts: { camDrawImages?: Record<string, string> } = {}
): Promise<RenderResult> {
  const camDrawImages = opts.camDrawImages ?? {};

  const slides = buildSlidePlan(questions, settings);
  const validation = validateSlidesBeforeExport(slides);
  if (!validation.valid) {
    throw new Error("Slide validation failed before export.");
  }

  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.author = "Atomic Pathshala";
  pptx.company = "Atomic Pathshala";
  pptx.title = "Atomic Pathshala — Practice Questions";

  const [logoDataUrl] = await Promise.all([getBrandLogoDataUrl()]);

  const mediaCache = new Map<string, string | null>();
  await Promise.all(
    questions.map(async (q) => {
      if (camDrawImages[q.id]) {
        mediaCache.set(q.id, camDrawImages[q.id]!);
      } else if (q.imageUrl) {
        mediaCache.set(q.id, await fetchImageDataUrlServer(q.imageUrl));
      } else {
        mediaCache.set(q.id, null);
      }
    })
  );

  for (const planned of slides) {
    const slide = pptx.addSlide();
    slide.background = { color: PURE_BLACK };

    const q = planned.question;

    // 1. COMPACT HEADER: Official Logo (TOP-LEFT) + Compact Question No. Box (TOP-RIGHT)
    if (logoDataUrl) {
      slide.addImage({
        data: logoDataUrl,
        x: 0.42,
        y: 0.18,
        w: 0.46,
        h: 0.46,
        sizing: { type: "contain", w: 0.46, h: 0.46 },
      });
    }
    slide.addText("ATOMIC PATHSHALA", {
      x: 0.96,
      y: 0.22,
      w: 3.2,
      h: 0.38,
      valign: "middle",
      fontSize: 12,
      bold: true,
      color: PURE_WHITE,
      fontFace: FONT_ENGLISH,
      margin: 0,
    });

    slide.addShape(pptx.ShapeType.roundRect, {
      x: 10.85,
      y: 0.22,
      w: 2.05,
      h: 0.36,
      fill: { color: BRAND_ORANGE },
      line: { color: BRAND_ORANGE, width: 0 },
      rectRadius: 0.08,
    });
    slide.addText(planned.headerTitle, {
      x: 10.85,
      y: 0.22,
      w: 2.05,
      h: 0.36,
      align: "center",
      valign: "middle",
      fontSize: 12,
      bold: true,
      color: PURE_BLACK,
      fontFace: FONT_ENGLISH,
      margin: 0,
    });

    // Subtle header separator line
    slide.addShape(pptx.ShapeType.line, {
      x: 0.42,
      y: 0.72,
      w: 12.48,
      h: 0,
      line: { color: DIVIDER_GRAY, width: 1 },
    });

    const mediaDataUrl = mediaCache.get(q.id) ?? null;
    const hasRightDiagram = Boolean(mediaDataUrl);
    const totalW = hasRightDiagram ? 8.8 : 12.48;
    const contentStartY = 0.84;
    const maxStatementY = 4.6;

    if (planned.effectiveLanguage === "BILINGUAL" && planned.statementHi) {
      const colGap = 0.28;
      const colW = (totalW - colGap) / 2;
      const leftX = 0.42;
      const rightX = leftX + colW + colGap;

      // Subtle vertical divider between English (Left) and Hindi (Right)
      slide.addShape(pptx.ShapeType.line, {
        x: leftX + colW + colGap / 2,
        y: contentStartY,
        w: 0,
        h: 4.9,
        line: { color: DIVIDER_GRAY, width: 0.75 },
      });

      const enEndY = await renderColumnBlocks({
        slide,
        rawStatement: planned.statementEn,
        x: leftX,
        startY: contentStartY,
        w: colW,
        maxY: maxStatementY,
        fontPt: planned.estimatedFontPt,
        forceFont: FONT_ENGLISH,
      });

      const hiEndY = await renderColumnBlocks({
        slide,
        rawStatement: planned.statementHi,
        x: rightX,
        startY: contentStartY,
        w: colW,
        maxY: maxStatementY,
        fontPt: planned.estimatedFontPt,
        forceFont: FONT_HINDI,
      });

      let optsY = Math.max(enEndY, hiEndY) + 0.04;

      if (planned.sourceLabel) {
        const badgeW = Math.min(3.4, Math.max(1.6, planned.sourceLabel.length * 0.1 + 0.4));
        slide.addShape(pptx.ShapeType.roundRect, {
          x: leftX,
          y: optsY,
          w: badgeW,
          h: 0.28,
          fill: { color: PURE_BLACK },
          line: { color: BADGE_YELLOW, width: 1 },
          rectRadius: 0.14,
        });
        slide.addText(planned.sourceLabel, {
          x: leftX,
          y: optsY,
          w: badgeW,
          h: 0.28,
          align: "center",
          valign: "middle",
          fontSize: 10,
          bold: true,
          color: BADGE_YELLOW,
          fontFace: FONT_ENGLISH,
          margin: 0,
        });
        optsY += 0.36;
      }

      await renderOptionsColumn({
        slide,
        pptx,
        options: planned.optionsEn,
        x: leftX,
        startY: optsY,
        w: colW,
        fontPt: planned.estimatedFontPt,
        forceFont: FONT_ENGLISH,
      });

      await renderOptionsColumn({
        slide,
        pptx,
        options: planned.optionsHi.length > 0 ? planned.optionsHi : planned.optionsEn,
        x: rightX,
        startY: optsY,
        w: colW,
        fontPt: planned.estimatedFontPt,
        forceFont: FONT_HINDI,
      });
    } else {
      // Single-language: full content width (no empty second column)
      const isHi = planned.effectiveLanguage === "HINDI";
      const stmtText = isHi ? planned.statementHi ?? "" : planned.statementEn;
      const optsList = isHi ? planned.optionsHi : planned.optionsEn;
      const langFont = isHi ? FONT_HINDI : FONT_ENGLISH;

      let cy = await renderColumnBlocks({
        slide,
        rawStatement: stmtText,
        x: 0.42,
        startY: contentStartY,
        w: totalW,
        maxY: maxStatementY,
        fontPt: planned.estimatedFontPt,
        forceFont: langFont,
      });

      if (planned.sourceLabel) {
        const badgeW = Math.min(3.4, Math.max(1.6, planned.sourceLabel.length * 0.1 + 0.4));
        slide.addShape(pptx.ShapeType.roundRect, {
          x: 0.42,
          y: cy,
          w: badgeW,
          h: 0.28,
          fill: { color: PURE_BLACK },
          line: { color: BADGE_YELLOW, width: 1 },
          rectRadius: 0.14,
        });
        slide.addText(planned.sourceLabel, {
          x: 0.42,
          y: cy,
          w: badgeW,
          h: 0.28,
          align: "center",
          valign: "middle",
          fontSize: 10,
          bold: true,
          color: BADGE_YELLOW,
          fontFace: FONT_ENGLISH,
          margin: 0,
        });
        cy += 0.36;
      }

      await renderOptionsColumn({
        slide,
        pptx,
        options: optsList,
        x: 0.42,
        startY: cy + 0.04,
        w: totalW,
        fontPt: planned.estimatedFontPt,
        forceFont: langFont,
      });
    }

    if (mediaDataUrl) {
      slide.addImage({
        data: mediaDataUrl,
        x: 9.45,
        y: 0.88,
        w: 3.45,
        h: 2.35,
        sizing: { type: "contain", w: 3.45, h: 2.35 },
      });
    }
  }

  const buffer = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
  return { buffer, slideCount: slides.length };
}
