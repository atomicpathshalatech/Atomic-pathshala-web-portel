import katex from "katex";
import { getEmbeddedKatexCss, getEmbeddedPdfFontsCss } from "@/lib/pdf/embedded-fonts";
import type { BoardPaper } from "@/lib/ai-chat/boardExam";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderLatex(input?: string | null): string {
  if (!input) return "";
  const blockParts = input.split(/(\$\$[\s\S]+?\$\$)/g);
  return blockParts
    .map((part) => {
      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
        try {
          return katex.renderToString(part.slice(2, -2).trim(), { displayMode: true, throwOnError: false });
        } catch {
          return escapeHtml(part);
        }
      }
      const inlineParts = part.split(/(\$[^$\n]+?\$)/g);
      return inlineParts
        .map((sub) => {
          if (sub.startsWith("$") && sub.endsWith("$") && sub.length > 2) {
            try {
              return katex.renderToString(sub.slice(1, -1).trim(), { displayMode: false, throwOnError: false });
            } catch {
              return escapeHtml(sub);
            }
          }
          return escapeHtml(sub).replace(/\n/g, "<br/>");
        })
        .join("");
    })
    .join("");
}

export function buildExpectedPaperPdfHtml(paper: BoardPaper, logoUrl?: string | null): string {
  const fontsCss = getEmbeddedPdfFontsCss();
  const katexCss = getEmbeddedKatexCss();
  const boardName = paper.boardLabel || paper.board;
  const paperLabel =
    paper.paperTypeLabel ||
    (paper.mode === "most_expected"
      ? "MOST EXPECTED MODEL PAPER — ATOMIC PATHSHALA"
      : paper.mode === "model_paper"
        ? "BOARD PATTERN MODEL PAPER — ATOMIC PATHSHALA"
        : "PYQ PRACTICE PAPER — ATOMIC PATHSHALA");

  const refCounts = paper.referenceAnalysis?.counts;
  const refSummaryLine = refCounts
    ? `References Analysed: ${refCounts.previousYearPapers} PYQ(s), ${refCounts.officialSamplePapers} Sample Paper(s), ${refCounts.syllabusDocuments} Syllabus Doc(s)`
    : "Prepared from Board Examination Pattern & Syllabus Guidelines";

  let lastSection = "";
  const questionsHtml = (paper.questions || [])
    .map((q) => {
      const showSection = q.sectionTitle && q.sectionTitle !== lastSection;
      if (q.sectionTitle) lastSection = q.sectionTitle;

      const sectionBanner = showSection
        ? `<div class="sec-banner">
            ${q.sectionTitleHi ? `<div class="sec-title hi">${renderLatex(q.sectionTitleHi)}</div>` : ""}
            <div class="sec-title en">${renderLatex(q.sectionTitle)}</div>
          </div>`
        : "";

      const renderSubParts = (parts: typeof q.subParts) =>
        (parts || [])
          .map((sp, idx) => {
            const showLabel = parts.length > 1;
            const optsEn = sp.options || [];
            const optsHi = sp.optionsHi || [];
            const optsHtml =
              optsEn.length > 0 || optsHi.length > 0
                ? `<div class="opts-grid">
                    ${(optsEn.length ? optsEn : optsHi)
                      .map((_, oIdx) => {
                        const letter = String.fromCharCode(65 + oIdx);
                        const hi = optsHi[oIdx];
                        const en = optsEn[oIdx];
                        return `<div class="opt-item">
                          <span class="opt-lbl">(${letter})</span>
                          ${hi ? `<span class="hi">${renderLatex(hi)}</span>` : ""}
                          ${hi && en ? " / " : ""}
                          ${en ? `<span class="en">${renderLatex(en)}</span>` : ""}
                        </div>`;
                      })
                      .join("")}
                  </div>`
                : "";

            return `<div class="subpart">
              <div class="sp-row">
                <div class="sp-body">
                  ${showLabel ? `<span class="sp-lbl">(${escapeHtml(sp.label || String.fromCharCode(97 + idx))})</span>` : ""}
                  ${sp.textHi ? `<div class="hi">${renderLatex(sp.textHi)}</div>` : ""}
                  ${sp.text ? `<div class="en">${renderLatex(sp.text)}</div>` : ""}
                </div>
                <div class="sp-marks">[${sp.marks}]</div>
              </div>
              ${optsHtml}
            </div>`;
          })
          .join("");

      const orHtml =
        Array.isArray(q.orAlternative) && q.orAlternative.length > 0
          ? `<div class="or-sep">OR / अथवा</div>${renderSubParts(q.orAlternative)}`
          : "";

      return `${sectionBanner}
        <div class="q-item">
          <div class="q-num-col">Q.${q.questionNumber}</div>
          <div class="q-content-col">
            ${renderSubParts(q.subParts)}
            ${orHtml}
          </div>
        </div>`;
    })
    .join("");

  const solutionsHtml = (paper.questions || [])
    .map((q) => {
      const renderSolList = (parts: typeof q.subParts, prefix = "") =>
        (parts || [])
          .map((sp, idx) => {
            const label = parts.length > 1 ? `(${sp.label || String.fromCharCode(97 + idx)}) ` : "";
            const ansChoice =
              typeof sp.correctIndex === "number" && sp.options?.[sp.correctIndex]
                ? `Correct Option: (${String.fromCharCode(65 + sp.correctIndex)}) ${sp.options[sp.correctIndex]}`
                : "";
            return `<div class="sol-entry">
              <div class="sol-q">Q.${q.questionNumber}${prefix} ${escapeHtml(label)}[${sp.marks}M] ${
              sp.topic ? `<span class="sol-meta">(${escapeHtml(sp.topic)}${sp.priority ? ` · ${sp.priority}` : ""})</span>` : ""
            }</div>
              ${ansChoice ? `<div class="sol-opt">${renderLatex(ansChoice)}</div>` : ""}
              ${sp.answerHi ? `<div class="sol-ans hi">${renderLatex(sp.answerHi)}</div>` : ""}
              ${sp.answer ? `<div class="sol-ans en">${renderLatex(sp.answer)}</div>` : ""}
            </div>`;
          })
          .join("");

      return `${renderSolList(q.subParts)}${
        q.orAlternative?.length ? renderSolList(q.orAlternative, " (OR)") : ""
      }`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(boardName)} — ${escapeHtml(paper.subject)}</title>
  <style>
    ${fontsCss}
    ${katexCss}
    @page {
      size: A4;
      margin: 16mm 14mm 16mm 14mm;
    }
    body {
      font-family: 'Times New Roman', 'Kokila', serif;
      font-size: 11pt;
      line-height: 1.42;
      color: #0f172a;
      margin: 0;
      padding: 0;
    }
    .hi { font-family: 'Kokila', 'Times New Roman', serif; font-size: 12.2pt; }
    .en { font-family: 'Times New Roman', serif; }

    /* WATERMARK (Same as Test PDF, slightly smaller 75mm) */
    .page-watermark {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      pointer-events: none;
      z-index: 0;
      user-select: none;
      white-space: nowrap;
    }
    .watermark-logo {
      display: block;
      width: 75mm;
      height: auto;
      opacity: 0.06;
    }
    .watermark-text {
      font-family: 'Times New Roman', serif;
      font-size: 32pt;
      font-weight: 900;
      color: rgba(0, 0, 0, 0.045);
      letter-spacing: 5px;
      text-transform: uppercase;
    }
    .content-layer {
      position: relative;
      z-index: 1;
    }

    /* FRONT PAGE */
    .front-page {
      page-break-after: always;
      min-height: 255mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      border: 2px solid #1d4ed8;
      padding: 16mm 14mm;
      box-sizing: border-box;
      background: linear-gradient(180deg, #eff6ff 0%, #ffffff 28%, #ffffff 100%);
    }
    .ap-brand-header {
      text-align: center;
      border-bottom: 2px solid #1d4ed8;
      padding-bottom: 12px;
    }
    .ap-official-logo {
      display: block;
      margin: 0 auto 8px auto;
      height: 54px;
      width: auto;
      object-fit: contain;
    }
    .ap-logo-mark {
      display: inline-block;
      background: #1d4ed8;
      color: #ffffff;
      font-weight: 700;
      font-size: 10pt;
      letter-spacing: 0.14em;
      padding: 4px 14px;
      border-radius: 4px;
      margin-bottom: 8px;
    }
    .ap-title {
      font-size: 22pt;
      font-weight: 700;
      color: #1e3a8a;
      letter-spacing: 0.06em;
      margin: 0;
    }
    .ap-tagline {
      font-size: 10.5pt;
      font-weight: 600;
      color: #2563eb;
      letter-spacing: 0.18em;
      margin-top: 4px;
      text-transform: uppercase;
    }
    .paper-badge {
      margin: 18px auto 0 auto;
      display: inline-block;
      background: #1e40af;
      color: #ffffff;
      padding: 7px 18px;
      font-size: 11pt;
      font-weight: 700;
      letter-spacing: 0.06em;
      border-radius: 4px;
    }
    .board-identity-box {
      border: 1.5px solid #0f172a;
      background: #ffffff;
      padding: 14px 18px;
      margin-top: 18px;
    }
    .identity-caption {
      font-size: 9pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #1d4ed8;
      margin-bottom: 6px;
    }
    .board-name {
      font-size: 15pt;
      font-weight: 700;
      color: #0f172a;
      text-align: center;
      margin-bottom: 4px;
    }
    .exam-session {
      font-size: 11.5pt;
      font-weight: 700;
      text-align: center;
      color: #334155;
      margin-bottom: 12px;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10.5pt;
    }
    .meta-table td {
      border: 1px solid #cbd5e1;
      padding: 6px 10px;
    }
    .meta-lbl {
      font-weight: 700;
      background: #f8fafc;
      width: 28%;
    }
    .instructions-panel {
      margin-top: 16px;
      border: 1px solid #cbd5e1;
      padding: 12px 16px;
      background: #f8fafc;
      font-size: 10pt;
    }
    .instructions-panel h4 {
      margin: 0 0 6px 0;
      font-size: 10.5pt;
      text-transform: uppercase;
      color: #1e3a8a;
    }
    .instructions-panel ul {
      margin: 0;
      padding-left: 18px;
    }
    .instructions-panel li {
      margin-bottom: 3px;
    }
    .authenticity-footer {
      border-top: 1.5px solid #cbd5e1;
      padding-top: 10px;
      font-size: 9pt;
      color: #475569;
      text-align: center;
      line-height: 1.4;
    }

    /* QUESTION PAGES (Clean Formal Board Style) */
    .sec-banner {
      border-top: 1.5px solid #0f172a;
      border-bottom: 1.5px solid #0f172a;
      padding: 5px 8px;
      margin: 14px 0 10px 0;
      text-align: center;
      background: #f8fafc;
      break-after: avoid;
    }
    .sec-title { font-weight: 700; font-size: 11.5pt; }
    .q-item {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      margin-bottom: 11px;
      padding-bottom: 8px;
      border-bottom: 0.5px solid #e2e8f0;
      break-inside: avoid;
    }
    .q-num-col {
      width: 34px;
      font-weight: 700;
      flex-shrink: 0;
    }
    .q-content-col {
      flex: 1;
      min-width: 0;
    }
    .subpart { margin-bottom: 5px; }
    .sp-row {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      align-items: flex-start;
    }
    .sp-body { flex: 1; min-width: 0; }
    .sp-lbl { font-weight: 700; margin-right: 4px; }
    .sp-marks {
      font-weight: 700;
      font-size: 10pt;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .opts-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 3px 16px;
      margin-top: 4px;
      padding-left: 10px;
    }
    .opt-item { font-size: 10.5pt; }
    .opt-lbl { font-weight: 700; margin-right: 4px; }
    .or-sep {
      text-align: center;
      font-weight: 700;
      font-size: 10pt;
      margin: 6px 0;
      color: #334155;
    }

    /* SOLUTIONS SECTION */
    .solutions-page {
      page-break-before: always;
    }
    .sol-header {
      text-align: center;
      border-bottom: 2px solid #1d4ed8;
      padding-bottom: 8px;
      margin-bottom: 14px;
    }
    .sol-header h2 {
      margin: 0;
      font-size: 14pt;
      color: #1e3a8a;
    }
    .sol-entry {
      margin-bottom: 12px;
      padding-bottom: 8px;
      border-bottom: 0.5px solid #cbd5e1;
      break-inside: avoid;
    }
    .sol-q {
      font-weight: 700;
      font-size: 10.5pt;
      color: #0f172a;
      margin-bottom: 3px;
    }
    .sol-meta {
      font-weight: 400;
      font-size: 9pt;
      color: #475569;
    }
    .sol-opt {
      font-weight: 700;
      color: #1e40af;
      font-size: 10pt;
      margin-bottom: 2px;
    }
    .sol-ans {
      font-size: 10.5pt;
      color: #1e293b;
      margin-top: 3px;
      line-height: 1.5;
    }
  </style>
</head>
<body>
  <div class="page-watermark">
    ${logoUrl ? `<img class="watermark-logo" src="${logoUrl}" alt="" />` : `<div class="watermark-text">ATOMIC PATHSHALA</div>`}
  </div>
  <div class="content-layer">
  <!-- FRONT PAGE -->
  <div class="front-page">
    <div>
      <div class="ap-brand-header">
        ${logoUrl ? `<img class="ap-official-logo" src="${logoUrl}" alt="Atomic Pathshala" />` : `<div class="ap-logo-mark">ATOMIC PATHSHALA</div>`}
        <h1 class="ap-title">ATOMIC PATHSHALA</h1>
        <div class="ap-tagline">Learn &bull; Explore &bull; Excel</div>
        <div><span class="paper-badge">${escapeHtml(paperLabel)}</span></div>
      </div>

      <div class="board-identity-box">
        <div class="identity-caption">Target Board Examination Pattern &amp; Identity</div>
        <div class="board-name">${escapeHtml(boardName)}</div>
        <div class="exam-session">${escapeHtml(paper.sessionLabel || "Upcoming Board Examination")}</div>
        <table class="meta-table">
          <tr>
            <td class="meta-lbl">Class</td>
            <td>Class ${escapeHtml(paper.className)}</td>
            <td class="meta-lbl">Subject</td>
            <td>${escapeHtml(paper.subject)}</td>
          </tr>
          <tr>
            <td class="meta-lbl">Full Marks</td>
            <td>${paper.totalMarks}</td>
            <td class="meta-lbl">Time Allowed</td>
            <td>${escapeHtml(paper.timeAllowed)}</td>
          </tr>
          <tr>
            <td class="meta-lbl">Medium</td>
            <td>${escapeHtml((paper.language || "Bilingual").toUpperCase())}</td>
            <td class="meta-lbl">Mode</td>
            <td>${escapeHtml(paper.mode.replace("_", " ").toUpperCase())}</td>
          </tr>
        </table>
      </div>

      <div class="instructions-panel">
        <h4>General Instructions for Candidates</h4>
        <ul>
          <li>All questions are structured strictly in accordance with the target board's applicable blueprint and marking scheme.</li>
          <li>Figures in the right-hand margin indicate full marks for each question.</li>
          <li>Internal choices (OR / अथवा) are provided in Long Answer sections as per board pattern.</li>
          <li>Detailed, marks-appropriate step-by-step solutions are provided at the end of this booklet.</li>
          <li>${escapeHtml(refSummaryLine)}</li>
        </ul>
      </div>
    </div>

    <div class="authenticity-footer">
      <strong>Prepared / Digitally Presented by Atomic Pathshala</strong><br/>
      Disclaimer: This is an AI-assisted evidence-based practice &amp; expected model paper generated for student preparation. It is NOT an officially issued Board examination paper.
    </div>
  </div>

  <!-- QUESTION PAGES -->
  <div class="questions-section">
    ${questionsHtml}
  </div>

  <!-- DETAILED SOLUTIONS -->
  <div class="solutions-page">
    <div class="sol-header">
      <h2>Detailed Marking-Scheme Solutions — ${escapeHtml(paper.subject)} (Class ${escapeHtml(paper.className)})</h2>
      <div style="font-size:9.5pt;color:#475569;">Prepared by Atomic Pathshala &bull; ${escapeHtml(boardName)}</div>
    </div>
    ${solutionsHtml}
  </div>
  </div>
</body>
</html>`;
}
