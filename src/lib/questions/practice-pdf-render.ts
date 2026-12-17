import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";
import {
  buildSlidePlan,
  type PptExportSettings,
  type PlannedOption,
  type PlannedSlide,
} from "@/lib/questions/question-ppt-plan";
import {
  containsDevanagari,
  parseQuestionBlocks,
  type QuestionContentBlock,
} from "@/lib/questions/question-layout";
import { renderFormulaContent } from "@/lib/test-portal/formula";
import { launchBrowser } from "@/lib/pdf/html-to-pdf";
import { inlineBookletImages } from "@/lib/pdf/inline-images";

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
    // Rewrite relative url(fonts/...) to CDN so Puppeteer setContent() never hangs on about:blank
    cachedKatexCss = raw.replace(/url\(fonts\//g, "url(https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/");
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

function renderTableBlockHtml(block: Extract<QuestionContentBlock, { type: "table" }>, isHindi: boolean): string {
  const cls = block.isMatchColumn ? "q-table q-match-table" : "q-table";
  const langCls = isHindi ? "lang-hi" : "lang-en";
  const thead =
    block.headers.length > 0
      ? `<thead><tr>${block.headers
          .map((h) => `<th class="${containsDevanagari(h) ? "lang-hi" : "lang-en"}">${renderRichHtml(h)}</th>`)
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
      return `<div class="q-text ${langCls}">${renderRichHtml(b.content)}</div>`;
    })
    .join("");
}

function renderOptionsHtml(options: PlannedOption[], isHindi: boolean): string {
  if (options.length === 0) return "";
  const langCls = isHindi ? "lang-hi" : "lang-en";
  const totalLen = options.reduce((acc, o) => acc + o.text.length, 0);
  const twoCol = totalLen < 160 && options.every((o) => !o.text.includes("\n") && o.text.length < 48);
  return `<div class="q-options ${twoCol ? "q-options-2col" : "q-options-1col"} ${langCls}">
    ${options
      .map(
        (o) =>
          `<div class="q-opt"><span class="q-opt-label">(${escapeHtml(o.marker)})</span><span class="q-opt-body">${renderRichHtml(o.text)}</span></div>`
      )
      .join("")}
  </div>`;
}

function buildQuestionCardHtml(
  slide: PlannedSlide,
  logoDataUrl: string | null,
  diagramSrc: string | null
): string {
  const isBilingual = slide.effectiveLanguage === "BILINGUAL" && Boolean(slide.statementHi);
  const isSingleHi = slide.effectiveLanguage === "HINDI";

  const logoHtml = logoDataUrl
    ? `<img src="${logoDataUrl}" alt="Atomic Pathshala" class="q-logo" />`
    : `<span class="q-brand-fallback">ATOMIC PATHSHALA</span>`;

  const diagramHtml = diagramSrc
    ? `<div class="q-diagram"><img src="${diagramSrc}" alt="Diagram" /></div>`
    : "";

  const sourceBadge = slide.sourceLabel
    ? `<span class="q-source">${escapeHtml(slide.sourceLabel)}</span>`
    : "";

  let bodyHtml = "";
  if (isBilingual) {
    const enHtml = renderColumnBlocksHtml(slide.statementEn, false);
    const hiHtml = renderColumnBlocksHtml(slide.statementHi ?? "", true);
    const enOpts = renderOptionsHtml(slide.optionsEn, false);
    const hiOpts = renderOptionsHtml(
      slide.optionsHi.length > 0 ? slide.optionsHi : slide.optionsEn,
      slide.optionsHi.length > 0
    );
    bodyHtml = `
      <div class="q-bilingual-grid">
        <div class="q-col q-col-en">
          ${enHtml}
          ${enOpts}
        </div>
        <div class="q-col q-col-hi">
          ${hiHtml}
          ${hiOpts}
        </div>
      </div>
      ${diagramHtml}
    `;
  } else {
    const stmt = isSingleHi ? slide.statementHi ?? "" : slide.statementEn;
    const opts = isSingleHi ? slide.optionsHi : slide.optionsEn;
    bodyHtml = `
      <div class="q-single-wrap ${diagramHtml ? "has-diagram" : ""}">
        <div class="q-single-main">
          ${renderColumnBlocksHtml(stmt, isSingleHi)}
          ${renderOptionsHtml(opts, isSingleHi)}
        </div>
        ${diagramHtml}
      </div>
    `;
  }

  return `
    <article class="q-card" data-qnum="${slide.questionIndex + 1}">
      <header class="q-card-header">
        <div class="q-header-left">
          ${logoHtml}
          <span class="q-brand-text">ATOMIC PATHSHALA</span>
          ${sourceBadge}
        </div>
        <div class="q-num-box">${escapeHtml(slide.headerTitle)}</div>
      </header>
      <div class="q-card-body">
        ${bodyHtml}
      </div>
    </article>
  `;
}

export async function generatePracticeQuestionsHtml(
  questions: PptQuestionItem[],
  settings: PptExportSettings,
  opts: { camDrawImages?: Record<string, string>; title?: string } = {}
): Promise<string> {
  const slides = buildSlidePlan(questions, settings);
  const [fontCss, logoDataUrl, katexCss] = await Promise.all([
    getEmbeddedFontCss(),
    getLogoDataUrl(),
    getKatexCss(),
  ]);
  const camDrawImages = opts.camDrawImages ?? {};
  const docTitle = escapeHtml(opts.title || "Atomic Pathshala — Practice Questions");

  const cardsHtml = slides
    .map((s) => {
      const diag = camDrawImages[s.question.id] ?? s.question.imageUrl ?? null;
      return buildQuestionCardHtml(s, logoDataUrl, diag);
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${docTitle}</title>
  <style>
    ${fontCss}
    ${katexCss}
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Times New Roman', serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .lang-en {
      font-family: 'Times New Roman', serif;
      font-size: 10pt;
      line-height: 1.32;
    }
    .lang-hi {
      font-family: 'Kokila', 'Noto Serif Devanagari', serif;
      font-size: 12.5pt;
      line-height: 1.28;
    }
    .sheet-page {
      width: 210mm;
      height: 297mm;
      padding: 9mm 10mm 9mm;
      display: flex;
      flex-direction: column;
      gap: 5px;
      page-break-after: always;
      break-after: page;
      overflow: hidden;
      background: #ffffff;
    }
    .sheet-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .sheet-page-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 3px;
      margin-bottom: 3px;
      font-family: 'Times New Roman', serif;
      font-size: 8.5pt;
      color: #475569;
    }
    .sheet-page-bar strong { color: #0f172a; }
    .q-card {
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      padding: 6px 9px;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .q-card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 4px;
      margin-bottom: 5px;
    }
    .q-header-left {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .q-logo {
      height: 18px;
      width: auto;
      object-fit: contain;
      display: block;
    }
    .q-brand-text {
      font-family: 'Times New Roman', serif;
      font-weight: 700;
      font-size: 8.5pt;
      letter-spacing: 0.4px;
      color: #1e293b;
    }
    .q-source {
      font-family: 'Times New Roman', serif;
      font-size: 7.5pt;
      font-weight: 700;
      color: #b45309;
      background: #fef3c7;
      border: 1px solid #fcd34d;
      border-radius: 3px;
      padding: 0 5px;
    }
    .q-num-box {
      font-family: 'Times New Roman', serif;
      font-size: 8.5pt;
      font-weight: 700;
      color: #0f172a;
      background: #fff7ed;
      border: 1px solid #f97316;
      border-radius: 4px;
      padding: 1px 7px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .q-bilingual-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      align-items: start;
    }
    .q-col-en {
      border-right: 1px solid #e2e8f0;
      padding-right: 8px;
    }
    .q-col-hi {
      padding-left: 2px;
    }
    .q-single-wrap.has-diagram {
      display: grid;
      grid-template-columns: 1fr 145px;
      gap: 10px;
      align-items: start;
    }
    .q-text {
      margin-bottom: 4px;
      word-break: break-word;
    }
    .q-table {
      width: 100%;
      border-collapse: collapse;
      margin: 4px 0 5px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .q-table th, .q-table td {
      border: 1px solid #94a3b8;
      padding: 2.5px 5px;
      vertical-align: top;
      text-align: left;
    }
    .q-table th {
      background: #f1f5f9;
      font-weight: 700;
    }
    .q-options {
      margin-top: 4px;
      display: grid;
      gap: 2.5px 10px;
    }
    .q-options-2col {
      grid-template-columns: 1fr 1fr;
    }
    .q-options-1col {
      grid-template-columns: 1fr;
    }
    .q-opt {
      display: flex;
      align-items: baseline;
      gap: 4px;
    }
    .q-opt-label {
      font-family: 'Times New Roman', serif;
      font-weight: 700;
      font-size: 9.5pt;
      flex-shrink: 0;
    }
    .q-opt-body {
      min-width: 0;
      word-break: break-word;
    }
    .q-diagram {
      margin-top: 4px;
      text-align: center;
    }
    .q-diagram img {
      max-width: 100%;
      max-height: 115px;
      object-fit: contain;
    }
  </style>
</head>
<body>
  <div id="staging-root" style="width: 190mm; padding: 0; margin: 0 auto;">
    ${cardsHtml}
  </div>
  <div id="paginated-root"></div>
  <script>
    (function paginate() {
      var staging = document.getElementById('staging-root');
      var out = document.getElementById('paginated-root');
      if (!staging || !out) {
        document.documentElement.classList.add('booklet-ready');
        return;
      }
      var cards = Array.prototype.slice.call(staging.querySelectorAll('.q-card'));
      // Usable A4 height inside 9mm top/bottom padding (~1055px at 96dpi, minus 28px page bar)
      var MAX_PAGE_CONTENT_PX = 995;
      var pages = [];
      var currentPageCards = [];
      var currentHeight = 0;

      for (var i = 0; i < cards.length; i++) {
        var card = cards[i];
        var h = card.getBoundingClientRect().height + 6;
        if (currentPageCards.length > 0 && currentHeight + h > MAX_PAGE_CONTENT_PX) {
          pages.push(currentPageCards);
          currentPageCards = [card];
          currentHeight = h;
        } else {
          currentPageCards.push(card);
          currentHeight += h;
        }
      }
      if (currentPageCards.length > 0) {
        pages.push(currentPageCards);
      }

      for (var p = 0; p < pages.length; p++) {
        var pageEl = document.createElement('section');
        pageEl.className = 'sheet-page';
        var bar = document.createElement('div');
        bar.className = 'sheet-page-bar';
        bar.innerHTML = '<strong>ATOMIC PATHSHALA — Practice Question Sheet</strong><span>Page ' + (p + 1) + ' of ' + pages.length + '</span>';
        pageEl.appendChild(bar);
        for (var j = 0; j < pages[p].length; j++) {
          pageEl.appendChild(pages[p][j]);
        }
        out.appendChild(pageEl);
      }
      staging.remove();
      document.documentElement.classList.add('booklet-ready');
    })();
  </script>
</body>
</html>`;
}

export async function renderQuestionsToPdf(
  questions: PptQuestionItem[],
  settings: PptExportSettings,
  opts: { camDrawImages?: Record<string, string>; origin?: string; cookie?: string | null; title?: string } = {}
): Promise<Buffer> {
  const html = await generatePracticeQuestionsHtml(questions, settings, opts);
  const inlined = opts.origin
    ? await inlineBookletImages(html, { origin: opts.origin, cookie: opts.cookie })
    : html;
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.emulateMediaType("print");
    await page.setContent(inlined, { waitUntil: "load", timeout: 30_000 });
    await page.waitForSelector("html.booklet-ready", { timeout: 30_000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        Array.from(document.images).map((img) =>
          img.complete ? null : new Promise((r) => ((img.onload = r), (img.onerror = r)))
        )
      );
    });
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 30_000 });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}
