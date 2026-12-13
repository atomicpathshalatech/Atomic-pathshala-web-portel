/**
 * Realtime channel + event names for NCERT highlight batch progress.
 *
 * NO "server-only" import: the team review client imports these to subscribe.
 * The channel is PUBLIC and carries only non-sensitive counters (stage,
 * processed/total pages, highlight counts) — never provider, cost or budget
 * data. Postgres (NcertHighlightJob) is the source of truth; Pusher is only a
 * "something changed, go re-check" signal, matching the rest of the codebase.
 */

export function ncertHighlightJobChannel(documentId: string): string {
  return `ncert-highlights-doc-${documentId}`;
}

export const NCERT_HIGHLIGHT_EVENTS = {
  PROGRESS: "highlight-progress",
} as const;

export interface NcertHighlightProgress {
  jobId: string;
  documentId: string;
  status: "QUEUED" | "PROCESSING" | "COMPLETED" | "PARTIAL" | "FAILED";
  totalPages: number;
  processedPages: number;
  failedPages: number;
  highlightsCreated: number;
  currentPageNumber?: number;
}
