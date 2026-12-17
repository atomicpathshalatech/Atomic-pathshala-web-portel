import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import PptxGenJS from "pptxgenjs";
import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";
import {
  SLIDE_CONTENT_BOTTOM_IN,
  SLIDE_CONTENT_TOP_IN,
  SLIDE_SAFE_MARGIN_X,
  buildDeckPlan,
  buildSlidePlan,
  validateSlidesBeforeExport,
  type CustomPageItem,
  type PptExportSettings,
  type PlannedDeckSlide,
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

const PX_PER_IN = 96;

const BRAND_ORANGE = "F97316";
const PURE_BLACK = "000000";
const PURE_WHITE = "FFFFFF";
const BADGE_YELLOW = "FACC15";
const DIVIDER_GRAY = "27272A";
const TABLE_HEADER_BG = "18181B";
const TABLE_BORDER = "52525B";
const MUTED_TEXT = "A1A1AA";

function shouldImageMaths(text: string): boolean {
  return hasComplexMath(text) && !containsDevanagari(text);
}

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
  const charsPerLine = Math.max(20, Math.floor((widthIn * 72) / (fontPt * 0.52)));
  const paragraphs = plain.split("\n");
  let lines = 0;
  for (const p of paragraphs) {
    lines += Math.max(1, Math.ceil(p.length / charsPerLine));
  }
  return lines;
}

