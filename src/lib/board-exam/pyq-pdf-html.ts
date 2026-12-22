import katex from "katex";
import { getEmbeddedKatexCss, getEmbeddedPdfFontsCss } from "@/lib/pdf/embedded-fonts";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderLatexInText(input?: string | null): string {
  if (!input) return "";
  // Split on $$...$$ first, then $...$
  const blockParts = input.split(/(\$\$[\s\S]+?\$\$)/g);
  return blockParts
    .map((part) => {
      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
        const expr = part.slice(2, -2).trim();
        try {
          return katex.renderToString(expr, { displayMode: true, throwOnError: false });
        } catch {
          return escapeHtml(part);
        }
      }
      const inlineParts = part.split(/(\$[^$\n]+?\$)/g);
      return inlineParts
        .map((sub) => {
          if (sub.startsWith("$") && sub.endsWith("$") && sub.length > 2) {
            const expr = sub.slice(1, -1).trim();
            try {
              return katex.renderToString(expr, { displayMode: false, throwOnError: false });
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

export function buildPyqPaperHtml(pyq: any, logoUrl?: string | null): string {
  const sp = pyq.sourcePaper;
  const fontsCss = getEmbeddedPdfFontsCss();
  const katexCss = getEmbeddedKatexCss();

  const instructions: any[] = Array.isArray(sp.instructionsJson) ? sp.instructionsJson : [];
  const sectionsMeta: any[] = Array.isArray(sp.sectionsMetaJson) ? sp.sectionsMetaJson : [];
  const allQuestions: any[] = Array.isArray(sp.questions) ? sp.questions : [];

  const questionsBySection = new Map<string, any[]>();
  for (const q of allQuestions) {
    const list = questionsBySection.get(q.sectionCode) || [];
    list.push(q);
    questionsBySection.set(q.sectionCode, list);
  }

  const orderedSectionCodes =
    sectionsMeta.length > 0
      ? sectionsMeta.map((s) => s.code)
      : Array.from(questionsBySection.keys());

  const instructionsHtml = instructions.length
    ? `<div class="instructions-box">
        <div class="instructions-title">General Instructions / परीक्षार्थियों के लिए सामान्य निर्देश :</div>
        <ol class="instructions-list">
          ${instructions
            .map(
              (ins) =>
                `<li>${ins.hi ? `<span class="hi">${renderLatexInText(ins.hi)}</span>` : ""}${
                  ins.hi && ins.en ? "<br/>" : ""
                }${ins.en ? `<span class="en">${renderLatexInText(ins.en)}</span>` : ""}</li>`
            )
            .join("")}
        </ol>
      </div>`
    : "";

  const sectionsHtml = orderedSectionCodes
    .map((secCode) => {
      const meta = sectionsMeta.find((s) => s.code === secCode) || {};
      const qs = questionsBySection.get(secCode) || [];
      if (qs.length === 0) return "";

      const qsHtml = qs
        .map((q) => {
          const opts: any[] = Array.isArray(q.options) ? q.options : [];
          const subParts: any[] = Array.isArray(q.subPartsJson) ? q.subPartsJson : [];
          const choices: any[] = Array.isArray(q.choicesJson) ? q.choicesJson : [];
          const matchA: any[] = Array.isArray(q.matchListAJson) ? q.matchListAJson : [];
          const matchB: any[] = Array.isArray(q.matchListBJson) ? q.matchListBJson : [];
          const orAlt = q.orAlternativeJson;

          const optionsHtml = opts.length
            ? `<div class="options-grid">
                ${opts
                  .map(
                    (o) => `<div class="option-item">
                      <span class="opt-label">(${escapeHtml(o.label)})</span>
                      <span class="opt-text">${
                        o.textHi ? `<span class="hi">${renderLatexInText(o.textHi)}</span>` : ""
                      }${o.textHi && o.textEn ? " / " : ""}${
                        o.textEn ? `<span class="en">${renderLatexInText(o.textEn)}</span>` : ""
                      }</span>
                    </div>`
                  )
                  .join("")}
              </div>`
            : "";

          const subPartsHtml = subParts.length
            ? `<div class="subparts">
                ${subParts
                  .map(
                    (spItem) => `<div class="subpart-row">
                      <span class="sp-label">(${escapeHtml(String(spItem.label || ""))})</span>
                      <span>${spItem.textHi ? `<span class="hi">${renderLatexInText(spItem.textHi)}</span> ` : ""}${
                      spItem.textEn ? `<span class="en">${renderLatexInText(spItem.textEn)}</span>` : ""
                    }</span>
                      ${spItem.marks ? `<span class="sp-marks">[${spItem.marks}]</span>` : ""}
                    </div>`
                  )
                  .join("")}
              </div>`
            : "";

          const choicesHtml = choices.length
            ? `<div class="choices-list">
                ${choices
                  .map((c) => {
                    const cMatchA: any[] = Array.isArray(c.matchListA) ? c.matchListA : [];
                    const cMatchB: any[] = Array.isArray(c.matchListB) ? c.matchListB : [];
                    const cMatchHtml =
                      cMatchA.length && cMatchB.length
                        ? `<table class="match-table">
                            <thead><tr><th>List-A</th><th>List-B</th></tr></thead>
                            <tbody>
                              ${cMatchA
                                .map(
                                  (a, idx) =>
                                    `<tr><td>(${escapeHtml(String(a.key))}) ${renderLatexInText(a.text)}</td><td>(${escapeHtml(
                                      String(cMatchB[idx]?.key || "")
                                    )}) ${renderLatexInText(cMatchB[idx]?.text || "")}</td></tr>`
                                )
                                .join("")}
                            </tbody>
                          </table>`
                        : "";
                    return `<div class="choice-item">
                      <span class="choice-label">(${escapeHtml(String(c.label || ""))})</span>
                      <span>${c.textHi ? `<span class="hi">${renderLatexInText(c.textHi)}</span>` : ""}${
                      c.textHi && c.textEn ? " / " : ""
                    }${c.textEn ? `<span class="en">${renderLatexInText(c.textEn)}</span>` : ""}</span>
                      ${cMatchHtml}
                    </div>`;
                  })
                  .join("")}
              </div>`
            : "";

          const matchHtml =
            matchA.length && matchB.length
              ? `<table class="match-table">
                  <thead><tr><th>List-A</th><th>List-B</th></tr></thead>
                  <tbody>
                    ${matchA
                      .map(
                        (a, idx) =>
                          `<tr><td>(${escapeHtml(String(a.key))}) ${renderLatexInText(a.text)}</td><td>(${escapeHtml(
                            String(matchB[idx]?.key || "")
                          )}) ${renderLatexInText(matchB[idx]?.text || "")}</td></tr>`
                      )
                      .join("")}
                  </tbody>
                </table>`
              : "";

          const orHtml = orAlt
            ? `<div class="or-block">
                <div class="or-divider">OR / अथवा</div>
                <div>${orAlt.textHi ? `<div class="hi">${renderLatexInText(orAlt.textHi)}</div>` : ""}${
                orAlt.textEn ? `<div class="en">${renderLatexInText(orAlt.textEn)}</div>` : ""
              }</div>
              </div>`
            : "";

          const diagramNote = q.hasDiagram
            ? `<div class="diagram-note">[Figure / Diagram in Original Paper${
                q.diagramDescription ? `: ${escapeHtml(q.diagramDescription)}` : ""
              }]</div>`
            : "";

          return `<div class="question-block">
            <div class="q-header">
              <span class="q-num">Q.${q.questionNumber}</span>
              <span class="q-marks">${q.marksBreakdown ? escapeHtml(q.marksBreakdown) : `[${q.marks} Mark${q.marks > 1 ? "s" : ""}]`}</span>
            </div>
            <div class="q-body">
              ${q.passageHi ? `<div class="passage hi">${renderLatexInText(q.passageHi)}</div>` : ""}
              ${q.passageEn ? `<div class="passage en">${renderLatexInText(q.passageEn)}</div>` : ""}
              ${q.textHi ? `<div class="q-text hi">${renderLatexInText(q.textHi)}</div>` : ""}
              ${q.textEn ? `<div class="q-text en">${renderLatexInText(q.textEn)}</div>` : ""}
              ${diagramNote}
              ${optionsHtml}
              ${subPartsHtml}
              ${choicesHtml}
              ${matchHtml}
              ${orHtml}
            </div>
          </div>`;
        })
        .join("");

      return `<section class="paper-section">
        <div class="section-banner">
          ${meta.titleHi ? `<div class="sec-title hi">${renderLatexInText(meta.titleHi)}</div>` : ""}
          <div class="sec-title en">${renderLatexInText(meta.titleEn || secCode)}</div>
          ${meta.instructionHi ? `<div class="sec-inst hi">${renderLatexInText(meta.instructionHi)}</div>` : ""}
          ${meta.instructionEn ? `<div class="sec-inst en">${renderLatexInText(meta.instructionEn)}</div>` : ""}
        </div>
        ${qsHtml}
      </section>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(sp.title)}</title>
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
      line-height: 1.45;
      color: #111827;
      margin: 0;
      padding: 0;
    }
    .hi {
      font-family: 'Kokila', 'Times New Roman', serif;
      font-size: 12.2pt;
    }
    .en {
      font-family: 'Times New Roman', serif;
    }
    .brand-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1.5px solid #1e293b;
      padding-bottom: 6px;
      margin-bottom: 10px;
      font-size: 9pt;
      color: #334155;
    }
    .brand-name {
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #0f172a;
      text-transform: uppercase;
    }
    .paper-header {
      text-align: center;
      border: 1.5px solid #0f172a;
      padding: 10px 14px;
      margin-bottom: 12px;
      background: #f8fafc;
    }
    .board-title {
      font-size: 13pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .exam-title {
      font-size: 11.5pt;
      font-weight: 700;
      margin-top: 2px;
    }
    .subject-title {
      font-size: 12pt;
      font-weight: 700;
      margin-top: 4px;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 8px;
      padding-top: 6px;
      border-top: 1px dashed #94a3b8;
      font-size: 10pt;
      font-weight: 600;
    }
    .instructions-box {
      border: 1px solid #cbd5e1;
      padding: 8px 12px;
      margin-bottom: 14px;
      background: #ffffff;
    }
    .instructions-title {
      font-weight: 700;
      margin-bottom: 4px;
      text-decoration: underline;
    }
    .instructions-list {
      margin: 0;
      padding-left: 18px;
      font-size: 10pt;
    }
    .instructions-list li {
      margin-bottom: 3px;
    }
    .section-banner {
      background: #f1f5f9;
      border-top: 1.5px solid #0f172a;
      border-bottom: 1.5px solid #0f172a;
      padding: 6px 10px;
      margin: 14px 0 10px 0;
      text-align: center;
      break-after: avoid;
    }
    .sec-title {
      font-weight: 700;
      font-size: 11.5pt;
    }
    .sec-inst {
      font-size: 9.8pt;
      color: #334155;
      margin-top: 2px;
    }
    .question-block {
      break-inside: avoid;
      margin-bottom: 11px;
      padding-bottom: 8px;
      border-bottom: 0.5px solid #e2e8f0;
    }
    .q-header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 2px;
    }
    .q-num {
      font-weight: 700;
      font-size: 11pt;
    }
    .q-marks {
      font-size: 9.5pt;
      font-weight: 700;
      color: #334155;
    }
    .q-text {
      margin-bottom: 3px;
    }
    .options-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 16px;
      margin-top: 4px;
      padding-left: 10px;
    }
    .option-item {
      font-size: 10.5pt;
    }
    .opt-label {
      font-weight: 700;
      margin-right: 4px;
    }
    .choices-list, .subparts {
      padding-left: 14px;
      margin-top: 4px;
    }
    .choice-item, .subpart-row {
      margin-bottom: 3px;
    }
    .choice-label, .sp-label {
      font-weight: 700;
      margin-right: 4px;
    }
    .sp-marks {
      font-weight: 600;
      margin-left: 6px;
      font-size: 9.5pt;
    }
    .or-block {
      margin-top: 6px;
      padding: 5px 8px;
      border-left: 2px solid #64748b;
      background: #f8fafc;
    }
    .or-divider {
      font-weight: 700;
      font-size: 9.5pt;
      text-align: center;
      margin-bottom: 3px;
      color: #475569;
    }
    .match-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 5px;
      font-size: 10pt;
    }
    .match-table th, .match-table td {
      border: 1px solid #cbd5e1;
      padding: 3px 6px;
      text-align: left;
    }
    .diagram-note {
      font-style: italic;
      font-size: 9.5pt;
      color: #475569;
      margin: 3px 0;
    }
    .passage {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      padding: 6px 8px;
      margin-bottom: 5px;
    }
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
    .brand-logo-wrap {
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .brand-logo-img {
      height: 22px;
      width: auto;
      object-fit: contain;
    }
  </style>
</head>
<body>
  <div class="page-watermark">
    ${logoUrl ? `<img class="watermark-logo" src="${logoUrl}" alt="" />` : `<div class="watermark-text">ATOMIC PATHSHALA</div>`}
  </div>
  <div class="content-layer">
  <div class="brand-bar">
    <span class="brand-logo-wrap">
      ${logoUrl ? `<img class="brand-logo-img" src="${logoUrl}" alt="Atomic Pathshala" />` : ""}
      <span class="brand-name">Atomic Pathshala — Previous Year Question Paper Archive</span>
    </span>
    <span>Student Reproduction Copy (Original BSEB Academic Content Preserved)</span>
  </div>
  <div class="paper-header">
    <div class="board-title">${escapeHtml(pyq.board?.name || "Bihar School Examination Board (BSEB)")}</div>
    <div class="exam-title">${escapeHtml(sp.examination)}</div>
    <div class="subject-title">${escapeHtml(pyq.boardClass?.name || "Class 12")} — ${escapeHtml(
      pyq.boardSubject?.name || sp.title
    )} (Subject Code: ${escapeHtml(sp.subjectCode)})</div>
    <div class="meta-row">
      <span>Year: ${pyq.year}</span>
      <span>Set: ${escapeHtml(sp.setCode || "A")}</span>
      <span>Medium: ${escapeHtml(sp.medium)}</span>
      <span>Time: ${escapeHtml(sp.timeAllowed)}</span>
      <span>Full Marks: ${sp.fullMarks}</span>
    </div>
  </div>
  ${instructionsHtml}
  ${sectionsHtml}
  </div>
</body>
</html>`;
}
