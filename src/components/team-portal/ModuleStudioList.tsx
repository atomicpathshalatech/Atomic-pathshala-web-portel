"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ModuleDeleteButton } from "@/components/team-portal/ModuleDeleteButton";

export type ModuleRow = {
  id: string;
  title: string;
  code: string;
  status: string;
  brandName: string | null;
  pages: number;
  exports: number;
  createdAt: string; // ISO
};

const STATUS_STYLE: Record<string, string> = {
  DRAFT: "bg-surface-container-high text-on-surface-variant",
  PROCESSING: "bg-primary/10 text-primary",
  REVIEW_REQUIRED: "bg-amber-500/10 text-amber-600",
  READY: "bg-green-500/10 text-green-600",
  PUBLISHED: "bg-secondary/10 text-secondary",
  ARCHIVED: "bg-surface-container-high text-on-surface-variant",
  FAILED: "bg-red-500/10 text-red-600",
};

// Status buckets shown as filter chips, in a sensible workflow order.
const FILTERS: { key: string; label: string; match: (s: string) => boolean }[] = [
  { key: "ALL", label: "All", match: () => true },
  { key: "PUBLISHED", label: "Published", match: (s) => s === "PUBLISHED" },
  { key: "READY", label: "Ready", match: (s) => s === "READY" },
  { key: "REVIEW_REQUIRED", label: "Review", match: (s) => s === "REVIEW_REQUIRED" },
  { key: "DRAFT", label: "Draft / Processing", match: (s) => s === "DRAFT" || s === "PROCESSING" },
  { key: "FAILED", label: "Failed", match: (s) => s === "FAILED" },
  { key: "ARCHIVED", label: "Archived", match: (s) => s === "ARCHIVED" },
];

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return "";
  }
}

export function ModuleStudioList({ modules, canDelete }: { modules: ModuleRow[]; canDelete: boolean }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("ALL");

  // Counts per bucket for the summary chips (computed once over all modules).
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of FILTERS) c[f.key] = modules.filter((m) => f.match(m.status)).length;
    return c;
  }, [modules]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = FILTERS.find((f) => f.key === filter);
    const activeMatch = found ? found.match : () => true;
    return modules.filter((m) => {
      if (!activeMatch(m.status)) return false;
      if (!q) return true;
      return m.title.toLowerCase().includes(q) || m.code.toLowerCase().includes(q);
    });
  }, [modules, query, filter]);

  if (modules.length === 0) {
    return (
      <div className="glass-card rounded-2xl p-12 text-center text-on-surface-variant font-body-md">
        No modules yet. Upload a source PDF to get started.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary + status filter chips */}
      <div className="flex flex-wrap gap-2">
        {FILTERS.filter((f) => f.key === "ALL" || (counts[f.key] ?? 0) > 0).map((f) => {
          const active = filter === f.key;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`px-3 py-1.5 rounded-full text-label-sm font-semibold border transition-colors flex items-center gap-1.5 ${
                active
                  ? "bg-primary text-on-primary border-primary"
                  : "bg-surface-container-high text-on-surface-variant border-outline-variant/30 hover:bg-surface-container-highest"
              }`}
            >
              {f.label}
              <span className={`text-[10px] font-bold rounded-full px-1.5 py-0.5 ${active ? "bg-on-primary/20" : "bg-on-surface/10"}`}>
                {counts[f.key] ?? 0}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search */}
      <div className="relative">
        <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-lg pointer-events-none">
          search
        </span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by title or code…"
          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-surface-container-high border border-outline-variant/30 text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/40"
        />
      </div>

      {visible.length === 0 ? (
        <div className="glass-card rounded-2xl p-10 text-center text-on-surface-variant font-body-md">
          No modules match your search or filter.
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((m) => (
            <li key={m.id} className="flex items-center gap-2">
              <Link
                href={`/team/modules/${m.id}`}
                className="glass-card rounded-xl p-4 flex items-center gap-4 hover:shadow-md transition-all flex-1 min-w-0"
              >
                <span className="w-10 h-10 shrink-0 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                  <span className="material-symbols-outlined">picture_as_pdf</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-label-md text-label-md text-on-surface truncate">{m.title}</p>
                  <p className="text-label-sm text-on-surface-variant">
                    {m.code} · {m.pages} page{m.pages === 1 ? "" : "s"}
                    {m.brandName ? ` · ${m.brandName}` : ""} · {m.exports} export{m.exports === 1 ? "" : "s"} · {fmtDate(m.createdAt)}
                  </p>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 ${STATUS_STYLE[m.status] ?? ""}`}>
                  {m.status.replace(/_/g, " ")}
                </span>
              </Link>
              {canDelete && <ModuleDeleteButton moduleId={m.id} title={m.title} published={m.status === "PUBLISHED"} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
