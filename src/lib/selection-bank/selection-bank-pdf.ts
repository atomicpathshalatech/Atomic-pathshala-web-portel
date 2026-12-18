import { formatSelectionBankReference } from "./constants";
import { renderFormulaContent } from "@/lib/test-portal/formula";

export type PdfLanguageMode = "EN" | "HI" | "BOTH";
export type PdfContentMode =
  | "questions_only"
  | "questions_answers"
  | "questions_solutions"
  | "questions_answers_solutions";
export type PdfOrderingMode = "ORIGINAL" | "QUESTION_ID" | "RANDOM_WITHIN_TOPIC";

export interface PdfQuestionItem {
  id: string;
  order: number;
  verificationStatus: string;
  referenceType: string;
  examName?: string | null;
  examYear: string | null;
  sourceBook: string | null;
  chapterRef: string | null;
  topicRef?: string | null;
  pageNumber: string | null;
  questionNumber: string | null;
  sourceUrl?: string | null;
  additionalDetails: string | null;
  additionalReferences?: unknown;
  question: {
    id: string;
    questionCode: string | null;
    imageUrl: string | null;
    translations: Array<{
      language: string;
      statement: string;
      options: any;
      correctOptionIds: any;
      solution: string | null;
    }>;
  };
}

export interface PdfTopicGroup {
  id: string;
  topicNumber: string | null;
  title: string;
  titleHindi: string | null;
  questions: PdfQuestionItem[];
}

export interface PdfChapterGroup {
  id: string;
  chapterNumber: number;
  title: string;
  titleHindi: string | null;
  ncertReference: string | null;
  topics: PdfTopicGroup[];
}

export interface SelectionBankPdfInput {
  subjectName: string;
  subjectNameHindi?: string | null;
  chapters: PdfChapterGroup[];
  language: PdfLanguageMode;
  mode: PdfContentMode;
  includeReferences: boolean;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeOptions(raw: any): Array<{ id: string; text: string }> {
  if (!Array.isArray(raw)) return [];
  return raw.map((opt: any, idx: number) => {
    const fallbackKey = String.fromCharCode(65 + idx);
    if (typeof opt === "string") {
      return { id: fallbackKey, text: opt };
    }
    return {
      id: String(opt?.id || opt?.key || fallbackKey),
      text: String(opt?.text ?? opt?.label ?? ""),
    };
  });
}

function normalizeCorrectIds(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v));
  if (typeof raw === "string" && raw.trim()) return [raw.trim()];
  return [];
}

function pickTranslation(translations: PdfQuestionItem["question"]["translations"], lang: "en" | "hi") {
  return translations.find((t) => t.language.toLowerCase().startsWith(lang));
}

function formatOptionLabel(idx: number, opt: { id: string; text: string }): { key: string; text: string } {
  const key = /^[A-D]$/i.test(opt.id) ? opt.id.toUpperCase() : String.fromCharCode(65 + idx);
  return { key, text: opt.text };
}

