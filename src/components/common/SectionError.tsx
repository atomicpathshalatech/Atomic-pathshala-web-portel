"use client";

import { useEffect } from "react";
import { reloadForChunkError, reportClientError } from "@/lib/client-error-report";

/**
 * Shared body for a route-group `error.tsx`. Unlike the app-wide boundary
 * (`src/app/error.tsx`), this renders INSIDE the section's layout, so the
 * nav shell (sidebar / header) stays put and only the failed section shows
 * the error — a transient DB hiccup (most often Prisma `P2024`, see
 * `src/lib/safe-query.ts`) on one page no longer blanks the whole app.
 * `reset()` re-renders just that segment in place, no full reload.
 */
export function SectionError({
  error,
  reset,
  section,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  section: string;
}) {
  useEffect(() => {
    // An old build's chunk is gone after a deploy: load the new build.
    if (reloadForChunkError(error)) return;
    console.error(`[${section} error boundary]`, error);
    reportClientError(error, section);
  }, [error, section]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-500 dark:bg-red-950/40">
        <span className="material-symbols-outlined text-2xl">error</span>
      </div>
      <h2 className="text-lg font-bold text-slate-900 dark:text-white">Something went wrong</h2>
      <p className="max-w-sm text-sm text-slate-500 dark:text-slate-400">
        This is usually a brief connection hiccup. Try again — if it keeps happening, let us know.
      </p>
      {error.digest ? (
        <p className="text-xs text-slate-400 dark:text-slate-600">Reference: {error.digest}</p>
      ) : error.message ? (
        <p className="max-w-md break-words text-[11px] text-slate-400 dark:text-slate-600">{error.message.slice(0, 160)}</p>
      ) : null}
      <div className="mt-1 flex gap-3">
        <button
          onClick={() => reset()}
          className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
        >
          Try Again
        </button>
        <a
          href="/"
          className="rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Go Home
        </a>
      </div>
    </div>
  );
}
