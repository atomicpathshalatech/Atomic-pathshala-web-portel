"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { GraphicStatus } from "@/lib/social-studio/types";
import { EmptyDataState, SectionHeader } from "./StudioCharts";
import { Archive, CheckCircle2, FileDown, Trash2 } from "lucide-react";
import { toast } from "sonner";

interface GraphicItem {
  id: string;
  title: string;
  category: string;
  format: string;
  status: GraphicStatus;
  sourceDataPeriod: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ExportLogItem {
  id: string;
  title: string;
  format: string;
  platformFormat: string | null;
  fileName: string;
  reportSource: string | null;
  createdAt: string;
}

export function ExportHistorySection({
  canApprove,
}: {
  canApprove: boolean;
}) {
  const [graphics, setGraphics] = useState<GraphicItem[]>([]);
  const [exports, setExports] = useState<ExportLogItem[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const gUrl = statusFilter
        ? `/api/team/social-studio/graphics?status=${statusFilter}`
        : "/api/team/social-studio/graphics";
      const [gRes, eRes] = await Promise.all([
        fetch(gUrl).then((r) => r.json()),
        fetch("/api/team/social-studio/exports").then((r) => r.json()),
      ]);
      if (gRes.ok && gRes.data) setGraphics(gRes.data.graphics ?? []);
      if (eRes.ok && eRes.data) setExports(eRes.data.exports ?? []);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const updateStatus = async (id: string, status: GraphicStatus) => {
    const res = await fetch("/api/team/social-studio/graphics", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    if (res.ok) {
      toast.success(`Status updated to ${status}`);
      loadAll();
    } else {
      const j = await res.json();
      toast.error(j.error || "Status update failed");
    }
  };

  const deleteGraphic = async (id: string) => {
    const res = await fetch(`/api/team/social-studio/graphics?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      toast.success("Graphic removed");
      loadAll();
    }
  };

  return (
    <div className="space-y-8">
      <SectionHeader
        title="Export History & Content Library"
        subtitle="Manage saved graphic drafts, approval workflows, and historical PNG/JPG/PDF/ZIP exports"
        action={
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
          >
            <option value="">All Statuses</option>
            {["DRAFT", "READY_FOR_REVIEW", "APPROVED", "EXPORTED", "PUBLISHED", "ARCHIVED"].map(
              (s) => (
                <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
              )
            )}
          </select>
        }
      />

      {loading ? (
        <div className="h-48 rounded-xl bg-slate-100 animate-pulse" />
      ) : (
        <>
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Saved Graphics & Approval Pipeline ({graphics.length})
            </h3>
            {graphics.length === 0 ? (
              <EmptyDataState message="No saved graphics yet. Save a draft from the Graphic Designer." />
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5">Title</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Format</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Updated</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {graphics.map((g) => (
                      <tr key={g.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{g.title}</td>
                        <td className="px-4 py-2.5 text-slate-600">{g.category}</td>
                        <td className="px-4 py-2.5 text-slate-600">{g.format}</td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-[#0B5ED7]">
                            {g.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {new Date(g.updatedAt).toLocaleDateString("en-IN")}
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-1.5">
                          {g.status === "DRAFT" && (
                            <button
                              type="button"
                              onClick={() => updateStatus(g.id, "READY_FOR_REVIEW")}
                              className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 font-semibold"
                            >
                              Submit Review
                            </button>
                          )}
                          {canApprove && g.status !== "APPROVED" && (
                            <button
                              type="button"
                              onClick={() => updateStatus(g.id, "APPROVED")}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Approve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => updateStatus(g.id, "ARCHIVED")}
                            className="p-1 rounded hover:bg-slate-100 text-slate-500"
                            title="Archive"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                          {canApprove && (
                            <button
                              type="button"
                              onClick={() => deleteGraphic(g.id)}
                              className="p-1 rounded hover:bg-red-50 text-red-600"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Export Log ({exports.length})
            </h3>
            {exports.length === 0 ? (
              <EmptyDataState message="No exports recorded yet." />
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5">File Name</th>
                      <th className="px-4 py-2.5">Title</th>
                      <th className="px-4 py-2.5">Format</th>
                      <th className="px-4 py-2.5">Platform Size</th>
                      <th className="px-4 py-2.5">Source</th>
                      <th className="px-4 py-2.5">Exported At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {exports.map((ex) => (
                      <tr key={ex.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-medium flex items-center gap-1.5">
                          <FileDown className="w-3.5 h-3.5 text-[#0B5ED7]" />
                          {ex.fileName}
                        </td>
                        <td className="px-4 py-2.5">{ex.title}</td>
                        <td className="px-4 py-2.5 font-bold">{ex.format}</td>
                        <td className="px-4 py-2.5 text-slate-500">{ex.platformFormat || "—"}</td>
                        <td className="px-4 py-2.5 text-slate-500">{ex.reportSource || "—"}</td>
                        <td className="px-4 py-2.5 text-slate-500">
                          {new Date(ex.createdAt).toLocaleString("en-IN")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
