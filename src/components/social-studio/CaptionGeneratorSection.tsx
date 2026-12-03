"use client";

import React, { useEffect, useState } from "react";
import {
  generateGroundedCaption,
  type CaptionLanguage,
  type CaptionStyle,
} from "@/lib/social-studio/caption-generator";
import type { DesignerDraftPayload } from "./GraphicDesignerSection";
import { SectionHeader } from "./StudioCharts";
import { Copy, ExternalLink, Sparkles } from "lucide-react";
import { toast } from "sonner";

export function CaptionGeneratorSection({
  draftPayload,
}: {
  draftPayload: DesignerDraftPayload | null;
}) {
  const [title, setTitle] = useState(
    draftPayload?.title || "Atomic Pathshala — Performance Insights"
  );
  const [category, setCategory] = useState(
    draftPayload?.category || "TEST_PERFORMANCE"
  );
  const [language, setLanguage] = useState<CaptionLanguage>("EN");
  const [style, setStyle] = useState<CaptionStyle>("DATA_DRIVEN");
  const [notes, setNotes] = useState("");
  const [metrics, setMetrics] = useState<Array<{ label: string; value: string }>>(
    draftPayload?.metrics ?? [
      { label: "Platform", value: "Atomic Pathshala" },
      { label: "Mode", value: "Bilingual (EN + HI)" },
    ]
  );

  const [linkedinHeadline, setLinkedinHeadline] = useState("");
  const [linkedinCaption, setLinkedinCaption] = useState("");
  const [instagramCaption, setInstagramCaption] = useState("");
  const [shortCopy, setShortCopy] = useState("");
  const [cta, setCta] = useState("");
  const [hashtags, setHashtags] = useState("");

  useEffect(() => {
    if (draftPayload) {
      setTitle(draftPayload.title);
      setCategory(draftPayload.category);
      setMetrics(draftPayload.metrics);
    }
  }, [draftPayload]);

  const handleGenerate = () => {
    const out = generateGroundedCaption({
      title,
      category,
      language,
      style,
      metrics,
      notes,
    });
    setLinkedinHeadline(out.linkedinHeadline);
    setLinkedinCaption(out.linkedinCaption);
    setInstagramCaption(out.instagramCaption);
    setShortCopy(out.shortCopy);
    setCta(out.cta);
    setHashtags(out.hashtags.join(" "));
    toast.success("Grounded caption draft generated!");
  };

  useEffect(() => {
    handleGenerate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, style, title, category]);

  const copyText = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied to clipboard!`);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Content & Caption Generator"
        subtitle="Generate accurate LinkedIn & Instagram copy in English, Hindi, or Hinglish using verified report metrics"
        action={
          <div className="flex items-center gap-2">
            <a
              href="https://www.linkedin.com/feed/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Open LinkedIn <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href="https://www.instagram.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Open Instagram <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Controls */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Report / Post Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Language</label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as CaptionLanguage)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs"
              >
                <option value="EN">English</option>
                <option value="HI">Hindi (हिंदी)</option>
                <option value="HINGLISH">Hinglish</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Writing Style</label>
              <select
                value={style}
                onChange={(e) => setStyle(e.target.value as CaptionStyle)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs"
              >
                <option value="DATA_DRIVEN">Data-driven</option>
                <option value="PROFESSIONAL">Professional</option>
                <option value="EDUCATIONAL">Educational</option>
                <option value="MOTIVATIONAL">Motivational</option>
                <option value="PRODUCT_FOCUSED">Product-focused</option>
                <option value="TECH_FOCUSED">Technology-focused</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Additional Context (Optional)</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add key observation from the report..."
              className="w-full rounded-lg border border-slate-200 p-2.5 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-500">Bound Metrics</div>
            {metrics.map((m, idx) => (
              <div key={idx} className="flex justify-between text-xs bg-slate-50 rounded px-2.5 py-1.5">
                <span className="text-slate-600">{m.label}</span>
                <span className="font-bold text-slate-900">{m.value}</span>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleGenerate}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0B5ED7] text-white py-2 text-xs font-semibold hover:bg-[#094DB3]"
          >
            <Sparkles className="w-3.5 h-3.5" /> Regenerate Drafts
          </button>
        </div>

        {/* Outputs */}
        <div className="lg:col-span-2 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">LinkedIn Headline & Post</span>
              <button
                type="button"
                onClick={() => copyText(`${linkedinHeadline}\n\n${linkedinCaption}\n\n${hashtags}`, "LinkedIn post")}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B5ED7] hover:underline"
              >
                <Copy className="w-3.5 h-3.5" /> Copy Post Text
              </button>
            </div>
            <input
              type="text"
              value={linkedinHeadline}
              onChange={(e) => setLinkedinHeadline(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold"
            />
            <textarea
              rows={6}
              value={linkedinCaption}
              onChange={(e) => setLinkedinCaption(e.target.value)}
              className="w-full rounded-lg border border-slate-200 p-3 text-xs leading-relaxed"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">Instagram Caption</span>
              <button
                type="button"
                onClick={() => copyText(instagramCaption, "Instagram caption")}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B5ED7] hover:underline"
              >
                <Copy className="w-3.5 h-3.5" /> Copy Caption
              </button>
            </div>
            <textarea
              rows={5}
              value={instagramCaption}
              onChange={(e) => setInstagramCaption(e.target.value)}
              className="w-full rounded-lg border border-slate-200 p-3 text-xs leading-relaxed"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Short Promotional Copy & CTA</span>
              </div>
              <input
                type="text"
                value={shortCopy}
                onChange={(e) => setShortCopy(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                value={cta}
                onChange={(e) => setCta(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">Relevant Hashtags</span>
                <button
                  type="button"
                  onClick={() => copyText(hashtags, "Hashtags")}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B5ED7] hover:underline"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Hashtags
                </button>
              </div>
              <textarea
                rows={3}
                value={hashtags}
                onChange={(e) => setHashtags(e.target.value)}
                className="w-full rounded-lg border border-slate-200 p-2.5 text-xs"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
