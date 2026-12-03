"use client";

import React, { useEffect, useState } from "react";
import type {
  VerifiedAiFeature,
  VerifiedProductFeature,
} from "@/lib/social-studio/showcase-catalog";
import { EmptyDataState, SectionHeader, SendToDesignerButton } from "./StudioCharts";
import { CheckCircle2, Cpu, Layers } from "lucide-react";

export function ShowcaseSection({
  mode,
  onSendToDesigner,
}: {
  mode: "product" | "ai";
  onSendToDesigner: (payload: {
    title: string;
    category: string;
    metrics: Array<{ label: string; value: string }>;
    screenshotUrl?: string;
    subtitle?: string;
  }) => void;
}) {
  const [productFeatures, setProductFeatures] = useState<VerifiedProductFeature[]>([]);
  const [aiFeatures, setAiFeatures] = useState<VerifiedAiFeature[]>([]);
  const [screenshots, setScreenshots] = useState<Array<{ id: string; title: string; url: string }>>([]);
  const [selectedScreenshot, setSelectedScreenshot] = useState<string>("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/team/social-studio/showcase")
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && res.data) {
          setProductFeatures(res.data.productFeatures ?? []);
          setAiFeatures(res.data.aiFeatures ?? []);
          setScreenshots(res.data.platformScreenshots ?? []);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div className="h-56 rounded-xl bg-slate-100 animate-pulse" />;
  }

  if (mode === "product") {
    return (
      <div className="space-y-6">
        <SectionHeader
          title="Product & Feature Showcase"
          subtitle="Showcase verified live Atomic Pathshala capabilities with genuine platform screenshots"
          action={
            screenshots.length > 0 && (
              <select
                value={selectedScreenshot}
                onChange={(e) => setSelectedScreenshot(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
              >
                <option value="">Optional: Attach Platform Media Asset</option>
                {screenshots.map((s) => (
                  <option key={s.id} value={s.url}>
                    {s.title || s.id}
                  </option>
                ))}
              </select>
            )
          }
        />

        {productFeatures.length === 0 ? (
          <EmptyDataState message="No verified features loaded." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {productFeatures.map((f) => (
              <div
                key={f.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#0B5ED7] bg-blue-50 px-2.5 py-0.5 rounded-full">
                      {f.category}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Verified Live
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#0B5ED7]" />
                    {f.title}
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{f.description}</p>
                  <ul className="space-y-1 text-xs text-slate-700 pt-1">
                    {f.highlights.map((h, i) => (
                      <li key={i} className="flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />
                        {h}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 truncate">{f.cta}</span>
                  <SendToDesignerButton
                    label="Create Graphic"
                    onClick={() =>
                      onSendToDesigner({
                        title: f.title,
                        subtitle: f.studentBenefit,
                        category: "FEATURE_SHOWCASE",
                        screenshotUrl: selectedScreenshot || undefined,
                        metrics: f.highlights.map((h, i) => ({
                          label: `Highlight ${i + 1}`,
                          value: h,
                        })),
                      })
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="AI & Technology Showcase"
        subtitle="Verified AI workflows in Atomic Pathshala with transparent Live / Beta / Planned status"
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {aiFeatures.map((ai) => (
          <div
            key={ai.id}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <Cpu className="w-4 h-4 text-[#0B5ED7]" />
                  {ai.name}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    ai.status === "LIVE"
                      ? "bg-emerald-50 text-emerald-700"
                      : ai.status === "BETA"
                      ? "bg-blue-50 text-[#0B5ED7]"
                      : "bg-orange-50 text-orange-700"
                  }`}
                >
                  {ai.status}
                </span>
              </div>
              <p className="text-xs text-slate-600">{ai.whatItDoes}</p>
              <div className="rounded-lg bg-slate-50 p-3 text-[11px] text-slate-700">
                <span className="font-bold">Workflow:</span> {ai.actualWorkflow}
              </div>
              <div className="text-xs text-emerald-700 font-medium">
                Student Benefit: {ai.studentBenefit}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <span className="text-[11px] text-slate-400 truncate max-w-[60%]">
                Module: {ai.verifiedModule}
              </span>
              <SendToDesignerButton
                label="Showcase AI Feature"
                onClick={() =>
                  onSendToDesigner({
                    title: `${ai.name} (${ai.status})`,
                    subtitle: ai.whatItDoes,
                    category: "AI_TECH_SHOWCASE",
                    metrics: [
                      { label: "Status", value: ai.status },
                      { label: "Student Benefit", value: ai.studentBenefit },
                    ],
                  })
                }
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
