import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";
import {
  SLIDE_HEIGHT_IN,
  SLIDE_WIDTH_IN,
  buildDeckPlan,
  type CustomPageItem,
  type PptExportSettings,
  type PlannedDeckSlide,
  type PlannedOption,
} from "@/lib/questions/question-ppt-plan";
import {
  containsDevanagari,
  parseQuestionBlocks,
  type QuestionContentBlock,
} from "@/lib/questions/question-layout";
import { renderFormulaContent } from "@/lib/test-portal/formula";
import { launchBrowser } from "@/lib/pdf/html-to-pdf";
import { inlineBookletImages } from "@/lib/pdf/inline-images";
import { splitLabelledCell } from "@/lib/questions/match-columns";

let cachedFontCss: string | null = null;
async function getEmbeddedFontCss(): Promise<string> {
  if (cachedFontCss) return cachedFontCss;
  const fontsDir = path.join(process.cwd(), "public", "fonts");
  const loadB64 = async (file: string): Promise<string | null> => {
    try {
      const buf = await fs.readFile(path.join(fontsDir, file));
      return buf.toString("base64");
    } catch {
      return null;
    }
  };
  const [timesReg, timesBold, kokilaReg, kokilaBold] = await Promise.all([
    loadB64("times.ttf"),
    loadB64("timesbd.ttf"),
    loadB64("kokila.ttf"),
    loadB64("kokilab.ttf"),
  ]);

  const rules: string[] = [];
  if (timesReg) {
    rules.push(
      `@font-face { font-family: 'Times New Roman'; src: url('data:font/ttf;base64,${timesReg}') format('truetype'); font-weight: 400; font-style: normal; font-display: swap; }`
    );
  }
  if (timesBold) {
    rules.push(
      `@font-face { font-family: 'Times New Roman'; src: url('data:font/ttf;base64,${timesBold}') format('truetype'); font-weight: 700; font-style: normal; font-display: swap; }`
    );
  }
  if (kokilaReg) {
    rules.push(
      `@font-face { font-family: 'Kokila'; src: url('data:font/ttf;base64,${kokilaReg}') format('truetype'); font-weight: 400; font-style: normal; font-display: swap; }`
    );
  }
  if (kokilaBold) {
    rules.push(
      `@font-face { font-family: 'Kokila'; src: url('data:font/ttf;base64,${kokilaBold}') format('truetype'); font-weight: 700; font-style: normal; font-display: swap; }`
    );
  }
  cachedFontCss = rules.join("\n");
  return cachedFontCss;
}

let cachedLogoDataUrl: string | null = null;
async function getLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl) return cachedLogoDataUrl;
  try {
    const buf = await fs.readFile(path.join(process.cwd(), "public", "brand", "logo.png"));
    cachedLogoDataUrl = `data:image/png;base64,${buf.toString("base64")}`;
    return cachedLogoDataUrl;
  } catch {
    return null;
  }
}

