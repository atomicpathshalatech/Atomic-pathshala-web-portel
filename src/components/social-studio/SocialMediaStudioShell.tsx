"use client";

import React, { useState } from "react";
import type { StudioSectionId } from "@/lib/social-studio/types";
import { OverviewSection } from "./OverviewSection";
import { TestInsightsSection } from "./TestInsightsSection";
import { SubjectChapterSection } from "./SubjectChapterSection";
import { StudentGrowthSection } from "./StudentGrowthSection";
import { TopperStudioSection } from "./TopperStudioSection";
import { PlatformGrowthSection } from "./PlatformGrowthSection";
import { LearningActivitySection } from "./LearningActivitySection";
import { ShowcaseSection } from "./ShowcaseSection";
import {
  GraphicDesignerSection,
  type DesignerDraftPayload,
} from "./GraphicDesignerSection";
import { CaptionGeneratorSection } from "./CaptionGeneratorSection";
import { ExportHistorySection } from "./ExportHistorySection";
import { TemplatesSection } from "./TemplatesSection";
import { SettingsSection } from "./SettingsSection";
import {
  Activity,
  Award,
  BarChart3,
  BookOpen,
  Cpu,
  FileSpreadsheet,
  History,
  LayoutGrid,
  LayoutTemplate,
  MessageSquareText,
  Palette,
  Rocket,
  Settings,
  TrendingUp,
} from "lucide-react";

const NAV_ITEMS: Array<{
  id: StudioSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "Overview Dashboard", icon: LayoutGrid },
  { id: "test-insights", label: "Test Performance Insights", icon: FileSpreadsheet },
  { id: "subject-chapter", label: "Subject & Chapter Analytics", icon: BookOpen },
  { id: "student-growth", label: "Student Growth Analytics", icon: TrendingUp },
  { id: "topper-studio", label: "Topper & Achievement Studio", icon: Award },
  { id: "platform-growth", label: "Platform Growth Analytics", icon: BarChart3 },
  { id: "learning-activity", label: "Learning Activity Reports", icon: Activity },
  { id: "product-showcase", label: "Product & Feature Showcase", icon: Rocket },
  { id: "ai-showcase", label: "AI & Technology Showcase", icon: Cpu },
  { id: "graphic-designer", label: "Social Media Graphic Designer", icon: Palette },
  { id: "caption-generator", label: "Content & Caption Generator", icon: MessageSquareText },
  { id: "export-history", label: "Export History", icon: History },
  { id: "templates", label: "Report Templates", icon: LayoutTemplate },
  { id: "settings", label: "Social Media Settings", icon: Settings },
];

export function SocialMediaStudioShell({
  permissions,
}: {
  permissions: {
    roleName: string;
    canDesign: boolean;
    canApprove: boolean;
    canManageSettings: boolean;
  };
}) {
  const [activeSection, setActiveSection] = useState<StudioSectionId>("overview");
  const [draftPayload, setDraftPayload] = useState<DesignerDraftPayload | null>(null);

  const handleSendToDesigner = (payload: DesignerDraftPayload) => {
    setDraftPayload(payload);
    setActiveSection("graphic-designer");
  };

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
      {/* Load Noto Sans Devanagari for crisp Hindi + English graphic exports */}
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;600;700;800&family=Noto+Sans:wght@400;600;700;800;900&display=swap"
      />

      {/* Top Studio Header */}
      <div className="mb-6 rounded-2xl bg-[#0F172A] text-white px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-[#0B5ED7] text-[10px] font-extrabold uppercase tracking-wider">
              Atomic OPS
            </span>
            <span className="text-xs text-slate-400">Role: {permissions.roleName}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight mt-1">
            Atomic Pathshala — Social Media Studio & Analytics Center
          </h1>
          <p className="text-xs text-slate-300 mt-0.5">
            Real-time EdTech analytics, test diagnostics, and automated LinkedIn / Instagram / PDF content creation
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSection("graphic-designer")}
            className="rounded-lg bg-[#0B5ED7] hover:bg-[#094DB3] px-3.5 py-2 text-xs font-bold text-white transition-colors"
          >
            Open Graphic Designer
          </button>
          <button
            type="button"
            onClick={() => setActiveSection("caption-generator")}
            className="rounded-lg bg-slate-800 hover:bg-slate-700 px-3.5 py-2 text-xs font-bold text-white transition-colors"
          >
            Caption Studio
          </button>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-6">
        {/* Studio Sub-navigation */}
        <aside className="lg:w-64 shrink-0">
          <nav className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold whitespace-nowrap text-left transition-colors ${
                    isActive
                      ? "bg-[#0B5ED7] text-white shadow-sm"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Active Subsection Workspace */}
        <main className="flex-1 min-w-0">
          {activeSection === "overview" && (
            <OverviewSection onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "test-insights" && (
            <TestInsightsSection onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "subject-chapter" && (
            <SubjectChapterSection onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "student-growth" && (
            <StudentGrowthSection onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "topper-studio" && (
            <TopperStudioSection onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "platform-growth" && (
            <PlatformGrowthSection onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "learning-activity" && (
            <LearningActivitySection onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "product-showcase" && (
            <ShowcaseSection mode="product" onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "ai-showcase" && (
            <ShowcaseSection mode="ai" onSendToDesigner={handleSendToDesigner} />
          )}
          {activeSection === "graphic-designer" && (
            <GraphicDesignerSection
              initialPayload={draftPayload}
              canDesign={permissions.canDesign}
            />
          )}
          {activeSection === "caption-generator" && (
            <CaptionGeneratorSection draftPayload={draftPayload} />
          )}
          {activeSection === "export-history" && (
            <ExportHistorySection canApprove={permissions.canApprove} />
          )}
          {activeSection === "templates" && (
            <TemplatesSection
              canDesign={permissions.canDesign}
              onUseTemplate={handleSendToDesigner}
            />
          )}
          {activeSection === "settings" && (
            <SettingsSection canManage={permissions.canManageSettings} />
          )}
        </main>
      </div>
    </div>
  );
}
