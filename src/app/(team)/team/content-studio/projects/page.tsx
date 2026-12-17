"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus, FolderKanban, RefreshCw, Loader2 } from "lucide-react";

interface ProjectItem {
  id: string;
  title: string;
  type: string;
  status: string;
  topic?: string | null;
  updatedAt: string;
  _count?: { scripts: number; assets: number; jobs: number };
}

const STATUS_FILTERS = ["ALL", "IDEA", "RESEARCHING", "SCRIPT_READY", "REVIEW", "APPROVED", "PUBLISHED"];

export default function ProjectsListPage() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [filter, setFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (status: string) => {
    setLoading(true);
    try {
      const qs = status && status !== "ALL" ? `?status=${status}` : "";
      const res = await fetch(`/api/team/content-studio/projects${qs}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to load projects");
      setProjects(json.data.projects || []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load projects");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(filter);
  }, [filter]);

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href="/team/content-studio"
            className="inline-flex items-center gap-1.5 text-sm text-on-surface-variant hover:text-on-surface"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Studio
          </Link>
          <h1 className="mt-2 flex items-center gap-2 text-2xl font-bold text-on-surface">
            <FolderKanban className="h-6 w-6 text-primary" />
            My Projects
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => load(filter)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm font-medium text-on-surface hover:bg-surface-container"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <Link
            href="/team/content-studio/create"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-on-primary shadow-sm hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            New
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {STATUS_FILTERS.map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              filter === s
                ? "bg-primary text-on-primary"
                : "border border-outline-variant/60 bg-surface text-on-surface-variant hover:bg-surface-container"
            }`}
          >
            {s.replace(/_/g, " ")}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-error/30 bg-error-container px-4 py-3 text-sm text-on-error-container">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 p-8 text-on-surface-variant">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading…
        </div>
      ) : projects.length === 0 ? (
        <p className="p-8 text-center text-sm text-on-surface-variant">No projects found.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <Link
              key={p.id}
              href={`/team/content-studio/projects/${p.id}`}
              className="rounded-xl border border-outline-variant/60 bg-surface p-4 transition hover:border-primary/50"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-on-surface line-clamp-2">{p.title}</span>
                <span className="shrink-0 rounded-full bg-surface-container-high px-2 py-0.5 text-[11px] text-on-surface-variant">
                  {p.status.replace(/_/g, " ")}
                </span>
              </div>
              <p className="mt-1 text-xs text-on-surface-variant">{p.type.replace(/_/g, " ")}</p>
              {p.topic && <p className="mt-2 line-clamp-2 text-sm text-on-surface-variant">{p.topic}</p>}
              <p className="mt-3 text-[11px] text-on-surface-variant">
                Updated {new Date(p.updatedAt).toLocaleDateString()}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
