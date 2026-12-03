"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { TopperCandidate, TopperTemplateType } from "@/lib/social-studio/topper-service";
import { EmptyDataState, SectionHeader, SendToDesignerButton } from "./StudioCharts";
import { ShieldAlert, ShieldCheck } from "lucide-react";

const TOPPER_TEMPLATES: Array<{ id: TopperTemplateType; label: string }> = [
  { id: "TEST_TOPPER", label: "Test Topper" },
  { id: "TOP_3_RANK_HOLDERS", label: "Top 3 Rank Holders" },
  { id: "TOP_10_LEADERBOARD", label: "Top 10 Leaderboard" },
  { id: "SUBJECT_TOPPER", label: "Subject Topper" },
  { id: "HIGHEST_ACCURACY", label: "Highest Accuracy" },
  { id: "MOST_IMPROVED", label: "Most Improved Student" },
  { id: "WEEKLY_ACHIEVER", label: "Weekly Achiever" },
  { id: "MONTHLY_ACHIEVER", label: "Monthly Achiever" },
  { id: "CONSISTENT_PERFORMER", label: "Consistent Performer" },
  { id: "PERFECT_SCORE", label: "Perfect Score Achievement" },
];

export function TopperStudioSection({
  onSendToDesigner,
}: {
  onSendToDesigner: (payload: {
    title: string;
    category: string;
    metrics: Array<{ label: string; value: string }>;
  }) => void;
}) {
  const [tests, setTests] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedTestId, setSelectedTestId] = useState("");
  const [templateType, setTemplateType] = useState<TopperTemplateType>("TEST_TOPPER");
  const [candidates, setCandidates] = useState<TopperCandidate[]>([]);
  const [selected, setSelected] = useState<TopperCandidate | null>(null);
  const [headline, setHeadline] = useState("Rank #1 — Outstanding Performance");
  const [hidePersonalInfo, setHidePersonalInfo] = useState(true);
  const [loading, setLoading] = useState(true);
  const [savingConsent, setSavingConsent] = useState(false);

  const loadToppers = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ templateType });
      if (selectedTestId) p.set("testId", selectedTestId);
      const res = await fetch(`/api/team/social-studio/toppers?${p.toString()}`);
      const json = await res.json();
      if (res.ok && json.ok) {
        setTests(json.data.tests ?? []);
        const list = (json.data.candidates ?? []) as TopperCandidate[];
        setCandidates(list);
        if (!selectedTestId && json.data.tests?.[0]?.id) {
          setSelectedTestId(json.data.tests[0].id);
        }
        setSelected(list[0] ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedTestId, templateType]);

  useEffect(() => {
    loadToppers();
  }, [loadToppers]);

  const handleToggleConsent = async (candidate: TopperCandidate, approve: boolean) => {
    setSavingConsent(true);
    try {
      const res = await fetch("/api/team/social-studio/toppers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: candidate.studentId,
          consentStatus: approve ? "APPROVED" : "REVOKED",
          allowName: approve,
          allowPhoto: approve,
          allowScore: approve,
        }),
      });
      if (res.ok) {
        await loadToppers();
      }
    } finally {
      setSavingConsent(false);
    }
  };

  const canShowIdentity =
    !hidePersonalInfo && selected?.consentStatus === "APPROVED" && selected?.allowName;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Topper & Achievement Studio"
        subtitle="Generate verified achievement cards with explicit student consent and privacy gates"
        action={
          selected && (
            <SendToDesignerButton
              label="Customize & Export in Designer"
              onClick={() =>
                onSendToDesigner({
                  title: headline,
                  category: "TOPPER_ANNOUNCEMENT",
                  metrics: [
                    {
                      label: "Achiever",
                      value: canShowIdentity ? selected.displayName : `Rank #${selected.rank} (${selected.studentIdCode})`,
                    },
                    { label: "Score", value: `${selected.score} / ${selected.maxMarks}` },
                    { label: "Accuracy", value: selected.accuracy !== null ? `${selected.accuracy}%` : "Data unavailable" },
                    { label: "Test", value: selected.testName },
                  ],
                })
              }
            />
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Test</label>
          <select
            value={selectedTestId}
            onChange={(e) => setSelectedTestId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
          >
            {tests.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Achievement Template</label>
          <select
            value={templateType}
            onChange={(e) => setTemplateType(e.target.value as TopperTemplateType)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
          >
            {TOPPER_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Card Headline</label>
          <input
            type="text"
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
          />
        </div>
      </div>

      {loading ? (
        <div className="h-56 rounded-xl bg-slate-100 animate-pulse" />
      ) : candidates.length === 0 ? (
        <EmptyDataState message="No topper candidates found for this test/template." />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Candidate Selector */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2 max-h-[500px] overflow-y-auto">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Verified Rankers
            </div>
            {candidates.map((c) => (
              <button
                key={c.studentId}
                type="button"
                onClick={() => setSelected(c)}
                className={`w-full text-left rounded-lg border p-3 transition-colors ${
                  selected?.studentId === c.studentId
                    ? "border-[#0B5ED7] bg-blue-50/50"
                    : "border-slate-100 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    #{c.rank} {c.realName ?? c.displayName}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      c.consentStatus === "APPROVED"
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-orange-50 text-orange-700"
                    }`}
                  >
                    {c.consentStatus}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Score: {c.score}/{c.maxMarks} • Acc: {c.accuracy ?? "—"}%
                </div>
              </button>
            ))}
          </div>

          {/* Live Preview & Consent Gate */}
          <div className="lg:col-span-2 space-y-4">
            {selected && (
              <>
                <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs">
                    {selected.consentStatus === "APPROVED" ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-orange-600" />
                    )}
                    <span>
                      Public Consent: <b>{selected.consentStatus}</b>
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={hidePersonalInfo}
                        onChange={(e) => setHidePersonalInfo(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Hide Personal Info (Anonymize)
                    </label>
                    <button
                      type="button"
                      disabled={savingConsent}
                      onClick={() =>
                        handleToggleConsent(selected, selected.consentStatus !== "APPROVED")
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        selected.consentStatus === "APPROVED"
                          ? "bg-orange-50 text-orange-700 hover:bg-orange-100"
                          : "bg-emerald-600 text-white hover:bg-emerald-700"
                      }`}
                    >
                      {selected.consentStatus === "APPROVED"
                        ? "Revoke Consent"
                        : "Approve Public Recognition"}
                    </button>
                  </div>
                </div>

                {/* Card Preview */}
                <div className="rounded-2xl bg-[#0F172A] text-white p-8 shadow-lg border border-slate-800 space-y-6">
                  <div className="flex items-center justify-between">
                    <span className="px-3 py-1 rounded-full bg-slate-800 text-[#38BDF8] text-xs font-bold tracking-wider uppercase">
                      {TOPPER_TEMPLATES.find((t) => t.id === templateType)?.label}
                    </span>
                    <span className="text-xs font-semibold text-slate-400">
                      Atomic Pathshala
                    </span>
                  </div>

                  <div>
                    <h3 className="text-2xl font-black tracking-tight">{headline}</h3>
                    <p className="text-slate-300 text-sm mt-1">
                      {canShowIdentity
                        ? selected.displayName
                        : `Rank #${selected.rank} • Learner ID ${selected.studentIdCode}`}
                      {selected.batchName ? ` • ${selected.batchName}` : ""}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-4">
                    <div className="rounded-xl bg-[#0B5ED7] p-4">
                      <div className="text-[11px] uppercase tracking-wider text-blue-100">Rank</div>
                      <div className="text-2xl font-black mt-1">#{selected.rank}</div>
                    </div>
                    <div className="rounded-xl bg-slate-800 p-4">
                      <div className="text-[11px] uppercase tracking-wider text-slate-400">Score</div>
                      <div className="text-2xl font-black mt-1">
                        {selected.score}
                        <span className="text-sm font-normal text-slate-400">/{selected.maxMarks}</span>
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-800 p-4">
                      <div className="text-[11px] uppercase tracking-wider text-slate-400">Accuracy</div>
                      <div className="text-2xl font-black text-emerald-400 mt-1">
                        {selected.accuracy !== null ? `${selected.accuracy}%` : "N/A"}
                      </div>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                    <span>{selected.testName}</span>
                    <span>atomicpathshala.com</span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
