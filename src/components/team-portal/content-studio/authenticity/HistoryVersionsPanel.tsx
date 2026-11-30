"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { History, RotateCcw, Copy, Trash2, Edit3, GitCompare, FolderOpen } from "lucide-react";
import type { RefinementProjectRow, RefinementVersionRow } from "./client-types";

interface HistoryVersionsPanelProps {
  projects: RefinementProjectRow[];
  onProjectUpdated: (project: RefinementProjectRow) => void;
  onProjectDeleted: (projectId: string) => void;
  onOpenInTextStudio: (project: RefinementProjectRow) => void;
}

export function HistoryVersionsPanel({
  projects,
  onProjectUpdated,
  onProjectDeleted,
  onOpenInTextStudio,
}: HistoryVersionsPanelProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id ?? "");
  const active = projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;

  const [compareLeftId, setCompareLeftId] = useState<string>("");
  const [compareRightId, setCompareRightId] = useState<string>("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  const versions = active?.versions || [];
  const leftVer: RefinementVersionRow | undefined =
    versions.find((v) => v.id === compareLeftId) ?? versions[versions.length - 1];
  const rightVer: RefinementVersionRow | undefined =
    versions.find((v) => v.id === compareRightId) ?? versions[0];

  const runVersionAction = async (
    action: "RESTORE" | "RENAME" | "DELETE",
    versionId: string,
    label?: string
  ) => {
    if (!active) return;
    try {
      const res = await fetch(
        `/api/team/content-studio/authenticity/projects/${active.id}/versions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, versionId, label }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Action failed");
      onProjectUpdated(json.data);
      setRenamingId(null);
      toast.success(
        action === "RESTORE"
          ? "Version restored as latest"
          : action === "RENAME"
            ? "Version renamed"
            : "Version deleted"
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      const res = await fetch(`/api/team/content-studio/authenticity/projects/${projectId}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Delete failed");
      onProjectDeleted(projectId);
      toast.success("Project deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };

  const handleCopyVersion = async (v: RefinementVersionRow) => {
    const content = v.userEditedOutput || v.refinedOutput || v.originalInput || v.refinedImageUrl || "";
    if (!content) return;
    await navigator.clipboard.writeText(content);
    toast.success(`Copied v${v.versionNumber}`);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Projects List */}
      <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 h-fit">
        <h3 className="text-sm font-semibold flex items-center gap-1.5">
          <History className="w-4 h-4 text-[#0050cb]" />
          Saved Projects ({projects.length})
        </h3>
        {projects.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No refinement projects saved yet.</p>
        ) : (
          <div className="space-y-2 max-h-[540px] overflow-y-auto">
            {projects.map((p) => (
              <div
                key={p.id}
                onClick={() => setSelectedProjectId(p.id)}
                className={`rounded-lg border p-3 cursor-pointer transition ${
                  active?.id === p.id
                    ? "border-[#0050cb] bg-blue-50/40 dark:bg-blue-950/20"
                    : "border-slate-200 dark:border-slate-800 hover:border-slate-300"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold">{p.title}</div>
                    <div className="text-[11px] text-slate-500">
                      {p.projectKind} • {p.versions.length} versions • {p.language}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteProject(p.id);
                    }}
                    className="text-slate-400 hover:text-red-500 p-1"
                    title="Delete project"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Versions & Comparison */}
      <div className="lg:col-span-8 space-y-4">
        {active && (
          <>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-semibold">{active.title}</h4>
                  <p className="text-[11px] text-slate-500">
                    {active.contentType} • {active.platform} • Current: v{active.currentVersionNumber}
                  </p>
                </div>
                {active.projectKind === "TEXT" && (
                  <button
                    type="button"
                    onClick={() => onOpenInTextStudio(active)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0050cb] text-white px-3 py-1.5 text-xs font-semibold"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Open in Text Studio
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto">
                {versions.map((v) => (
                  <div
                    key={v.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      {renamingId === v.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void runVersionAction("RENAME", v.id, renameText)}
                            className="text-xs text-[#0050cb] font-semibold"
                          >
                            Save
                          </button>
                        </div>
                      ) : (
                        <div className="text-xs font-semibold">
                          Version {v.versionNumber}: {v.label}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500">
                        {v.stage} {v.provider ? `• ${v.provider} (${v.model})` : ""} •{" "}
                        {new Date(v.createdAt).toLocaleString()}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void runVersionAction("RESTORE", v.id)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] hover:border-[#0050cb]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyVersion(v)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px]"
                      >
                        <Copy className="w-3 h-3" />
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(v.id);
                          setRenameText(v.label);
                        }}
                        className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500"
                        title="Rename"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void runVersionAction("DELETE", v.id)}
                        className="p-1 rounded border border-red-200 text-red-500"
                        title="Delete version"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Compare Versions */}
            {versions.length >= 1 && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold flex items-center gap-1.5">
                    <GitCompare className="w-4 h-4 text-[#0050cb]" />
                    Compare Versions
                  </h4>
                  <div className="flex items-center gap-2 text-xs">
                    <select
                      value={leftVer?.id || ""}
                      onChange={(e) => setCompareLeftId(e.target.value)}
                      className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1"
                    >
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>v{v.versionNumber} ({v.label})</option>
                      ))}
                    </select>
                    <span>vs</span>
                    <select
                      value={rightVer?.id || ""}
                      onChange={(e) => setCompareRightId(e.target.value)}
                      className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1"
                    >
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>v{v.versionNumber} ({v.label})</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[leftVer, rightVer].map((v, i) =>
                    v ? (
                      <div key={`${v.id}-${i}`} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          v{v.versionNumber}: {v.label}
                        </div>
                        {v.refinedImageUrl || v.originalImageUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={v.refinedImageUrl || v.originalImageUrl || ""}
                            alt={v.label}
                            className="w-full max-h-56 object-contain rounded"
                          />
                        ) : (
                          <div className="text-xs whitespace-pre-wrap text-slate-600 dark:text-slate-300 max-h-60 overflow-y-auto">
                            {v.userEditedOutput || v.refinedOutput || v.originalInput || "Empty"}
                          </div>
                        )}
                      </div>
                    ) : null
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
