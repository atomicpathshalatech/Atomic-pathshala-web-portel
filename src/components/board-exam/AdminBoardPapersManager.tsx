"use client";

import React, { useEffect, useState, useCallback } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  FileText,
  Eye,
  Save,
  XCircle,
  Loader2,
  Globe,
  Lock,
  CheckCheck,
} from "lucide-react";

type SourcePaperSummary = {
  id: string;
  title: string;
  year: number;
  setCode: string | null;
  subjectCode: string;
  medium: string;
  fullMarks: number;
  declaredTotalQuestions: number;
  extractedTotalQuestions: number;
  missingQuestionsCount: number;
  isReconciled: boolean;
  answerKeyAvailable: boolean;
  workflowStatus: string;
  isPublished: boolean;
  board: { code: string; shortName: string; name: string };
  boardClass: { code: string; name: string };
  boardSubject: { code: string; name: string };
  sourceDocument?: {
    filename: string;
    totalPrintedPages: number | null;
    pagesProvided: number | null;
    missingPages: number[];
  } | null;
  previousYearPaper?: { id: string; isPublished: boolean; downloadCount: number } | null;
  verificationBreakdown: Record<string, number>;
};

export function AdminBoardPapersManager() {
  const [papers, setPapers] = useState<SourcePaperSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [yearFilter, setYearFilter] = useState<string>("ALL");
  const [subjectFilter, setSubjectFilter] = useState<string>("ALL");
  const [selectedPaper, setSelectedPaper] = useState<any | null>(null);
  const [loadingPaper, setLoadingPaper] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{ textEn: string; textHi: string; marks: number }>({
    textEn: "",
    textHi: "",
    marks: 1,
  });
  const [saving, setSaving] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadPapers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (yearFilter !== "ALL") qs.set("year", yearFilter);
      if (subjectFilter !== "ALL") qs.set("subject", subjectFilter);
      const res = await fetch(`/api/team/board-exam/papers?${qs.toString()}`);
      const data = await res.json();
      if (res.ok) setPapers(data.papers || []);
    } finally {
      setLoading(false);
    }
  }, [yearFilter, subjectFilter]);

  useEffect(() => {
    loadPapers();
  }, [loadPapers]);

  const openPaperDetail = async (sourcePaperId: string) => {
    setLoadingPaper(true);
    setBannerMsg(null);
    try {
      const res = await fetch(`/api/team/board-exam/papers?sourcePaperId=${sourcePaperId}`);
      const data = await res.json();
      if (res.ok && data.paper) setSelectedPaper(data.paper);
    } finally {
      setLoadingPaper(false);
    }
  };

  const togglePublish = async (p: SourcePaperSummary) => {
    setBannerMsg(null);
    const res = await fetch("/api/team/board-exam/papers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "toggle_publish_paper",
        sourcePaperId: p.id,
        isPublished: !p.isPublished,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setBannerMsg({ type: "err", text: data.error || "Failed to update publish status." });
      return;
    }
    setBannerMsg({
      type: "ok",
      text: `${p.title} is now ${!p.isPublished ? "Published to Students" : "Unpublished"}.`,
    });
    loadPapers();
  };

  const updateQuestionStatus = async (questionId: string, status: string) => {
    setSaving(true);
    try {
      const res = await fetch("/api/team/board-exam/papers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_question", questionId, verificationStatus: status }),
      });
      if (res.ok && selectedPaper) {
        await openPaperDetail(selectedPaper.id);
        loadPapers();
      }
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async (questionId: string) => {
    setSaving(true);
    try {
      const res = await fetch("/api/team/board-exam/papers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_question",
          questionId,
          textEn: editDraft.textEn,
          textHi: editDraft.textHi,
          marks: editDraft.marks,
        }),
      });
      if (res.ok && selectedPaper) {
        setEditingId(null);
        await openPaperDetail(selectedPaper.id);
      }
    } finally {
      setSaving(false);
    }
  };

  const bulkVerify = async (sourcePaperId: string) => {
    setSaving(true);
    try {
      const res = await fetch("/api/team/board-exam/papers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bulk_verify_paper", sourcePaperId, status: "VERIFIED" }),
      });
      if (res.ok) {
        setBannerMsg({ type: "ok", text: "All questions in this paper marked Verified." });
        await openPaperDetail(sourcePaperId);
        loadPapers();
      }
    } finally {
      setSaving(false);
    }
  };

  const card = "bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl";

  return (
    <div className="space-y-4">
      {bannerMsg && (
        <div
          className={`px-3.5 py-2.5 rounded-xl text-xs font-medium flex items-center justify-between ${
            bannerMsg.type === "ok"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
              : "bg-rose-50 text-rose-800 border border-rose-200"
          }`}
        >
          <span>{bannerMsg.text}</span>
          <button type="button" onClick={() => setBannerMsg(null)} className="text-[11px] underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className={`${card} p-3.5 flex flex-wrap items-center justify-between gap-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
          >
            <option value="ALL">All Years (2026–2022)</option>
            <option value="2026">2026</option>
            <option value="2025">2025</option>
            <option value="2024">2024</option>
            <option value="2023">2023</option>
            <option value="2022">2022</option>
          </select>
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
          >
            <option value="ALL">All Subjects</option>
            <option value="117">Physics (117)</option>
            <option value="118">Chemistry (118)</option>
            <option value="119">Biology (119)</option>
            <option value="121">Mathematics (121)</option>
            <option value="105">English (105)</option>
            <option value="106">Hindi (106)</option>
          </select>
        </div>
        <span className="text-[11px] text-slate-500">
          {papers.length} source paper{papers.length === 1 ? "" : "s"} loaded
        </span>
      </div>

      {/* Papers Table */}
      <div className={`${card} overflow-hidden`}>
        {loading ? (
          <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading extracted source papers...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-[11px] text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5">Paper</th>
                  <th className="px-3 py-2.5">Medium / Set</th>
                  <th className="px-3 py-2.5">Reconciliation</th>
                  <th className="px-3 py-2.5">Verification</th>
                  <th className="px-3 py-2.5">Student Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {papers.map((p) => {
                  const verifiedCount = p.verificationBreakdown?.VERIFIED || 0;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-white">{p.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {p.sourceDocument?.filename || "JSON Source"} ·{" "}
                          {p.sourceDocument?.pagesProvided ?? "?"}/{p.sourceDocument?.totalPrintedPages ?? "?"} pages
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium">
                          {p.medium} · Set {p.setCode || "A"}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        {p.isReconciled ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {p.extractedTotalQuestions}/{p.declaredTotalQuestions}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {p.extractedTotalQuestions}/{p.declaredTotalQuestions} (-{p.missingQuestionsCount})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {verifiedCount}/{p.extractedTotalQuestions} verified
                      </td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => togglePublish(p)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold transition ${
                            p.isPublished
                              ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                          }`}
                        >
                          {p.isPublished ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                          {p.isPublished ? "Published" : "Draft / Gated"}
                        </button>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => openPaperDetail(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Inspect ({p.extractedTotalQuestions})
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Selected Paper Inspector */}
      {loadingPaper && (
        <div className={`${card} p-6 flex items-center justify-center gap-2 text-xs text-slate-500`}>
          <Loader2 className="w-4 h-4 animate-spin" /> Loading paper questions...
        </div>
      )}

      {selectedPaper && !loadingPaper && (
        <div className={`${card} p-4 sm:p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                {selectedPaper.title}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {selectedPaper.extractedTotalQuestions}/{selectedPaper.declaredTotalQuestions} questions ·{" "}
                {selectedPaper.isReconciled ? "Reconciled" : `Missing ${selectedPaper.missingQuestionsCount} questions`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => bulkVerify(selectedPaper.id)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Verify All Questions
              </button>
              <button
                type="button"
                onClick={() => setSelectedPaper(null)}
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
              >
                Close
              </button>
            </div>
          </div>

          <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
            {(selectedPaper.questions || []).map((q: any) => {
              const isEditing = editingId === q.id;
              return (
                <div
                  key={q.id}
                  className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-slate-900 dark:text-white">
                        [{q.sectionCode}] Q.{q.questionNumber}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700 text-[10px]">
                        {q.questionType} · {q.marks}M
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          q.verificationStatus === "VERIFIED"
                            ? "bg-emerald-100 text-emerald-800"
                            : q.verificationStatus === "REJECTED"
                            ? "bg-rose-100 text-rose-800"
                            : q.verificationStatus === "NEEDS_CORRECTION"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {q.verificationStatus}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {!isEditing ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(q.id);
                            setEditDraft({
                              textEn: q.textEn || "",
                              textHi: q.textHi || "",
                              marks: q.marks || 1,
                            });
                          }}
                          className="px-2 py-1 rounded border border-slate-200 text-[11px] hover:bg-white"
                        >
                          Edit
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => saveEdit(q.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 text-white text-[11px]"
                        >
                          <Save className="w-3 h-3" /> Save
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => updateQuestionStatus(q.id, "VERIFIED")}
                        className="px-2 py-1 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] hover:bg-emerald-100"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => updateQuestionStatus(q.id, "NEEDS_CORRECTION")}
                        className="px-2 py-1 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[11px] hover:bg-amber-100"
                      >
                        Flag
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => updateQuestionStatus(q.id, "REJECTED")}
                        className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] hover:bg-rose-100"
                      >
                        <XCircle className="w-3 h-3" /> Reject
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2 pt-1">
                      <textarea
                        rows={2}
                        value={editDraft.textHi}
                        onChange={(e) => setEditDraft((d) => ({ ...d, textHi: e.target.value }))}
                        placeholder="Hindi text"
                        className="w-full rounded-lg border border-slate-200 p-2 text-xs"
                      />
                      <textarea
                        rows={2}
                        value={editDraft.textEn}
                        onChange={(e) => setEditDraft((d) => ({ ...d, textEn: e.target.value }))}
                        placeholder="English text"
                        className="w-full rounded-lg border border-slate-200 p-2 text-xs"
                      />
                    </div>
                  ) : (
                    <div className="text-xs text-slate-800 dark:text-slate-200 space-y-1">
                      {q.textHi && <p className="leading-relaxed">{q.textHi}</p>}
                      {q.textEn && <p className="leading-relaxed text-slate-600 dark:text-slate-300">{q.textEn}</p>}
                      {Array.isArray(q.options) && q.options.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-1 text-[11px] text-slate-600 dark:text-slate-400">
                          {q.options.map((o: any) => (
                            <div key={o.id}>
                              <span className="font-semibold">({o.label})</span> {o.textHi || ""}
                              {o.textHi && o.textEn ? " / " : ""}
                              {o.textEn || ""}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
