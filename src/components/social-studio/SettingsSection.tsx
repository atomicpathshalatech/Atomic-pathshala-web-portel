"use client";

import React, { useEffect, useState } from "react";
import { SectionHeader } from "./StudioCharts";
import { Save } from "lucide-react";
import { toast } from "sonner";

export function SettingsSection({ canManage }: { canManage: boolean }) {
  const [brandName, setBrandName] = useState("Atomic Pathshala");
  const [tagline, setTagline] = useState("");
  const [taglineHindi, setTaglineHindi] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#0B5ED7");
  const [secondaryColor, setSecondaryColor] = useState("#0F172A");
  const [accentColor, setAccentColor] = useState("#38BDF8");
  const [websiteUrl, setWebsiteUrl] = useState("atomicpathshala.com");
  const [defaultFooter, setDefaultFooter] = useState("Atomic Pathshala • atomicpathshala.com");
  const [linkedinHandle, setLinkedinHandle] = useState("");
  const [instagramHandle, setInstagramHandle] = useState("");
  const [defaultLanguage, setDefaultLanguage] = useState("EN");
  const [integrations, setIntegrations] = useState({
    linkedinApiConfigured: false,
    instagramApiConfigured: false,
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/team/social-studio/settings")
      .then((r) => r.json())
      .then((res) => {
        if (res.ok && res.data?.settings) {
          const s = res.data.settings;
          setBrandName(s.brandName);
          setTagline(s.tagline);
          setTaglineHindi(s.taglineHindi);
          setPrimaryColor(s.primaryColor);
          setSecondaryColor(s.secondaryColor);
          setAccentColor(s.accentColor);
          setWebsiteUrl(s.websiteUrl);
          setDefaultFooter(s.defaultFooter);
          setLinkedinHandle(s.linkedinHandle ?? "");
          setInstagramHandle(s.instagramHandle ?? "");
          setDefaultLanguage(s.defaultLanguage);
          if (res.data.integrations) setIntegrations(res.data.integrations);
        }
      });
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    try {
      const res = await fetch("/api/team/social-studio/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName,
          tagline,
          taglineHindi,
          primaryColor,
          secondaryColor,
          accentColor,
          websiteUrl,
          defaultFooter,
          linkedinHandle: linkedinHandle || null,
          instagramHandle: instagramHandle || null,
          defaultLanguage,
        }),
      });
      if (res.ok) toast.success("Social Media Studio settings saved!");
      else toast.error("Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Social Media Studio Settings"
        subtitle="Configure Atomic Pathshala brand identity, default bilingual taglines, and official publishing API status"
      />

      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Brand Identity & Copy Defaults</h3>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Brand Name</label>
            <input type="text" value={brandName} onChange={(e) => setBrandName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">English Tagline</label>
            <input type="text" value={tagline} onChange={(e) => setTagline(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Hindi Tagline (हिंदी)</label>
            <input type="text" value={taglineHindi} onChange={(e) => setTaglineHindi(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Website URL</label>
              <input type="text" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Default Language</label>
              <select value={defaultLanguage} onChange={(e) => setDefaultLanguage(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <option value="EN">English</option>
                <option value="HI">Hindi</option>
                <option value="HINGLISH">Hinglish</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Default Graphic Footer</label>
            <input type="text" value={defaultFooter} onChange={(e) => setDefaultFooter(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Brand Color Palette</h3>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold">Atomic Blue</span>
                <input type="color" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} className="w-full h-9 rounded border border-slate-200" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold">Navy Card</span>
                <input type="color" value={secondaryColor} onChange={(e) => setSecondaryColor(e.target.value)} className="w-full h-9 rounded border border-slate-200" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold">Light Blue Accent</span>
                <input type="color" value={accentColor} onChange={(e) => setAccentColor(e.target.value)} className="w-full h-9 rounded border border-slate-200" />
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Social Channels & Official API Status</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">LinkedIn Handle</label>
                <input type="text" value={linkedinHandle} onChange={(e) => setLinkedinHandle(e.target.value)} placeholder="@atomicpathshala" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Instagram Handle</label>
                <input type="text" value={instagramHandle} onChange={(e) => setInstagramHandle(e.target.value)} placeholder="@atomicpathshala" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 text-xs space-y-1.5 text-slate-600">
              <div className="flex justify-between">
                <span>LinkedIn Official Publishing API:</span>
                <span className="font-bold">{integrations.linkedinApiConfigured ? "Connected" : "Manual Export Workflow"}</span>
              </div>
              <div className="flex justify-between">
                <span>Instagram Graph API:</span>
                <span className="font-bold">{integrations.instagramApiConfigured ? "Connected" : "Manual Export Workflow"}</span>
              </div>
            </div>
            {canManage && (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B5ED7] text-white px-4 py-2 text-xs font-semibold hover:bg-[#094DB3]"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? "Saving..." : "Save Settings"}
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
