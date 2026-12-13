import "server-only";
import type { NcertHighlightCategory } from "@prisma/client";

/** Feature tag used for AiUsageLog attribution (budget tracking). */
export const NCERT_HIGHLIGHTS_FEATURE = "NCERT_HIGHLIGHTS";

/** Max characters of a page used to build the PYQ-retrieval query vector. */
export const RETRIEVAL_QUERY_MAX_CHARS = 4000;

/** How many related PYQ chunks to pull from the RAG index per page. */
export const RETRIEVAL_K = 8;

/** Pages shorter than this have too little text to highlight meaningfully. */
export const MIN_PAGE_TEXT_LENGTH = 200;

/** Hard ceiling on spans persisted per page per run (defensive). */
export const MAX_HIGHLIGHTS_PER_PAGE = 24;

/** Evidence stored on each highlight row (NcertHighlight.evidenceJson). */
export interface HighlightEvidence {
  /** RagChunk / ExtractedQuestion source ids this span was justified from. */
  sourceIds: string[];
  /** PYQ years that asked about (or inform the prediction of) this span. */
  pyqYears: number[];
  /** Short teacher-facing rationale. Never shown with provider/cost internals. */
  why: string;
}

/** One span as returned by the model (before verbatim validation). */
export interface RawModelHighlight {
  quote: string;
  category: NcertHighlightCategory;
  why?: string;
  pyqYears?: number[];
  sourceIds?: string[];
  confidence?: number;
}

/** Outcome of authoring highlights for a single page. */
export interface PageHighlightResult {
  pageId: string;
  pageNumber: number;
  /** Highlights persisted (reviewStatus PENDING). */
  created: number;
  /** Candidate spans dropped because they were not verbatim substrings. */
  droppedNonVerbatim: number;
  /** Related PYQ chunks retrieved from the RAG index. */
  retrievedPyqs: number;
  provider: string | null;
  model: string | null;
  /** True when the page was skipped (too little text / no AI call made). */
  skipped: boolean;
  skippedReason?: string;
}