async function fetchImageDataUrlServer(imageUrl: string): Promise<string | null> {
  try {
    if (imageUrl.startsWith("data:")) return imageUrl;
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

function addTopRightLogoHeader(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  leftLabel: string,
  logoDataUrl: string | null,
  sourceLabel?: string | null
) {
  // TOP-LEFT: Question Number / Slide Title Pill
  slide.addShape(pptx.ShapeType.roundRect, {
    x: SLIDE_SAFE_MARGIN_X,
    y: 0.2,
    w: 2.15,
    h: 0.36,
    fill: { color: BRAND_ORANGE },
    line: { color: BRAND_ORANGE, width: 0 },
    rectRadius: 0.08,
  });
  slide.addText(leftLabel, {
    x: SLIDE_SAFE_MARGIN_X,
    y: 0.2,
    w: 2.15,
    h: 0.36,
    align: "center",
    valign: "middle",
    fontSize: 12,
    bold: true,
    color: PURE_BLACK,
    fontFace: FONT_ENGLISH,
    margin: 0,
  });

  if (sourceLabel) {
    const badgeW = Math.min(3.4, Math.max(1.5, sourceLabel.length * 0.095 + 0.35));
    slide.addShape(pptx.ShapeType.roundRect, {
      x: SLIDE_SAFE_MARGIN_X + 2.28,
      y: 0.23,
      w: badgeW,
      h: 0.3,
      fill: { color: PURE_BLACK },
      line: { color: BADGE_YELLOW, width: 1 },
      rectRadius: 0.12,
    });
    slide.addText(sourceLabel, {
      x: SLIDE_SAFE_MARGIN_X + 2.28,
      y: 0.23,
      w: badgeW,
      h: 0.3,
      align: "center",
      valign: "middle",
      fontSize: 9.5,
      bold: true,
      color: BADGE_YELLOW,
      fontFace: FONT_ENGLISH,
      margin: 0,
    });
  }

  // TOP-RIGHT: Atomic Pathshala Brand + Official Logo
  slide.addText("ATOMIC PATHSHALA", {
    x: 9.55,
    y: 0.2,
    w: 2.75,
    h: 0.38,
    align: "right",
    valign: "middle",
    fontSize: 11.5,
    bold: true,
    color: PURE_WHITE,
    fontFace: FONT_ENGLISH,
    margin: 0,
  });

  if (logoDataUrl) {
    slide.addImage({
      data: logoDataUrl,
      x: 12.42,
      y: 0.15,
      w: 0.48,
      h: 0.48,
      sizing: { type: "contain", w: 0.48, h: 0.48 },
    });
  }

  slide.addShape(pptx.ShapeType.line, {
    x: SLIDE_SAFE_MARGIN_X,
    y: 0.7,
    w: 12.48,
    h: 0,
    line: { color: DIVIDER_GRAY, width: 1 },
  });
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
    if (cy >= maxY - 0.25) break;

    if (block.type === "table") {
      const allTableRows: PptxGenJS.TableRow[] = [];
      const tableFontPt = Math.max(9.5, fontPt - 1.5);
      const colCount = Math.max(
        1,
        block.headers.length || block.rows[0]?.length || 2
      );
      const colW = Array.from({ length: colCount }, () => Number((w / colCount).toFixed(3)));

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
      const rowH = 0.26;
      const tableH = Math.min(maxY - cy - 0.08, Math.max(0.42, allTableRows.length * rowH));
      slide.addTable(allTableRows, {
        x,
        y: cy,
        w,
        h: tableH,
        colW,
        autoPage: false,
      });
      cy += tableH + 0.08;
      continue;
    }

    if (shouldImageMaths(block.content)) {
      const img = await renderBlockImage(block.content, w, fontPt);
      if (img) {
        const h = Math.min(img.hIn, Math.max(0.35, maxY - cy - 0.06));
        slide.addImage({
          data: img.dataUrl,
          x,
          y: cy,
          w: Math.min(w, img.wIn),
          h,
          sizing: { type: "contain", w: Math.min(w, img.wIn), h },
        });
        cy += h + 0.06;
        continue;
      }
    }

    const lines = estimateLines(block.content, w, fontPt);
    const boxH = Math.min(maxY - cy - 0.04, Math.max(0.34, lines * (fontPt / 72) * 1.32));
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
    cy += boxH + 0.06;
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
  maxY: number;
  fontPt: number;
  forceFont: string;
}): Promise<number> {
  const { slide, pptx, options, x, startY, w, maxY, fontPt, forceFont } = params;
  const optFontPt = Math.max(10, fontPt - 0.5);
  let oy = startY;

  for (const opt of options) {
    if (oy >= maxY - 0.24) break;
    slide.addShape(pptx.ShapeType.ellipse, {
      x,
      y: oy + 0.03,
      w: 0.23,
      h: 0.23,
      fill: { color: BRAND_ORANGE },
      line: { color: BRAND_ORANGE, width: 0 },
    });
    slide.addText(opt.marker, {
      x,
      y: oy + 0.03,
      w: 0.23,
      h: 0.23,
      align: "center",
      valign: "middle",
      fontSize: 9.5,
      bold: true,
      color: PURE_BLACK,
      fontFace: FONT_ENGLISH,
      margin: 0,
    });

    const textX = x + 0.3;
    const textW = Math.max(1.1, w - 0.3);
    let rowH = 0.32;

    if (shouldImageMaths(opt.text)) {
      const optImg = await renderBlockImage(opt.text, textW, optFontPt);
      if (optImg) {
        const h = Math.min(optImg.hIn, Math.max(0.3, maxY - oy - 0.04));
        slide.addImage({
          data: optImg.dataUrl,
          x: textX,
          y: oy,
          w: Math.min(textW, optImg.wIn),
          h,
          sizing: { type: "contain", w: Math.min(textW, optImg.wIn), h },
        });
        rowH = Math.max(0.32, h + 0.05);
        oy += rowH;
        continue;
      }
    }

    const lines = estimateLines(opt.text, textW, optFontPt);
    rowH = Math.min(maxY - oy, Math.max(0.32, lines * (optFontPt / 72) * 1.28 + 0.05));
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

async function renderCustomSlide(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  page: CustomPageItem,
  logoDataUrl: string | null
) {
  slide.background = { color: PURE_BLACK };

  if (page.layoutMode === "FULL_IMAGE" && page.imageDataUrl) {
    const imgData = await fetchImageDataUrlServer(page.imageDataUrl);
    if (imgData) {
      slide.addImage({
        data: imgData,
        x: 0,
        y: 0,
        w: 13.333,
        h: 7.5,
        sizing: { type: "contain", w: 13.333, h: 7.5 },
      });
      return;
    }
  }

  if (page.placement === "FRONT") {
    // Branded Cover Page — Logo top-right
    if (logoDataUrl) {
      slide.addImage({
        data: logoDataUrl,
        x: 11.95,
        y: 0.35,
        w: 0.9,
        h: 0.9,
        sizing: { type: "contain", w: 0.9, h: 0.9 },
      });
    }
    slide.addText("ATOMIC PATHSHALA", {
      x: 0.7,
      y: 0.48,
      w: 6,
      h: 0.4,
      fontSize: 16,
      bold: true,
      color: BRAND_ORANGE,
      fontFace: FONT_ENGLISH,
    });
    slide.addShape(pptx.ShapeType.line, {
      x: 0.7,
      y: 1.05,
      w: 10.9,
      h: 0,
      line: { color: DIVIDER_GRAY, width: 1.5 },
    });

    slide.addText(page.title || "Practice Question Paper", {
      x: 0.7,
      y: 1.65,
      w: 11.9,
      h: 1.15,
      fontSize: containsDevanagari(page.title) ? 34 : 32,
      bold: true,
      color: PURE_WHITE,
      fontFace: fontForText(page.title || "A"),
      wrap: true,
    });

    if (page.subtitle) {
      slide.addText(page.subtitle, {
        x: 0.7,
        y: 2.85,
        w: 11.9,
        h: 0.6,
        fontSize: containsDevanagari(page.subtitle) ? 20 : 18,
        color: MUTED_TEXT,
        fontFace: fontForText(page.subtitle),
        wrap: true,
      });
    }

    const metaRows: string[][] = [];
    if (page.examName) metaRows.push(["Exam", page.examName]);
    if (page.batchName) metaRows.push(["Batch", page.batchName]);
    if (page.subject) metaRows.push(["Subject", page.subject]);
    if (page.dateLabel) metaRows.push(["Date", page.dateLabel]);

    if (metaRows.length > 0) {
      const tableRows: PptxGenJS.TableRow[] = metaRows.map(([k, v]) => [
        {
          text: k,
          options: {
            fontSize: 13,
            bold: true,
            color: BRAND_ORANGE,
            fontFace: FONT_ENGLISH,
            fill: { color: TABLE_HEADER_BG },
            border: { pt: 1, color: TABLE_BORDER },
          },
        },
        {
          text: v,
          options: {
            fontSize: containsDevanagari(v) ? 15 : 13,
            color: PURE_WHITE,
            fontFace: fontForText(v),
            fill: { color: PURE_BLACK },
            border: { pt: 1, color: TABLE_BORDER },
          },
        },
      ]);
      slide.addTable(tableRows, {
        x: 0.7,
        y: 3.75,
        w: 7.4,
        h: Math.min(2.6, metaRows.length * 0.45),
        colW: [2.2, 5.2],
      });
    }

    if (page.bodyText) {
      slide.addText(page.bodyText, {
        x: 0.7,
        y: metaRows.length > 0 ? 5.9 : 3.75,
        w: 11.9,
        h: 1.1,
        fontSize: containsDevanagari(page.bodyText) ? 15 : 13,
        color: PURE_WHITE,
        fontFace: fontForText(page.bodyText),
        wrap: true,
      });
    }
    return;
  }

  // SECOND or LAST custom page
  const label = page.placement === "SECOND" ? "Instructions" : "Notes & Info";
  addTopRightLogoHeader(slide, pptx, label, logoDataUrl, page.subject || null);

  let cy = SLIDE_CONTENT_TOP_IN + 0.08;
  if (page.title) {
    slide.addText(page.title, {
      x: SLIDE_SAFE_MARGIN_X,
      y: cy,
      w: 12.48,
      h: 0.48,
      fontSize: containsDevanagari(page.title) ? 20 : 18,
      bold: true,
      color: BRAND_ORANGE,
      fontFace: fontForText(page.title),
      margin: 0,
    });
    cy += 0.54;
  }
  if (page.subtitle) {
    slide.addText(page.subtitle, {
      x: SLIDE_SAFE_MARGIN_X,
      y: cy,
      w: 12.48,
      h: 0.36,
      fontSize: containsDevanagari(page.subtitle) ? 15 : 13,
      color: MUTED_TEXT,
      fontFace: fontForText(page.subtitle),
      margin: 0,
    });
    cy += 0.4;
  }

  const hasImg = Boolean(page.imageDataUrl);
  const contentW = hasImg ? 8.4 : 12.48;
  if (page.bodyText) {
    await renderColumnBlocks({
      slide,
      rawStatement: page.bodyText,
      x: SLIDE_SAFE_MARGIN_X,
      startY: cy,
      w: contentW,
      maxY: SLIDE_CONTENT_BOTTOM_IN,
      fontPt: 13,
      forceFont: fontForText(page.bodyText),
    });
  }
  if (hasImg && page.imageDataUrl) {
    const imgData = await fetchImageDataUrlServer(page.imageDataUrl);
    if (imgData) {
      slide.addImage({
        data: imgData,
        x: 9.05,
        y: cy,
        w: 3.85,
        h: 4.5,
        sizing: { type: "contain", w: 3.85, h: 4.5 },
      });
    }
  }
}

function renderAnswerKeySlide(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  item: Extract<PlannedDeckSlide, { kind: "ANSWER_KEY" }>,
  logoDataUrl: string | null
) {
  slide.background = { color: PURE_BLACK };
  const titleLabel =
    item.totalAnswerPages > 1
      ? `Answer Key (${item.pageIndex + 1}/${item.totalAnswerPages})`
      : "Answer Key";
  addTopRightLogoHeader(
    slide,
    pptx,
    titleLabel,
    logoDataUrl,
    item.isBilingual ? "उत्तर कुंजी" : null
  );

  // Split entries into 3 compact columns of 8 rows each (up to 24 per slide)
  const rowsPerCol = 8;
  const cols = 3;
  const tableW = 3.92;
  const gap = 0.36;

  for (let c = 0; c < cols; c++) {
    const slice = item.entries.slice(c * rowsPerCol, (c + 1) * rowsPerCol);
    if (slice.length === 0) continue;
    const x = SLIDE_SAFE_MARGIN_X + c * (tableW + gap);

    const tableRows: PptxGenJS.TableRow[] = [
      [
        {
          text: item.isBilingual ? "Q. No. / प्र.सं." : "Question No.",
          options: {
            fontSize: 11,
            bold: true,
            color: PURE_BLACK,
            fill: { color: BRAND_ORANGE },
            border: { pt: 1, color: BRAND_ORANGE },
            fontFace: FONT_ENGLISH,
            align: "center",
            valign: "middle",
          },
        },
        {
          text: item.isBilingual ? "Answer / उत्तर" : "Correct Answer",
          options: {
            fontSize: 11,
            bold: true,
            color: PURE_BLACK,
            fill: { color: BRAND_ORANGE },
            border: { pt: 1, color: BRAND_ORANGE },
            fontFace: FONT_ENGLISH,
            align: "center",
            valign: "middle",
          },
        },
      ],
      ...slice.map((entry, idx) => [
        {
          text: entry.displayNo,
          options: {
            fontSize: 12,
            bold: true,
            color: PURE_WHITE,
            fill: { color: idx % 2 === 0 ? PURE_BLACK : "0F0F12" },
            border: { pt: 1, color: TABLE_BORDER },
            fontFace: FONT_ENGLISH,
            align: "center",
            valign: "middle",
          },
        },
        {
          text: entry.correctAnswer,
          options: {
            fontSize: 12,
            bold: true,
            color: entry.verified ? BADGE_YELLOW : "F87171",
            fill: { color: idx % 2 === 0 ? PURE_BLACK : "0F0F12" },
            border: { pt: 1, color: TABLE_BORDER },
            fontFace: FONT_ENGLISH,
            align: "center",
            valign: "middle",
          },
        },
      ]),
    ];

    slide.addTable(tableRows, {
      x,
      y: SLIDE_CONTENT_TOP_IN + 0.12,
      w: tableW,
      h: Math.min(5.9, tableRows.length * 0.56),
      colW: [1.75, 2.17],
      autoPage: false,
    });
  }
}

export type RenderResult = { buffer: Buffer; slideCount: number };

export async function renderQuestionsToPptx(
  questions: PptQuestionItem[],
  settings: PptExportSettings,
  opts: { camDrawImages?: Record<string, string>; customPages?: CustomPageItem[] } = {}
): Promise<RenderResult> {
  const camDrawImages = opts.camDrawImages ?? {};
  const customPages = opts.customPages ?? [];

  const qSlides = buildSlidePlan(questions, settings);
  const validation = validateSlidesBeforeExport(qSlides, customPages, settings);
  if (!validation.valid) {
    throw new Error("Slide validation failed before export.");
  }

  const deck = buildDeckPlan(questions, settings, customPages);

  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.author = "Atomic Pathshala";
  pptx.company = "Atomic Pathshala";
  pptx.title = "Atomic Pathshala — Practice Question Paper";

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

  for (const item of deck) {
    const slide = pptx.addSlide();

    if (item.kind === "CUSTOM") {
      await renderCustomSlide(slide, pptx, item.page, logoDataUrl);
      continue;
    }

    if (item.kind === "ANSWER_KEY") {
      renderAnswerKeySlide(slide, pptx, item, logoDataUrl);
      continue;
    }

    // QUESTION SLIDE
    slide.background = { color: PURE_BLACK };
    const q = item.question;

    // Header: Question No. TOP-LEFT, Atomic Pathshala Logo TOP-RIGHT
    addTopRightLogoHeader(slide, pptx, item.headerTitle, logoDataUrl, item.sourceLabel);

    const mediaDataUrl = mediaCache.get(q.id) ?? null;
    const hasRightDiagram = Boolean(mediaDataUrl);
    const totalW = hasRightDiagram ? 8.8 : 12.48;
    const contentStartY = SLIDE_CONTENT_TOP_IN;
    const maxStatementY = 4.95;

    if (item.effectiveLanguage === "BILINGUAL" && item.statementHi) {
      const colGap = 0.28;
      const colW = (totalW - colGap) / 2;
      const leftX = SLIDE_SAFE_MARGIN_X;
      const rightX = leftX + colW + colGap;

      slide.addShape(pptx.ShapeType.line, {
        x: leftX + colW + colGap / 2,
        y: contentStartY,
        w: 0,
        h: SLIDE_CONTENT_BOTTOM_IN - contentStartY,
        line: { color: DIVIDER_GRAY, width: 0.75 },
      });

      const enEndY = await renderColumnBlocks({
        slide,
        rawStatement: item.statementEn,
        x: leftX,
        startY: contentStartY,
        w: colW,
        maxY: maxStatementY,
        fontPt: item.estimatedFontPt,
        forceFont: FONT_ENGLISH,
      });

      const hiEndY = await renderColumnBlocks({
        slide,
        rawStatement: item.statementHi,
        x: rightX,
        startY: contentStartY,
        w: colW,
        maxY: maxStatementY,
        fontPt: item.estimatedFontPt,
        forceFont: FONT_HINDI,
      });

      const optsY = Math.min(SLIDE_CONTENT_BOTTOM_IN - 1.35, Math.max(enEndY, hiEndY) + 0.04);

      await renderOptionsColumn({
        slide,
        pptx,
        options: item.optionsEn,
        x: leftX,
        startY: optsY,
        w: colW,
        maxY: SLIDE_CONTENT_BOTTOM_IN,
        fontPt: item.estimatedFontPt,
        forceFont: FONT_ENGLISH,
      });

      await renderOptionsColumn({
        slide,
        pptx,
        options: item.optionsHi.length > 0 ? item.optionsHi : item.optionsEn,
        x: rightX,
        startY: optsY,
        w: colW,
        maxY: SLIDE_CONTENT_BOTTOM_IN,
        fontPt: item.estimatedFontPt,
        forceFont: FONT_HINDI,
      });
    } else {
      const isHi = item.effectiveLanguage === "HINDI";
      const stmtText = isHi ? item.statementHi ?? "" : item.statementEn;
      const optsList = isHi ? item.optionsHi : item.optionsEn;
      const langFont = isHi ? FONT_HINDI : FONT_ENGLISH;

      const cy = await renderColumnBlocks({
        slide,
        rawStatement: stmtText,
        x: SLIDE_SAFE_MARGIN_X,
        startY: contentStartY,
        w: totalW,
        maxY: maxStatementY,
        fontPt: item.estimatedFontPt,
        forceFont: langFont,
      });

      await renderOptionsColumn({
        slide,
        pptx,
        options: optsList,
        x: SLIDE_SAFE_MARGIN_X,
        startY: Math.min(SLIDE_CONTENT_BOTTOM_IN - 1.35, cy + 0.04),
        w: totalW,
        maxY: SLIDE_CONTENT_BOTTOM_IN,
        fontPt: item.estimatedFontPt,
        forceFont: langFont,
      });
    }

    if (mediaDataUrl) {
      slide.addImage({
        data: mediaDataUrl,
        x: 9.45,
        y: contentStartY + 0.04,
        w: 3.45,
        h: 2.55,
        sizing: { type: "contain", w: 3.45, h: 2.55 },
      });
    }
  }

  const buffer = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
  return { buffer, slideCount: deck.length };
}
