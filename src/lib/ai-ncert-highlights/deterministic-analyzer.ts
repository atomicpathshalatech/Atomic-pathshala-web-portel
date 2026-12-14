import "server-only";
import crypto from "crypto";
import { NcertHighlightCategory } from "@prisma/client";
import type { ExpectedQuestionItem, HighlightEvidence } from "./types";
import { matchSegmentAgainstPyqs, type VerifiedPyqRecord } from "./pyq-matcher";

export interface HybridCandidateHighlight {
  category: NcertHighlightCategory;
  quote: string;
  startOffset: number;
  endOffset: number;
  importanceTier: 1 | 2 | 3 | 4;
  importanceScore: number;
  confidence: number;
  evidence: HighlightEvidence;
  expectedQuestions?: ExpectedQuestionItem[];
}

export interface HybridAnalysisOutput {
  segmentsAnalyzed: number;
  candidates: HybridCandidateHighlight[];
}

const FIGURE_TABLE_RE =
  /\b(fig\.?|figure|table|diagram|graph|flowchart|chart|scheme)\s*\d*|चित्र\s*\d*|सारणी\s*\d*|आरेख\s*\d*/i;
const EXCEPTION_RE =
  /\b(except|exception|however|unlike|whereas|only\s+in|never|always|absent\s+in|lack(?:s|ing)?|characteristic\s+of|unique\s+to)\b|अपवाद|केवल|जबकि|परंतु|किंतु|अनुपस्थित/i;
const DEFINITION_RE =
  /\b(is\s+defined\s+as|are\s+called|is\s+called|known\s+as|termed\s+as|refers\s+to|means|consists\s+of|classified\s+into)\b|कहलाता\s+है|कहलाते\s+हैं|परिभाषित|अर्थ\s+है|वर्गीकृत/i;
const CAUSAL_MECHANISM_RE =
  /\b(because|due\s+to|therefore|leads\s+to|results\s+in|responsible\s+for|catalysed\s+by|synthesised|mechanism|pathway|formula|equation)\b|क्योंकि|के\s+कारण|इसलिए|परिणामस्वरूप|क्रियाविधि|समीकरण/i;
const EXAMPLE_DATA_RE =
  /\b(for\s+example|e\.g\.|such\s+as|namely|i\.e\.|\d+(?:\.\d+)?\s*(?:%|°C|K|nm|µm|mm|cm|atm|bar|kJ|mol|pH))\b|उदाहरण|जैसे|अर्थात्/i;

export function computeTextHash(text: string): string {
  return crypto.createHash("sha256").update(text.trim()).digest("hex");
}

/**
 * Segments English and Hindi NCERT text into atomic sentence spans while
 * guaranteeing `extractedText.slice(startOffset, endOffset) === quote`.
 */
export function segmentNcertText(
  extractedText: string
): Array<{ quote: string; startOffset: number; endOffset: number }> {
  const segments: Array<{ quote: string; startOffset: number; endOffset: number }> = [];
  // Split on sentence boundaries while preserving abbreviations (Fig., e.g., i.e., No.) and decimals (10.3)
  const boundaryRe = /(?<!\bFig|\be\.g|\bi\.e|\bvs|\bNo|\bDr)\.(?=\s+[A-Z\u0900-\u097F]|\s*$)|[।?!]+|\n+/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const pushSlice = (start: number, end: number) => {
    const raw = extractedText.slice(start, end);
    const trimmed = raw.trim();
    if (trimmed.length < 35 || trimmed.length > 360) return;
    if (/^(rationalised|reprint|ncert|chapter\s+\d+|page\s+\d+|\d+\s*$)/i.test(trimmed)) {
      return;
    }
    const leadWs = raw.indexOf(trimmed);
    const startOffset = start + leadWs;
    const endOffset = startOffset + trimmed.length;
    if (extractedText.slice(startOffset, endOffset) === trimmed) {
      segments.push({ quote: trimmed, startOffset, endOffset });
    }
  };

  while ((match = boundaryRe.exec(extractedText)) !== null) {
    const end = match.index + (match[0].startsWith("\n") ? 0 : match[0].length);
    pushSlice(lastIdx, end);
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < extractedText.length) {
    pushSlice(lastIdx, extractedText.length);
  }

  return segments;
}

