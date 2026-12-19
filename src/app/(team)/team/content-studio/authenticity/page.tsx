"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  FileText,
  Image as ImageIcon,
  Wand2,
  Mic2,
  Palette,
  ShieldCheck,
  History,
  ArrowLeft,
  RefreshCw,
} from "lucide-react";
import { TextStudioPanel } from "@/components/team-portal/content-studio/authenticity/TextStudioPanel";
import { ImageStudioPanel } from "@/components/team-portal/content-studio/authenticity/ImageStudioPanel";
import { CreatorVoicePanel } from "@/components/team-portal/content-studio/authenticity/CreatorVoicePanel";
import { BrandStylePanel } from "@/components/team-portal/content-studio/authenticity/BrandStylePanel";
import { QualityCheckPanel } from "@/components/team-portal/content-studio/authenticity/QualityCheckPanel";
import { HistoryVersionsPanel } from "@/components/team-portal/content-studio/authenticity/HistoryVersionsPanel";
import type {
  BrandStyleProfileRow,
  CreatorVoiceProfileRow,
  ImportableAssetRow,
  ImportableScriptRow,
  ProviderOption,
  RefinementProjectRow,
} from "@/components/team-portal/content-studio/authenticity/client-types";

type SubmoduleTab =
  | "text"
  | "thumbnail"
  | "image"
  | "voice"
  | "brand"
  | "quality"
  | "history";

const TABS: Array<{ id: SubmoduleTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "text", label: "Text Studio", icon: FileText },
  { id: "thumbnail", label: "Thumbnail Studio", icon: ImageIcon },
  { id: "image", label: "Image Refinement Studio", icon: Wand2 },
  { id: "voice", label: "Creator Voice", icon: Mic2 },
  { id: "brand", label: "Brand Style", icon: Palette },
  { id: "quality", label: "Content Quality Check", icon: ShieldCheck },
  { id: "history", label: "History & Versions", icon: History },
];

export default function ContentAuthenticityStudioPage() {
  const [activeTab, setActiveTab] = useState<SubmoduleTab>("text");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Allow deep-linking a specific submodule, e.g. the Creative Studio home
  // links here with ?tab=image to open the Image Refinement Studio directly.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    const valid: SubmoduleTab[] = ["text", "thumbnail", "image", "voice", "brand", "quality", "history"];
    if (t && (valid as string[]).includes(t)) setActiveTab(t as SubmoduleTab);
  }, []);

  const [voiceProfiles, setVoiceProfiles] = useState<CreatorVoiceProfileRow[]>([]);
  const [brandProfiles, setBrandProfiles] = useState<BrandStyleProfileRow[]>([]);
  const [projects, setProjects] = useState<RefinementProjectRow[]>([]);
  const [importableScripts, setImportableScripts] = useState<ImportableScriptRow[]>([]);
  const [importableAssets, setImportableAssets] = useState<ImportableAssetRow[]>([]);
  const [textProviders, setTextProviders] = useState<ProviderOption[]>([]);
  const [imageProviders, setImageProviders] = useState<ProviderOption[]>([]);
  const [activeTextProject, setActiveTextProject] = useState<RefinementProjectRow | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/team/content-studio/authenticity/overview");
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to load Content Authenticity Studio");
      }
      const d = json.data;
      setVoiceProfiles(d.voiceProfiles || []);
      setBrandProfiles(d.brandProfiles || []);
      setProjects(d.projects || []);
      setImportableScripts(d.importableScripts || []);
      setImportableAssets(d.importableAssets || []);
      setTextProviders(d.providers?.text || []);
      setImageProviders(d.providers?.image || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const upsertProject = (updated: RefinementProjectRow) => {
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === updated.id);
      if (exists) {
        return prev.map((p) => (p.id === updated.id ? updated : p));
      }
      return [updated, ...prev];
    });
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Link
              href="/team/content-studio"
              className="text-xs text-slate-500 hover:text-[#0050cb] inline-flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Content Studio
            </Link>
            <span className="text-slate-300">/</span>
            <span className="text-xs font-medium text-[#0050cb]">Content Authenticity &amp; Refinement Studio</span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white mt-1">
            Content Authenticity Studio
          </h1>
          <p className="text-xs text-slate-500">
            Refine AI or draft text, thumbnails, and creatives into natural, creator-voiced, brand-consistent Atomic Pathshala communication.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Submodule Tabs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-1.5 flex flex-wrap gap-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                active
                  ? "bg-[#0050cb] text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Main Workspace */}
      {loading ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-xs text-slate-500">
          Loading Content Authenticity Studio...
        </div>
      ) : error ? (
        <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-xl p-6 text-center text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      ) : (
        <>
          {activeTab === "text" && (
            <TextStudioPanel
              key={activeTextProject?.id || "default-text"}
              voiceProfiles={voiceProfiles}
              brandProfiles={brandProfiles}
              projects={projects}
              importableScripts={importableScripts}
              textProviders={textProviders}
              activeProject={activeTextProject}
              onProjectUpdated={upsertProject}
            />
          )}
          {activeTab === "thumbnail" && (
            <ImageStudioPanel
              mode="THUMBNAIL"
              importableAssets={importableAssets}
              imageProviders={imageProviders}
              onProjectUpdated={upsertProject}
            />
          )}
          {activeTab === "image" && (
            <ImageStudioPanel
              mode="IMAGE"
              importableAssets={importableAssets}
              imageProviders={imageProviders}
              onProjectUpdated={upsertProject}
            />
          )}
          {activeTab === "voice" && (
            <CreatorVoicePanel
              profiles={voiceProfiles}
              onProfilesChanged={setVoiceProfiles}
            />
          )}
          {activeTab === "brand" && (
            <BrandStylePanel
              profiles={brandProfiles}
              onProfilesChanged={setBrandProfiles}
            />
          )}
          {activeTab === "quality" && <QualityCheckPanel />}
          {activeTab === "history" && (
            <HistoryVersionsPanel
              projects={projects}
              onProjectUpdated={upsertProject}
              onProjectDeleted={(id) =>
                setProjects((prev) => prev.filter((p) => p.id !== id))
              }
              onOpenInTextStudio={(proj) => {
                setActiveTextProject(proj);
                setActiveTab("text");
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