export function buildSelectionBankPdfHtml(input: SelectionBankPdfInput): { html: string; fileName: string } {
  const { subjectName, subjectNameHindi, chapters, language, mode, includeReferences } = input;
  const showEn = language === "EN" || language === "BOTH";
  const showHi = language === "HI" || language === "BOTH";

  const answerKeyRows: Array<{ qNum: number; topic: string; ans: string }> = [];
  const solutionRows: Array<{ qNum: number; enSol?: string | null; hiSol?: string | null; ans: string }> = [];
  let globalQNum = 0;

  const chaptersHtml = chapters
    .map((ch) => {
      const topicsHtml = ch.topics
        .filter((t) => t.questions.length > 0)
        .map((topic) => {
          const questionsHtml = topic.questions
            .map((entry) => {
              globalQNum += 1;
              const qNum = globalQNum;
              const en = pickTranslation(entry.question.translations, "en");
              const hi = pickTranslation(entry.question.translations, "hi");

              const enOpts = normalizeOptions(en?.options);
              const hiOpts = normalizeOptions(hi?.options);
              const enCorrect = normalizeCorrectIds(en?.correctOptionIds);
              const hiCorrect = normalizeCorrectIds(hi?.correctOptionIds);

              // Map correctOptionIds to A/B/C/D letter if they are option IDs
              const resolveAnsLetters = (opts: Array<{ id: string; text: string }>, corrIds: string[]) => {
                if (corrIds.length === 0) return "-";
                return corrIds
                  .map((cid) => {
                    const idx = opts.findIndex((o) => o.id === cid);
                    if (idx >= 0) return String.fromCharCode(65 + idx);
                    return cid;
                  })
                  .join(", ");
              };

              const ansLabel =
                resolveAnsLetters(enOpts, enCorrect) !== "-"
                  ? resolveAnsLetters(enOpts, enCorrect)
                  : resolveAnsLetters(hiOpts, hiCorrect);

              answerKeyRows.push({ qNum, topic: topic.title, ans: ansLabel });
              if (mode === "questions_solutions" || mode === "questions_answers_solutions") {
                solutionRows.push({
                  qNum,
                  enSol: en?.solution,
                  hiSol: hi?.solution,
                  ans: ansLabel,
                });
              }

              const refText = includeReferences ? formatSelectionBankReference(entry) : "";

              const renderOptionsGrid = (opts: Array<{ id: string; text: string }>) => {
                if (opts.length === 0) return "";
                return `<div class="options-grid">
                  ${opts
                    .map((o, idx) => {
                      const { key, text } = formatOptionLabel(idx, o);
                      return `<div class="opt-item"><span class="opt-key">(${escapeHtml(key)})</span> <span>${renderFormulaContent(text)}</span></div>`;
                    })
                    .join("")}
                </div>`;
              };

              return `
                <div class="question-card">
                  <div class="q-header">
                    <span class="q-num">Q${qNum}.</span>
                    ${refText ? `<span class="q-ref">[${escapeHtml(refText)}]</span>` : ""}
                  </div>
                  ${
                    showEn && en
                      ? `<div class="q-block q-en">
                          <div class="q-stmt">${renderFormulaContent(en.statement)}</div>
                          ${renderOptionsGrid(enOpts)}
                        </div>`
                      : ""
                  }
                  ${
                    showHi && hi
                      ? `<div class="q-block q-hi">
                          <div class="q-stmt">${renderFormulaContent(hi.statement)}</div>
                          ${renderOptionsGrid(hiOpts)}
                        </div>`
                      : ""
                  }
                  ${
                    entry.question.imageUrl
                      ? `<div class="q-img-wrap"><img src="${escapeHtml(entry.question.imageUrl)}" alt="Diagram" class="q-img" /></div>`
                      : ""
                  }
                </div>
              `;
            })
            .join("");

          const topicHeading = [
            topic.topicNumber ? `${topic.topicNumber} ` : "",
            topic.title,
            showHi && topic.titleHindi ? ` (${topic.titleHindi})` : "",
          ].join("");

          return `
            <section class="topic-section">
              <div class="topic-heading">
                <span class="topic-badge">TOPIC</span>
                <span>${escapeHtml(topicHeading)}</span>
              </div>
              <div class="questions-list">
                ${questionsHtml}
              </div>
            </section>
          `;
        })
        .join("");

      if (!topicsHtml) return "";

      return `
        <div class="chapter-block">
          <div class="chapter-header">
            <div class="chapter-title">
              Chapter ${ch.chapterNumber}: ${escapeHtml(ch.title)}
              ${showHi && ch.titleHindi ? `<span class="chapter-hi"> · ${escapeHtml(ch.titleHindi)}</span>` : ""}
            </div>
            ${ch.ncertReference ? `<div class="chapter-ref">NCERT Ref: ${escapeHtml(ch.ncertReference)}</div>` : ""}
          </div>
          ${topicsHtml}
        </div>
      `;
    })
    .join("");

  const answerKeyHtml =
    (mode === "questions_answers" || mode === "questions_answers_solutions") && answerKeyRows.length > 0
      ? `
        <div class="section-break">
          <h2 class="section-title">Answer Key</h2>
          <div class="answer-grid">
            ${answerKeyRows
              .map(
                (r) =>
                  `<div class="ans-cell"><span class="ans-q">Q${r.qNum}</span><span class="ans-v">${escapeHtml(r.ans)}</span></div>`
              )
              .join("")}
          </div>
        </div>
      `
      : "";

  const solutionsHtml =
    (mode === "questions_solutions" || mode === "questions_answers_solutions") && solutionRows.length > 0
      ? `
        <div class="section-break">
          <h2 class="section-title">Detailed Solutions</h2>
          <div class="solutions-list">
            ${solutionRows
              .map(
                (s) => `
                <div class="sol-card">
                  <div class="sol-head">Q${s.qNum} · Correct Answer: <strong>${escapeHtml(s.ans)}</strong></div>
                  ${showEn && s.enSol ? `<div class="sol-body">${renderFormulaContent(s.enSol)}</div>` : ""}
                  ${showHi && s.hiSol ? `<div class="sol-body sol-hi">${renderFormulaContent(s.hiSol)}</div>` : ""}
                </div>
              `
              )
              .join("")}
          </div>
        </div>
      `
      : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Atomic Selection Bank - ${escapeHtml(subjectName)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Sans+Devanagari:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    ${typeof window === "undefined" ? require("@/lib/pdf/embedded-fonts").getEmbeddedKatexCss() : ""}
    ${typeof window === "undefined" ? require("@/lib/pdf/embedded-fonts").getEmbeddedPdfFontsCss() : ""}
    .katex .text { font-family: 'Kokila', 'Noto Serif Devanagari', 'Times New Roman', serif; }
    @page { size: A4; margin: 14mm 12mm 14mm 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Inter', 'Kokila', 'Noto Sans Devanagari', 'Times New Roman', system-ui, -apple-system, sans-serif;
      color: #0f172a;
      font-size: 10.5pt;
      line-height: 1.45;
      margin: 0;
      padding: 0;
    }
    .doc-banner {
      border-bottom: 2.5px solid #ea580c;
      padding-bottom: 8px;
      margin-bottom: 14px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .brand { font-size: 9pt; font-weight: 800; color: #ea580c; text-transform: uppercase; letter-spacing: 0.08em; }
    .doc-title { font-size: 16pt; font-weight: 800; color: #0f172a; margin: 2px 0 0 0; }
    .doc-meta { font-size: 8.5pt; color: #475569; text-align: right; }
    .chapter-block { margin-bottom: 16px; }
    .chapter-header {
      background: #f8fafc;
      border-left: 4px solid #0f172a;
      padding: 7px 10px;
      margin-bottom: 10px;
      border-radius: 4px;
    }
    .chapter-title { font-size: 12.5pt; font-weight: 800; color: #0f172a; }
    .chapter-hi { font-weight: 600; color: #334155; }
    .chapter-ref { font-size: 8.5pt; color: #64748b; margin-top: 2px; }
    .topic-section { margin-bottom: 14px; }
    .topic-heading {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 11pt;
      font-weight: 700;
      color: #1e293b;
      background: #fff7ed;
      border: 1px solid #fed7aa;
      padding: 5px 10px;
      border-radius: 6px;
      margin-bottom: 8px;
      page-break-after: avoid;
    }
    .topic-badge {
      font-size: 7.5pt;
      font-weight: 800;
      background: #ea580c;
      color: #fff;
      padding: 1px 6px;
      border-radius: 4px;
      letter-spacing: 0.05em;
    }
    .question-card {
      border-bottom: 1px solid #e2e8f0;
      padding: 8px 2px 10px 2px;
      page-break-inside: avoid;
    }
    .q-header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 8px;
      margin-bottom: 4px;
    }
    .q-num { font-weight: 800; color: #0f172a; font-size: 10.5pt; }
    .q-ref {
      font-size: 8pt;
      font-weight: 600;
      color: #0369a1;
      background: #f0f9ff;
      border: 1px solid #bae6fd;
      padding: 1px 6px;
      border-radius: 4px;
    }
    .q-block { margin-bottom: 5px; }
    .q-stmt { font-weight: 500; margin-bottom: 4px; white-space: pre-wrap; }
    .q-hi { color: #1e293b; }
    .options-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 12px;
      font-size: 9.8pt;
      padding-left: 8px;
    }
    .opt-item { display: flex; gap: 4px; align-items: baseline; }
    .opt-key { font-weight: 700; color: #334155; }
    .q-img-wrap { margin-top: 6px; text-align: center; }
    .q-img { max-width: 240px; max-height: 150px; object-fit: contain; border: 1px solid #e2e8f0; border-radius: 4px; }
    .section-break { page-break-before: always; padding-top: 4px; }
    .section-title { font-size: 13pt; font-weight: 800; border-bottom: 2px solid #0f172a; padding-bottom: 4px; margin-bottom: 10px; }
    .answer-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
    .ans-cell { border: 1px solid #cbd5e1; border-radius: 4px; padding: 4px 6px; display: flex; justify-content: space-between; font-size: 9.5pt; }
    .ans-q { font-weight: 700; color: #475569; }
    .ans-v { font-weight: 800; color: #059669; }
    .sol-card { border-bottom: 1px solid #e2e8f0; padding: 7px 0; page-break-inside: avoid; }
    .sol-head { font-size: 9.5pt; font-weight: 700; color: #0f172a; margin-bottom: 3px; }
    .sol-body { font-size: 9.5pt; color: #334155; white-space: pre-wrap; margin-bottom: 3px; }
  </style>
</head>
<body>
  <header class="doc-banner">
    <div>
      <div class="brand">Atomic Pathshala · Atomic Selection Bank</div>
      <h1 class="doc-title">${escapeHtml(subjectName)}${showHi && subjectNameHindi ? ` (${escapeHtml(subjectNameHindi)})` : ""}</h1>
    </div>
    <div class="doc-meta">
      <div>Total Questions: <strong>${globalQNum}</strong></div>
      <div>Medium: ${language === "BOTH" ? "Hindi + English" : language === "HI" ? "Hindi" : "English"}</div>
    </div>
  </header>

  ${chaptersHtml || `<p style="color:#64748b;text-align:center;padding:30px;">No verified questions match the selected filters.</p>`}
  ${answerKeyHtml}
  ${solutionsHtml}
</body>
</html>`;

  const safeSubject = subjectName.replace(/[^a-zA-Z0-9_-]/g, "_");
  const fileName = `Atomic_Selection_Bank_${safeSubject}_${language}.pdf`;
  return { html, fileName };
}