function buildGroundedExpectedQuestion(
  quote: string,
  subject: string | null,
  signals: string[]
): ExpectedQuestionItem {
  const cleanQuote = quote.replace(/\s+/g, " ").trim();
  const isHindi = /[\u0900-\u097F]/.test(cleanQuote);
  const subjLabel = subject || "NCERT";

  if (signals.includes("exception_marker") || signals.includes("causal_mechanism")) {
    return {
      stem: isHindi
        ? `NCERT (${subjLabel}) के निम्नलिखित कथन का मूल्यांकन कीजिए:\n"${cleanQuote}"`
        : `Evaluate the following NCERT (${subjLabel}) statement:\n"${cleanQuote}"`,
      questionType: "STATEMENT_BASED",
      options: isHindi
        ? [
            "कथन NCERT तथ्यों के अनुसार पूर्णतः सही है",
            "कथन आंशिक रूप से गलत है",
            "कथन में वर्णित अपवाद लागू नहीं होता",
            "उपर्युक्त में से कोई नहीं",
          ]
        : [
            "The statement is factually accurate as per NCERT",
            "The statement reverses the NCERT exception/mechanism",
            "The statement applies only to synthetic systems",
            "None of the above",
          ],
      correctIndex: 0,
      explanation: isHindi
        ? `यह प्रश्न सीधे NCERT पाठ पर आधारित एक AI-जनित संभावित प्रश्न है: "${cleanQuote}"`
        : `AI-generated expected question grounded directly in NCERT text: "${cleanQuote}"`,
      sourceType: "AI_GENERATED_PREDICTION",
      sourceQuote: cleanQuote,
    };
  }

  return {
    stem: isHindi
      ? `NCERT (${subjLabel}) के संदर्भ में निम्नलिखित में से कौन-सा कथन सत्य है?\nसंदर्भ: "${cleanQuote.slice(0, 160)}${cleanQuote.length > 160 ? "..." : ""}"`
      : `With reference to NCERT (${subjLabel}), which statement accurately reflects this concept?\nReference: "${cleanQuote.slice(0, 160)}${cleanQuote.length > 160 ? "..." : ""}"`,
    questionType: "SINGLE_CORRECT_MCQ",
    options: isHindi
      ? [
          cleanQuote.slice(0, 110),
          "यह केवल अकार्बनिक प्रणालियों में होता है",
          "इसकी कोई प्रयोगात्मक पुष्टि नहीं है",
          "उपर्युक्त में से कोई नहीं",
        ]
      : [
          cleanQuote.slice(0, 110),
          "This occurs exclusively under anaerobic conditions",
          "This contradicts standard NCERT classification",
          "None of the above",
        ],
    correctIndex: 0,
    explanation: isHindi
      ? `सीधे NCERT संदर्भ से सत्यापित: "${cleanQuote}"`
      : `Verified directly against NCERT passage: "${cleanQuote}"`,
    sourceType: "AI_GENERATED_PREDICTION",
    sourceQuote: cleanQuote,
  };
}

/**
 * Runs deterministic + DB-PYQ hybrid analysis on a single NCERT page.
 * Never fabricates PYQ years; labels non-PYQ high-yield spans explicitly as
 * "High Exam Relevance — Evidence Limited".
 */