let cachedKatexCss: string | null = null;
async function getKatexCss(): Promise<string> {
  if (cachedKatexCss) return cachedKatexCss;
  try {
    const katexPath = path.join(process.cwd(), "node_modules", "katex", "dist", "katex.min.css");
    const raw = await fs.readFile(katexPath, "utf8");
    cachedKatexCss = raw.replace(
      /url\(fonts\//g,
      "url(https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/"
    );
    return cachedKatexCss;
  } catch {
    return "";
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderRichHtml(raw: string): string {
  if (!raw) return "";
  try {
    return renderFormulaContent(raw);
  } catch {
    return escapeHtml(raw).replace(/\n/g, "<br/>");
  }
}

function renderTableBlockHtml(
  block: Extract<QuestionContentBlock, { type: "table" }>,
  isHindi: boolean
): string {
  const cls = block.isMatchColumn ? "ppt-table ppt-match-table" : "ppt-table";
  const langCls = isHindi ? "lang-hi" : "lang-en";

  // F-03/F-13: a Match-the-Following table must show each column as a LABEL
  // cell + a CONTENT cell (four visual columns), never "(A) Benzene" merged —
  // matching the on-screen MatchColumnsTable so preview and PDF agree.
  if (block.isMatchColumn) {
    const thead =
      block.headers.length > 0
        ? `<thead><tr>${block.headers
            .map(
              (h) =>
                `<th colspan="2" class="${containsDevanagari(h) ? "lang-hi" : "lang-en"}">${renderRichHtml(h)}</th>`
            )
            .join("")}</tr></thead>`
        : "";
    const tbody = `<tbody>${block.rows
      .map(
        (r) =>
          `<tr>${r
            .map((cell) => {
              const { label, text } = splitLabelledCell(cell);
              const cellLang = containsDevanagari(cell) ? "lang-hi" : langCls;
              return (
                `<td class="ppt-match-label ${cellLang}">${label ? `(${label})` : ""}</td>` +
                `<td class="${cellLang}">${renderRichHtml(text)}</td>`
              );
            })
            .join("")}</tr>`
      )
      .join("")}</tbody>`;
    return `<table class="${cls} ${langCls}">${thead}${tbody}</table>`;
  }

  const thead =
    block.headers.length > 0
      ? `<thead><tr>${block.headers
          .map(
            (h) =>
              `<th class="${containsDevanagari(h) ? "lang-hi" : "lang-en"}">${renderRichHtml(h)}</th>`
          )
          .join("")}</tr></thead>`
      : "";
  const tbody = `<tbody>${block.rows
    .map(
      (r) =>
        `<tr>${r
          .map(
            (cell) =>
              `<td class="${containsDevanagari(cell) ? "lang-hi" : langCls}">${renderRichHtml(cell)}</td>`
          )
          .join("")}</tr>`
    )
    .join("")}</tbody>`;
  return `<table class="${cls} ${langCls}">${thead}${tbody}</table>`;
}

function renderColumnBlocksHtml(raw: string, isHindi: boolean): string {
  const blocks = parseQuestionBlocks(raw);
  const langCls = isHindi ? "lang-hi" : "lang-en";
  return blocks
    .map((b) => {
      if (b.type === "table") return renderTableBlockHtml(b, isHindi);
      return `<div class="ppt-text ${langCls}">${renderRichHtml(b.content)}</div>`;
    })
    .join("");
}

function renderOptionsHtml(options: PlannedOption[], isHindi: boolean): string {
  if (options.length === 0) return "";
  const langCls = isHindi ? "lang-hi" : "lang-en";
  return `<div class="ppt-options ${langCls}">
    ${options
      .map(
        (o) =>
          `<div class="ppt-opt"><span class="ppt-opt-badge">${escapeHtml(o.marker)}</span><span class="ppt-opt-text">${renderRichHtml(o.text)}</span></div>`
      )
      .join("")}
  </div>`;
}

function renderHeaderHtml(
  leftLabel: string,
  logoDataUrl: string | null,
  sourceLabel?: string | null
): string {
  const logoImg = logoDataUrl
    ? `<img src="${logoDataUrl}" alt="Atomic Pathshala" class="ppt-logo" />`
    : "";
  const sourceHtml = sourceLabel
    ? `<span class="ppt-source-badge">${escapeHtml(sourceLabel)}</span>`
    : "";
  return `
    <header class="ppt-header">
      <div class="ppt-header-left">
        <span class="ppt-q-pill">${escapeHtml(leftLabel)}</span>
        ${sourceHtml}
      </div>
      <div class="ppt-header-right">
        <span class="ppt-brand-name">ATOMIC PATHSHALA</span>
        ${logoImg}
      </div>
    </header>
  `;
}

function renderCustomSlideHtml(
  page: CustomPageItem,
  logoDataUrl: string | null
): string {
  if (page.layoutMode === "FULL_IMAGE" && page.imageDataUrl) {
    return `
      <section class="ppt-slide ppt-slide-full-img">
        <img src="${page.imageDataUrl}" alt="${escapeHtml(page.title)}" class="ppt-full-img" />
      </section>
    `;
  }

  if (page.placement === "FRONT") {
    const logoImg = logoDataUrl
      ? `<img src="${logoDataUrl}" alt="Atomic Pathshala" class="ppt-cover-logo" />`
      : "";
    const metaPairs: Array<[string, string]> = [];
    if (page.examName) metaPairs.push(["Exam", page.examName]);
    if (page.batchName) metaPairs.push(["Batch", page.batchName]);
    if (page.subject) metaPairs.push(["Subject", page.subject]);
    if (page.dateLabel) metaPairs.push(["Date", page.dateLabel]);

    const metaTable =
      metaPairs.length > 0
        ? `<table class="ppt-cover-meta"><tbody>${metaPairs
            .map(
              ([k, v]) =>
                `<tr><th>${escapeHtml(k)}</th><td class="${containsDevanagari(v) ? "lang-hi" : "lang-en"}">${escapeHtml(v)}</td></tr>`
            )
            .join("")}</tbody></table>`
        : "";

    return `
      <section class="ppt-slide ppt-cover-slide">
        <div class="ppt-cover-top">
          <span class="ppt-cover-brand">ATOMIC PATHSHALA</span>
          ${logoImg}
        </div>
        <div class="ppt-cover-body">
          <h1 class="ppt-cover-title ${containsDevanagari(page.title) ? "lang-hi" : "lang-en"}">${escapeHtml(page.title || "Practice Question Paper")}</h1>
          ${page.subtitle ? `<p class="ppt-cover-sub ${containsDevanagari(page.subtitle) ? "lang-hi" : "lang-en"}">${escapeHtml(page.subtitle)}</p>` : ""}
          ${metaTable}
          ${page.bodyText ? `<div class="ppt-cover-notes ${containsDevanagari(page.bodyText) ? "lang-hi" : "lang-en"}">${renderColumnBlocksHtml(page.bodyText, containsDevanagari(page.bodyText))}</div>` : ""}
        </div>
      </section>
    `;
  }

  const label = page.placement === "SECOND" ? "Instructions" : "Notes & Info";
  const isHiTitle = containsDevanagari(page.title || "");
  const isHiBody = containsDevanagari(page.bodyText || "");
  return `
    <section class="ppt-slide">
      ${renderHeaderHtml(label, logoDataUrl, page.subject || null)}
      <div class="ppt-body ppt-custom-body ${page.imageDataUrl ? "has-diagram" : ""}">
        <div class="ppt-custom-main">
          ${page.title ? `<h2 class="ppt-custom-title ${isHiTitle ? "lang-hi" : "lang-en"}">${escapeHtml(page.title)}</h2>` : ""}
          ${page.subtitle ? `<p class="ppt-custom-sub ${containsDevanagari(page.subtitle) ? "lang-hi" : "lang-en"}">${escapeHtml(page.subtitle)}</p>` : ""}
          ${page.bodyText ? renderColumnBlocksHtml(page.bodyText, isHiBody) : ""}
        </div>
        ${page.imageDataUrl ? `<div class="ppt-diagram"><img src="${page.imageDataUrl}" alt="Custom visual" /></div>` : ""}
      </div>
    </section>
  `;
}

function renderAnswerKeySlideHtml(
  item: Extract<PlannedDeckSlide, { kind: "ANSWER_KEY" }>,
  logoDataUrl: string | null
): string {
  const titleLabel =
    item.totalAnswerPages > 1
      ? `Answer Key (${item.pageIndex + 1}/${item.totalAnswerPages})`
      : "Answer Key";

  const rowsPerCol = 8;
  const colsHtml: string[] = [];
  for (let c = 0; c < 3; c++) {
    const slice = item.entries.slice(c * rowsPerCol, (c + 1) * rowsPerCol);
    if (slice.length === 0) continue;
    colsHtml.push(`
      <table class="ppt-ak-table">
        <thead>
          <tr>
            <th>${item.isBilingual ? "Q. No. / प्र.सं." : "Question No."}</th>
            <th>${item.isBilingual ? "Answer / उत्तर" : "Correct Answer"}</th>
          </tr>
        </thead>
        <tbody>
          ${slice
            .map(
              (e) => `
            <tr>
              <td class="ak-qno">${escapeHtml(e.displayNo)}</td>
              <td class="ak-ans ${e.verified ? "ok" : "review"}">${escapeHtml(e.correctAnswer)}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    `);
  }

  return `
    <section class="ppt-slide">
      ${renderHeaderHtml(titleLabel, logoDataUrl, item.isBilingual ? "उत्तर कुंजी" : null)}
      <div class="ppt-body ppt-ak-grid">
        ${colsHtml.join("")}
      </div>
    </section>
  `;
}

function renderQuestionSlideHtml(
  item: Extract<PlannedDeckSlide, { kind: "QUESTION" }>,
  logoDataUrl: string | null,
  diagramSrc: string | null
): string {
  const isBilingual = item.effectiveLanguage === "BILINGUAL" && Boolean(item.statementHi);
  const isSingleHi = item.effectiveLanguage === "HINDI";
  const fontPt = item.estimatedFontPt;

  const diagramHtml = diagramSrc
    ? `<div class="ppt-diagram"><img src="${diagramSrc}" alt="Diagram" /></div>`
    : "";

  let contentHtml = "";
  if (isBilingual) {
    contentHtml = `
      <div class="ppt-bilingual">
        <div class="ppt-col ppt-col-en" style="--q-pt: ${fontPt}pt">
          ${renderColumnBlocksHtml(item.statementEn, false)}
          ${renderOptionsHtml(item.optionsEn, false)}
        </div>
        <div class="ppt-col ppt-col-hi" style="--q-pt: ${fontPt + 1.8}pt">
          ${renderColumnBlocksHtml(item.statementHi ?? "", true)}
          ${renderOptionsHtml(
            item.optionsHi.length > 0 ? item.optionsHi : item.optionsEn,
            item.optionsHi.length > 0
          )}
        </div>
      </div>
    `;
  } else {
    const stmt = isSingleHi ? item.statementHi ?? "" : item.statementEn;
    const opts = isSingleHi ? item.optionsHi : item.optionsEn;
    const pt = isSingleHi ? fontPt + 1.8 : fontPt;
    contentHtml = `
      <div class="ppt-single" style="--q-pt: ${pt}pt">
        ${renderColumnBlocksHtml(stmt, isSingleHi)}
        ${renderOptionsHtml(opts, isSingleHi)}
      </div>
    `;
  }

  return `
    <section class="ppt-slide">
      ${renderHeaderHtml(item.headerTitle, logoDataUrl, item.sourceLabel)}
      <div class="ppt-body ${diagramHtml ? "has-diagram" : ""}">
        <div class="ppt-main-col">${contentHtml}</div>
        ${diagramHtml}
      </div>
    </section>
  `;
}

export async function generatePracticeQuestionsHtml(
  questions: PptQuestionItem[],
  settings: PptExportSettings,
  opts: {
    camDrawImages?: Record<string, string>;
    customPages?: CustomPageItem[];
    title?: string;
  } = {}
): Promise<{ html: string; slideCount: number }> {
  const customPages = opts.customPages ?? [];
  const deck = buildDeckPlan(questions, settings, customPages);
  const [fontCss, logoDataUrl, katexCss] = await Promise.all([
    getEmbeddedFontCss(),
    getLogoDataUrl(),
    getKatexCss(),
  ]);
  const camDrawImages = opts.camDrawImages ?? {};
  const docTitle = escapeHtml(opts.title || "Atomic Pathshala — Practice Question Paper");

  const slidesHtml = deck
    .map((item) => {
      if (item.kind === "CUSTOM") return renderCustomSlideHtml(item.page, logoDataUrl);
      if (item.kind === "ANSWER_KEY") return renderAnswerKeySlideHtml(item, logoDataUrl);
      const diag = camDrawImages[item.question.id] ?? item.question.imageUrl ?? null;
      return renderQuestionSlideHtml(item, logoDataUrl, diag);
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${docTitle}</title>
  <style>
    ${fontCss}
    ${katexCss}
    @page {
      size: ${SLIDE_WIDTH_IN}in ${SLIDE_HEIGHT_IN}in;
      margin: 0;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #000000;
      color: #ffffff;
      font-family: 'Times New Roman', serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .ppt-slide {
      width: ${SLIDE_WIDTH_IN}in;
      height: ${SLIDE_HEIGHT_IN}in;
      padding: 0.16in 0.42in 0.24in;
      background: #000000;
      color: #ffffff;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }
    .ppt-slide:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .ppt-slide-full-img {
      padding: 0;
      align-items: center;
      justify-content: center;
    }
    .ppt-full-img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .ppt-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid #27272a;
      padding-bottom: 0.08in;
      margin-bottom: 0.1in;
      flex-shrink: 0;
    }
    .ppt-header-left {
      display: flex;
      align-items: center;
      gap: 0.14in;
    }
    .ppt-q-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 2.05in;
      height: 0.36in;
      padding: 0 0.18in;
      border-radius: 0.08in;
      background: #f97316;
      color: #000000;
      font-family: 'Times New Roman', serif;
      font-weight: 700;
      font-size: 12pt;
    }
    .ppt-source-badge {
      display: inline-flex;
      align-items: center;
      height: 0.3in;
      padding: 0 0.14in;
      border-radius: 0.12in;
      border: 1px solid #facc15;
      color: #facc15;
      font-family: 'Times New Roman', serif;
      font-weight: 700;
      font-size: 9.5pt;
    }
    .ppt-header-right {
      display: flex;
      align-items: center;
      gap: 0.12in;
    }
    .ppt-brand-name {
      font-family: 'Times New Roman', serif;
      font-weight: 700;
      font-size: 11.5pt;
      color: #ffffff;
      letter-spacing: 0.5px;
    }
    .ppt-logo {
      height: 0.46in;
      width: auto;
      object-fit: contain;
    }
    .ppt-body {
      flex: 1;
      min-height: 0;
      display: flex;
      gap: 0.24in;
      align-items: flex-start;
      overflow: hidden;
    }
    .ppt-body.has-diagram .ppt-main-col,
    .ppt-body.has-diagram .ppt-custom-main {
      flex: 1;
      min-width: 0;
    }
    .ppt-main-col, .ppt-custom-main {
      width: 100%;
      min-width: 0;
    }
    .ppt-diagram {
      width: 3.45in;
      flex-shrink: 0;
      display: flex;
      justify-content: center;
      align-items: flex-start;
    }
    .ppt-diagram img {
      max-width: 100%;
      max-height: 2.65in;
      object-fit: contain;
      background: #ffffff;
      border-radius: 4px;
      padding: 4px;
    }
    .ppt-bilingual {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.28in;
      width: 100%;
      align-items: start;
    }
    .ppt-col {
      min-width: 0;
      overflow: hidden;
    }
    .ppt-col-en {
      border-right: 1px solid #27272a;
      padding-right: 0.14in;
    }
    .lang-en {
      font-family: 'Times New Roman', serif;
      font-size: var(--q-pt, 13pt);
      line-height: 1.28;
    }
    .lang-hi {
      font-family: 'Kokila', 'Noto Serif Devanagari', serif;
      font-size: var(--q-pt, 15pt);
      line-height: 1.24;
    }
    .ppt-text {
      margin-bottom: 0.08in;
      word-break: break-word;
    }
    .ppt-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      margin: 0.06in 0 0.09in;
    }
    .ppt-table th, .ppt-table td {
      border: 1px solid #52525b;
      padding: 0.04in 0.08in;
      vertical-align: middle;
      word-break: break-word;
    }
    .ppt-table th {
      background: #18181b;
      color: #f97316;
      font-weight: 700;
      text-align: left;
    }
    .ppt-match-table {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ppt-match-table th, .ppt-match-table td {
      vertical-align: top;
    }
    .ppt-match-table th { text-align: center; }
    .ppt-match-table .ppt-match-label {
      width: 1%;
      white-space: nowrap;
      text-align: center;
      font-weight: 700;
    }
    .ppt-options {
      margin-top: 0.08in;
      display: flex;
      flex-direction: column;
      gap: 0.06in;
    }
    .ppt-opt {
      display: flex;
      align-items: flex-start;
      gap: 0.09in;
    }
    .ppt-opt-badge {
      width: 0.23in;
      height: 0.23in;
      border-radius: 9999px;
      background: #f97316;
      color: #000000;
      font-family: 'Times New Roman', serif;
      font-weight: 700;
      font-size: 9.5pt;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      margin-top: 0.02in;
    }
    .ppt-opt-text {
      min-width: 0;
      word-break: break-word;
    }
    /* Cover Page */
    .ppt-cover-slide {
      padding: 0.45in 0.7in;
      justify-content: flex-start;
    }
    .ppt-cover-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1.5px solid #27272a;
      padding-bottom: 0.14in;
    }
    .ppt-cover-brand {
      font-family: 'Times New Roman', serif;
      font-size: 16pt;
      font-weight: 700;
      color: #f97316;
      letter-spacing: 1px;
    }
    .ppt-cover-logo {
      height: 0.85in;
      width: auto;
      object-fit: contain;
    }
    .ppt-cover-body {
      padding-top: 0.45in;
    }
    .ppt-cover-title {
      font-size: 32pt;
      font-weight: 700;
      margin: 0 0 0.16in;
      color: #ffffff;
    }
    .ppt-cover-sub {
      font-size: 18pt;
      color: #a1a1aa;
      margin: 0 0 0.3in;
    }
    .ppt-cover-meta {
      width: 7.4in;
      border-collapse: collapse;
      margin-bottom: 0.25in;
    }
    .ppt-cover-meta th, .ppt-cover-meta td {
      border: 1px solid #52525b;
      padding: 0.08in 0.14in;
      text-align: left;
      font-size: 13pt;
    }
    .ppt-cover-meta th {
      width: 2.2in;
      background: #18181b;
      color: #f97316;
    }
    .ppt-custom-title {
      font-size: 18pt;
      font-weight: 700;
      color: #f97316;
      margin: 0 0 0.08in;
    }
    .ppt-custom-sub {
      font-size: 13pt;
      color: #a1a1aa;
      margin: 0 0 0.14in;
    }
    /* Answer Key */
    .ppt-ak-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 0.32in;
      align-items: start;
      padding-top: 0.1in;
    }
    .ppt-ak-table {
      width: 100%;
      border-collapse: collapse;
      font-family: 'Times New Roman', serif;
    }
    .ppt-ak-table th, .ppt-ak-table td {
      border: 1px solid #52525b;
      padding: 0.09in 0.1in;
      text-align: center;
      font-size: 11.5pt;
    }
    .ppt-ak-table th {
      background: #f97316;
      color: #000000;
      border-color: #f97316;
      font-weight: 700;
    }
    .ppt-ak-table .ak-qno { font-weight: 700; color: #ffffff; }
    .ppt-ak-table .ak-ans { font-weight: 700; }
    .ppt-ak-table .ak-ans.ok { color: #facc15; }
    .ppt-ak-table .ak-ans.review { color: #f87171; }
  </style>
</head>
<body>
  ${slidesHtml}
  <script>
    (function fitSlides() {
      var slides = document.querySelectorAll('.ppt-slide');
      for (var i = 0; i < slides.length; i++) {
        var slide = slides[i];
        var body = slide.querySelector('.ppt-body');
        if (!body) continue;
        // Safety auto-scale if a dense question still slightly exceeds 16:9 body height
        var availH = body.clientHeight;
        var contentH = body.scrollHeight;
        if (availH > 0 && contentH > availH + 2) {
          var scale = Math.max(0.76, (availH - 4) / contentH);
          var main = body.querySelector('.ppt-main-col, .ppt-custom-main');
          if (main) {
            main.style.transformOrigin = 'top left';
            main.style.transform = 'scale(' + scale.toFixed(3) + ')';
            main.style.width = (100 / scale).toFixed(2) + '%';
          }
        }
      }
      document.documentElement.classList.add('booklet-ready');
    })();
  </script>
</body>
</html>`;

  return { html, slideCount: deck.length };
}

export async function renderQuestionsToPdf(
  questions: PptQuestionItem[],
  settings: PptExportSettings,
  opts: {
    camDrawImages?: Record<string, string>;
    customPages?: CustomPageItem[];
    origin?: string;
    cookie?: string | null;
    title?: string;
  } = {}
): Promise<Buffer> {
  const { html } = await generatePracticeQuestionsHtml(questions, settings, opts);
  const inlined = opts.origin
    ? await inlineBookletImages(html, { origin: opts.origin, cookie: opts.cookie })
    : html;
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
    await page.emulateMediaType("print");
    await page.setContent(inlined, { waitUntil: "load", timeout: 45_000 });
    await page.waitForSelector("html.booklet-ready", { timeout: 30_000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        Array.from(document.images).map((img) =>
          img.complete ? null : new Promise((r) => ((img.onload = r), (img.onerror = r)))
        )
      );
    });
    const pdf = await page.pdf({
      width: `${SLIDE_WIDTH_IN}in`,
      height: `${SLIDE_HEIGHT_IN}in`,
      printBackground: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      timeout: 45_000,
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}
