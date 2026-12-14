import "server-only";
import type { NcertHighlightCategory } from "@prisma/client";

/** Feature tag used for AiUsageLog attribution (budget tracking). */
export const NCERT_HIGHLIGHTS_FEATURE = "NCERT_HIGHLIGHTS";

/** Current hybrid exam intelligence algorithm version. */
export const NCERT_HIGHLIGHT_ALGORITHM_VERSION = "v2.0-hybrid";

/** Max characters of a page used to build the PYQ-retrieval query vector. */
export const RETRIEVAL_QUERY_MAX_CHARS = 4000;

/** How many related PYQ chunks to pull from the RAG index per page. */
export const RETRIEVAL_K = 8;

/** Pages shorter than this have too little text to highlight meaningfully. */
export const MIN_PAGE_TEXT_LENGTH = 120;

/** Defensive ceiling per page so readability stays high while preserving coverage. */
export const MAX_HIGHLIGHTS_PER_PAGE = 18;

export interface VerifiedPyqMatch {
  sourceId: string;
  provenance: "QuestionBank_PYQ" | "ExtractedQuestion_PYQ" | "RagChunk_PYQ";
  exam: string;
  year: number;
  questionCode?: string;
  snippet: string;
  confidence: number;
}

export interface ExpectedQuestionItem {
  stem: string;
  questionType: "SINGLE_CORRECT_MCQ" | "STATEMENT_BASED" | "ASSERTION_REASON";
  options: string[];
  correctIndex: number;
  explanation: string;
  sourceType: "AI_GENERATED_PREDICTION";
  sourceQuote: string;
}

/** Evidence stored on each highlight row (NcertHighlight.evidenceJson). */
export interface HighlightEvidence {
  /** RagChunk / Question / ExtractedQuestion source ids this span was justified from. */
  sourceIds: string[];
  /** Verified PYQ years that asked about this span (empty unless real DB PYQ matched). */
  pyqYears: number[];
  /** Short student/teacher-facing rationale. Never shown with provider/cost internals. */
  why: string;
  /** Structured PYQ linkage details for PYQ_ASKED highlights. */
  pyqMatches?: VerifiedPyqMatch[];
  /** Explicit provenance badge label. */
  evidenceLabel?:
    | "PYQ_VERIFIED"
    | "HIGH_RELEVANCE_EVIDENCE_LIMITED"
    | "NCERT_CORE"
    | "FIGURE_TABLE";
  /** Calibrated priority tier (1 = PYQ Verified, 2 = Most Expected, 3 = Core, 4 = Supporting). */
  tier?: 1 | 2 | 3 | 4;
  /** Deterministic/hybrid signals that triggered this highlight. */
  signals?: string[];
}

/** One span as returned by the model (before verbatim validation). */
export interface RawModelHighlight {
  quote: string;
  category: NcertHighlightCategory;
  why?: string;
  pyqYears?: number[];
  sourceIds?: string[];
  confidence?: number;
  expectedQuestion?: Partial<ExpectedQuestionItem>;
}

/** Outcome of authoring highlights for a single page. */
export interface PageHighlightResult {
  pageId: string;
  pageNumber: number;
  /** Highlights persisted. */
  created: number;
  autoApproved: number;
  pendingReview: number;
  segmentsAnalyzed: number;
  /** Candidate spans dropped because they were not verbatim substrings. */
  droppedNonVerbatim: number;
  /** Related PYQ records retrieved from DB/RAG. */
  retrievedPyqs: number;
  provider: string | null;
  model: string | null;
  usedFallback: boolean;
  /** True when the page was skipped (too little text / unchanged hash). */
  skipped: boolean;
  skippedReason?: string;
}