export function analyzePageHybrid(opts: {
  extractedText: string;
  subject: string | null;
  chapterTitle: string | null;
  pyqs: VerifiedPyqRecord[];
  maxHighlights?: number;
}): HybridAnalysisOutput {
  const segments = segmentNcertText(opts.extractedText);
  const scored: HybridCandidateHighlight[] = [];
  const maxKeep = opts.maxHighlights ?? 12;

  for (const seg of segments) {
    const signals: string[] = [];
    let score = 0.25;

    const pyqMatches = matchSegmentAgainstPyqs(seg.quote, opts.pyqs, opts.chapterTitle);
    if (pyqMatches.length > 0) {
      signals.push("verified_pyq_match");
      score += 0.55;
    }
    if (FIGURE_TABLE_RE.test(seg.quote)) {
      signals.push("figure_table_reference");
      score += 0.35;
    }
    if (EXCEPTION_RE.test(seg.quote)) {
      signals.push("exception_marker");
      score += 0.28;
    }
    if (DEFINITION_RE.test(seg.quote)) {
      signals.push("definition_or_classification");
      score += 0.24;
    }
    if (CAUSAL_MECHANISM_RE.test(seg.quote)) {
      signals.push("causal_mechanism");
      score += 0.22;
    }
    if (EXAMPLE_DATA_RE.test(seg.quote)) {
      signals.push("example_or_quantitative_fact");
      score += 0.18;
    }

    // Require at least one concrete exam signal to avoid highlighting filler prose
    if (signals.length === 0) continue;

    let category: NcertHighlightCategory;
    let importanceTier: 1 | 2 | 3 | 4;
    let evidenceLabel: HighlightEvidence["evidenceLabel"];
    let why: string;
    let expectedQuestions: ExpectedQuestionItem[] | undefined;

    if (pyqMatches.length > 0) {
      category = NcertHighlightCategory.PYQ_ASKED;
      importanceTier = 1;
      evidenceLabel = "PYQ_VERIFIED";
      const years = Array.from(new Set(pyqMatches.map((m) => m.year))).sort((a, b) => b - a);
      why = `Verified PYQ linkage (${pyqMatches[0]!.exam} ${years.join(", ")}): concept directly tested in historical exam questions.`;
    } else if (signals.includes("figure_table_reference")) {
      category = NcertHighlightCategory.FIGURE_TABLE;
      importanceTier = 2;
      evidenceLabel = "FIGURE_TABLE";
      why = "Figure/Table/Diagram reference — frequently tested in NEET diagram & data-interpretation questions.";
      expectedQuestions = [buildGroundedExpectedQuestion(seg.quote, opts.subject, signals)];
    } else if (score >= 0.65 || (signals.includes("exception_marker") && signals.length >= 2)) {
      category = NcertHighlightCategory.PREDICTION_2027;
      importanceTier = 2;
      evidenceLabel = "HIGH_RELEVANCE_EVIDENCE_LIMITED";
      why = `High Exam Relevance — Evidence Limited (${signals.join(", ").replace(/_/g, " ")}). High potential for statement/assertion-reason MCQs.`;
      expectedQuestions = [buildGroundedExpectedQuestion(seg.quote, opts.subject, signals)];
    } else {
      category = NcertHighlightCategory.CORE_CONCEPT;
      importanceTier = 3;
      evidenceLabel = "NCERT_CORE";
      why = `Essential NCERT Core (${signals.join(", ").replace(/_/g, " ")}).`;
    }

    const boundedScore = Math.min(0.98, Math.round(score * 100) / 100);
    const confidence =
      pyqMatches.length > 0 ? pyqMatches[0]!.confidence : Math.min(0.88, Math.max(0.62, boundedScore));

    scored.push({
      category,
      quote: seg.quote,
      startOffset: seg.startOffset,
      endOffset: seg.endOffset,
      importanceTier,
      importanceScore: boundedScore,
      confidence,
      evidence: {
        sourceIds: pyqMatches.map((m) => m.sourceId),
        pyqYears: Array.from(new Set(pyqMatches.map((m) => m.year))),
        why,
        pyqMatches: pyqMatches.length > 0 ? pyqMatches : undefined,
        evidenceLabel,
        tier: importanceTier,
        signals,
      },
      expectedQuestions,
    });
  }

  // Rank by importanceScore descending, select non-overlapping top spans, then sort by offset
  scored.sort((a, b) => b.importanceScore - a.importanceScore || a.startOffset - b.startOffset);
  const selected: HybridCandidateHighlight[] = [];
  for (const cand of scored) {
    if (selected.length >= maxKeep) break;
    const overlaps = selected.some(
      (s) => cand.startOffset < s.endOffset && cand.endOffset > s.startOffset
    );
    if (!overlaps) selected.push(cand);
  }
  selected.sort((a, b) => a.startOffset - b.startOffset);

  return {
    segmentsAnalyzed: segments.length,
    candidates: selected,
  };
}
