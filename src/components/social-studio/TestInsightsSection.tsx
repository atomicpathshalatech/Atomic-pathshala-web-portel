"use client";

import React, { useCallback, useEffect, useState } from "react";
import type {
  TestCatalogItem,
  TestInsightsDetail,
} from "@/lib/social-studio/test-insights-service";
import {
  EmptyDataState,
  formatMetric,
  KpiCard,
  SectionHeader,
  SendToDesignerButton,
  SvgBarChart,
} from "./StudioCharts";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

export function TestInsightsSection({
  onSendToDesigner,
}: {
  onSendToDesigner: (payload: {
    title: string;
    category: string;
    metrics: Array<{ label: string; value: string }>;
  }) => void;
}) {
  const [series, setSeries] = useState<Array<{ id: string; name: string }>>([]);
  const [tests, setTests] = useState<TestCatalogItem[]>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);

  const [selectedSeriesId, setSelectedSeriesId] = useState("");
  const [selectedTestId, setSelectedTestId] = useState("");
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [compareTestId, setCompareTestId] = useState("");

  const [detail, setDetail] = useState<TestInsightsDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<
    "subjects" | "questions" | "chapters" | "students" | "compare"
  >("subjects");

  useEffect(() => {
    fetch("/api/team/social-studio/test-insights")
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && res.data) {
          setSeries(res.data.series ?? []);
          setTests(res.data.tests ?? []);
          setBatches(res.data.batches ?? []);
          const firstWithAttempts =
            (res.data.tests as TestCatalogItem[]).find((t) => t.attemptCount > 0) ??
            res.data.tests[0];
          if (firstWithAttempts) setSelectedTestId(firstWithAttempts.id);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const loadDetail = useCallback(async () => {
    if (!selectedTestId) {
      setDetail(null);
      return;
    }
    setLoading(true);
    try {
      const p = new URLSearchParams({ testId: selectedTestId });
      if (selectedBatchId) p.set("batchId", selectedBatchId);
      if (compareTestId) p.set("compareTestId", compareTestId);
      const res = await fetch(`/api/team/social-studio/test-insights?${p.toString()}`);
      const json = await res.json();
      if (res.ok && json.ok) {
        setDetail(json.data);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedTestId, selectedBatchId, compareTestId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const filteredTests = selectedSeriesId
    ? tests.filter((t) => t.testSeriesId === selectedSeriesId)
    : tests;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Test Performance Insights"
        subtitle="Deep subject, question, chapter, and comparative diagnostics from real test attempts"
        action={
          detail && (
            <SendToDesignerButton
              label="Design Test Report Graphic"
              onClick={() =>
                onSendToDesigner({
                  title: `${detail.overview.name} — Performance Report`,
                  category: "TEST_PERFORMANCE",
                  metrics: [
                    { label: "Students Appeared", value: formatMetric(detail.overview.appeared) },
                    { label: "Average Score", value: `${formatMetric(detail.overview.avgMarks)} / ${detail.overview.maxMarks}` },
                    { label: "Highest Score", value: formatMetric(detail.overview.highestMarks) },
                    { label: "Average Accuracy", value: formatMetric(detail.overview.avgAccuracy, "%") },
                    ...detail.subjectAnalysis.map((s) => ({
                      label: `${s.subject} Accuracy`,
                      value: formatMetric(s.avgAccuracy, "%"),
                    })),
                  ],
                })
              }
            />
          )
        }
      />

      {/* Selectors */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Test Series</label>
          <select
            value={selectedSeriesId}
            onChange={(e) => setSelectedSeriesId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
          >
            <option value="">All Test Series</option>
            {series.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Individual Test</label>
          <select
            value={selectedTestId}
            onChange={(e) => setSelectedTestId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium"
          >
            <option value="">Select a test...</option>
            {filteredTests.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.attemptCount} attempts)
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Batch Filter</label>
          <select
            value={selectedBatchId}
            onChange={(e) => setSelectedBatchId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
          >
            <option value="">All Batches</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Compare With Test</label>
          <select
            value={compareTestId}
            onChange={(e) => setCompareTestId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
          >
            <option value="">None</option>
            {tests
              .filter((t) => t.id !== selectedTestId)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
        </div>
      </div>

      {loading ? (
        <div className="h-48 rounded-xl bg-slate-100 animate-pulse" />
      ) : !detail ? (
        <EmptyDataState message="Select a test above to view detailed performance analytics." />
      ) : (
        <div className="space-y-6">
          {/* A. TEST OVERVIEW */}
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <KpiCard variant="navy" label="Appeared" value={formatMetric(detail.overview.appeared)} subValue={detail.overview.totalRegistered !== null ? `Reg: ${detail.overview.totalRegistered} • Abs: ${detail.overview.absent}` : `Completion: ${formatMetric(detail.overview.completionRate, "%")}`} />
            <KpiCard variant="blue" label="Avg Marks" value={formatMetric(detail.overview.avgMarks)} subValue={`Max: ${detail.overview.maxMarks} (${detail.overview.questionCount} Qs)`} />
            <KpiCard label="Highest / Lowest" value={`${formatMetric(detail.overview.highestMarks)} / ${formatMetric(detail.overview.lowestMarks)}`} subValue={`Median: ${formatMetric(detail.overview.medianMarks)}`} />
            <KpiCard label="Avg Accuracy" value={formatMetric(detail.overview.avgAccuracy, "%")} trend="positive" />
            <KpiCard label="Avg Attempted" value={formatMetric(detail.overview.avgAttempted)} subValue={`of ${detail.overview.questionCount} Qs`} />
            <KpiCard label="Avg Time Taken" value={detail.overview.avgTimeTakenSec !== null ? `${Math.round(detail.overview.avgTimeTakenSec / 60)} min` : "Data unavailable"} />
          </div>

          {/* Sub-navigation Tabs */}
          <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
            {(
              [
                ["subjects", "Subject-wise Analysis"],
                ["questions", "Question-wise Diagnostics"],
                ["chapters", "Chapter-wise Breakdown"],
                ["students", "Student Performance"],
                ["compare", "Comparative Analysis"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === id
                    ? "bg-[#0F172A] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* B. SUBJECT-WISE ANALYSIS */}
          {activeTab === "subjects" && (
            <div className="space-y-4">
              {detail.subjectAnalysis.length === 0 ? (
                <EmptyDataState message="No subject sections found for this test." />
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {detail.subjectAnalysis.map((s) => (
                      <div key={s.subject} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="font-bold text-slate-900">{s.subject}</h4>
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-[#0B5ED7]">
                            {s.questionCount} Qs • {s.maxMarks} Marks
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded-lg bg-slate-50 p-2">
                            <div className="text-slate-500">Avg Score</div>
                            <div className="font-bold text-slate-900">{formatMetric(s.avgScore)}</div>
                          </div>
                          <div className="rounded-lg bg-slate-50 p-2">
                            <div className="text-slate-500">Avg Accuracy</div>
                            <div className="font-bold text-emerald-600">{formatMetric(s.avgAccuracy, "%")}</div>
                          </div>
                          <div className="rounded-lg bg-slate-50 p-2">
                            <div className="text-slate-500">Avg Correct / Wrong</div>
                            <div className="font-bold text-slate-900">
                              {formatMetric(s.avgCorrect)} / <span className="text-orange-600">{formatMetric(s.avgIncorrect)}</span>
                            </div>
                          </div>
                          <div className="rounded-lg bg-slate-50 p-2">
                            <div className="text-slate-500">Avg Attempted / Unatt.</div>
                            <div className="font-bold text-slate-900">
                              {formatMetric(s.avgAttempted)} / {formatMetric(s.avgUnattempted)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="text-xs font-bold text-slate-700 mb-3">Subject Accuracy Comparison</div>
                    <SvgBarChart
                      data={detail.subjectAnalysis.map((s) => ({
                        label: s.subject,
                        value: s.avgAccuracy ?? 0,
                      }))}
                      suffix="%"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* C. QUESTION-WISE ANALYSIS */}
          {activeTab === "questions" && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-bold text-orange-600 mb-2">Most Difficult Questions</div>
                  {detail.highlights.mostDifficult.length === 0 ? (
                    <p className="text-xs text-slate-500">No responses recorded yet.</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs">
                      {detail.highlights.mostDifficult.map((q) => (
                        <li key={q.questionId} className="flex justify-between">
                          <span className="text-slate-700">Q{q.questionNumber} ({q.subject} • {q.chapter})</span>
                          <span className="font-bold text-orange-600">{formatMetric(q.correctPct, "%")}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-bold text-emerald-600 mb-2">Easiest Questions</div>
                  {detail.highlights.easiest.length === 0 ? (
                    <p className="text-xs text-slate-500">No responses recorded yet.</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs">
                      {detail.highlights.easiest.map((q) => (
                        <li key={q.questionId} className="flex justify-between">
                          <span className="text-slate-700">Q{q.questionNumber} ({q.subject} • {q.chapter})</span>
                          <span className="font-bold text-emerald-600">{formatMetric(q.correctPct, "%")}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-bold text-red-600 mb-2">Common Wrong-Option Traps (≥25%)</div>
                  {detail.highlights.commonWrongOptionTraps.length === 0 ? (
                    <p className="text-xs text-slate-500">No dominant wrong-option traps detected.</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs">
                      {detail.highlights.commonWrongOptionTraps.map((q) => (
                        <li key={q.questionId} className="flex justify-between">
                          <span className="text-slate-700">Q{q.questionNumber} ({q.chapter})</span>
                          <span className="font-bold text-red-600">
                            Opt {q.dominantWrongOption?.option} ({q.dominantWrongOption?.pct}%)
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5">Q#</th>
                      <th className="px-3 py-2.5">Subject</th>
                      <th className="px-3 py-2.5">Chapter</th>
                      <th className="px-3 py-2.5">Observed Difficulty</th>
                      <th className="px-3 py-2.5 text-right">Correct %</th>
                      <th className="px-3 py-2.5 text-right">Incorrect %</th>
                      <th className="px-3 py-2.5 text-right">Unattempted %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.questionAnalysis.slice(0, 100).map((q) => (
                      <tr key={q.questionId} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-bold">Q{q.questionNumber}</td>
                        <td className="px-3 py-2">{q.subject}</td>
                        <td className="px-3 py-2 text-slate-600">{q.chapter}</td>
                        <td className="px-3 py-2">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                            {q.observedDifficulty}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-600">{formatMetric(q.correctPct, "%")}</td>
                        <td className="px-3 py-2 text-right text-orange-600">{formatMetric(q.incorrectPct, "%")}</td>
                        <td className="px-3 py-2 text-right text-slate-500">{formatMetric(q.unattemptedPct, "%")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* D. CHAPTER-WISE ANALYSIS */}
          {activeTab === "chapters" && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">Subject</th>
                    <th className="px-4 py-2.5">Chapter</th>
                    <th className="px-4 py-2.5 text-right">Questions</th>
                    <th className="px-4 py-2.5 text-right">Avg Accuracy</th>
                    <th className="px-4 py-2.5 text-right">Avg Score Contribution</th>
                    <th className="px-4 py-2.5">Classification</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.chapterAnalysis.map((c, idx) => (
                    <tr key={`${c.subject}-${c.chapter}-${idx}`} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-medium">{c.subject}</td>
                      <td className="px-4 py-2.5">{c.chapter}</td>
                      <td className="px-4 py-2.5 text-right">{c.questionCount}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{formatMetric(c.avgAccuracy, "%")}</td>
                      <td className="px-4 py-2.5 text-right">{formatMetric(c.avgScoreContribution)}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            c.classification === "STRONG"
                              ? "bg-emerald-50 text-emerald-700"
                              : c.classification === "WEAK"
                              ? "bg-orange-50 text-orange-700"
                              : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {c.classification}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* E. STUDENT PERFORMANCE */}
          {activeTab === "students" && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">Rank</th>
                    <th className="px-4 py-2.5">Student</th>
                    <th className="px-4 py-2.5">Batch</th>
                    <th className="px-4 py-2.5 text-right">Marks</th>
                    <th className="px-4 py-2.5 text-right">Accuracy</th>
                    <th className="px-4 py-2.5 text-right">Attempted</th>
                    <th className="px-4 py-2.5 text-right">Correct / Wrong</th>
                    <th className="px-4 py-2.5 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.studentPerformance.map((st) => (
                    <tr key={st.studentId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-bold text-[#0B5ED7]">#{st.rank}</td>
                      <td className="px-4 py-2.5 font-medium">
                        {st.displayName}
                        {st.isAnonymized && (
                          <span className="ml-1.5 text-[10px] text-slate-400">(Anonymized)</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500">{st.batchName ?? "—"}</td>
                      <td className="px-4 py-2.5 text-right font-bold">{st.marks} / {st.maxMarks}</td>
                      <td className="px-4 py-2.5 text-right">{formatMetric(st.accuracy, "%")}</td>
                      <td className="px-4 py-2.5 text-right">{st.attempted}</td>
                      <td className="px-4 py-2.5 text-right">
                        <span className="text-emerald-600 font-semibold">{st.correct}</span> /{" "}
                        <span className="text-orange-600">{st.incorrect}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-500">
                        {st.timeTakenSec ? `${Math.round(st.timeTakenSec / 60)}m` : "Data unavailable"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* F. COMPARATIVE ANALYSIS */}
          {activeTab === "compare" && (
            <div className="space-y-4">
              {!detail.comparison ? (
                <EmptyDataState message="Select a second test in 'Compare With Test' above to run comparative diagnostics." />
              ) : (
                <>
                  {!detail.comparison.comparable ? (
                    <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 flex items-start gap-3 text-xs text-orange-800">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">Tests Are Not Directly Comparable</div>
                        <ul className="list-disc pl-4 mt-1 space-y-0.5">
                          {detail.comparison.warnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 flex items-center gap-2 text-xs text-emerald-800 font-medium">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      Both tests share identical question count, max marks, and marking scheme.
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="text-xs font-bold text-[#0B5ED7]">{detail.comparison.testA.name}</div>
                      <div className="mt-2 text-xs text-slate-600 space-y-1">
                        <div>Appeared: <b>{detail.comparison.testA.appeared}</b></div>
                        <div>Avg Marks: <b>{formatMetric(detail.comparison.testA.avgMarks)}</b> / {detail.comparison.testA.maxMarks}</div>
                        <div>Avg Accuracy: <b>{formatMetric(detail.comparison.testA.avgAccuracy, "%")}</b></div>
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="text-xs font-bold text-slate-900">{detail.comparison.testB.name}</div>
                      <div className="mt-2 text-xs text-slate-600 space-y-1">
                        <div>Appeared: <b>{detail.comparison.testB.appeared}</b></div>
                        <div>Avg Marks: <b>{formatMetric(detail.comparison.testB.avgMarks)}</b> / {detail.comparison.testB.maxMarks}</div>
                        <div>Avg Accuracy: <b>{formatMetric(detail.comparison.testB.avgAccuracy, "%")}</b></div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
