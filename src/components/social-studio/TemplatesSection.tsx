"use client";

import React, { useCallback, useEffect, useState } from "react";
import { EmptyDataState, SectionHeader, SendToDesignerButton } from "./StudioCharts";
import { Copy, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";

interface TemplateRow {
  id: string;
  name: string;
  category: string;
  description: string | null;
  supportedFormats: string[];
  defaultFormat: string;
  isDefault: boolean;
  isActive: boolean;
}

export function TemplatesSection({
  canDesign,
  onUseTemplate,
}: {
  canDesign: boolean;
  onUseTemplate: (payload: {
    title: string;
    category: string;
    subtitle?: string;
    metrics: Array<{ label: string; value: string }>;
  }) => void;
}) {
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [loading, setLoading] = useState(true);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const p = categoryFilter ? `?category=${encodeURIComponent(categoryFilter)}` : "";
      const res = await fetch(`/api/team/social-studio/templates${p}`);
      const json = await res.json();
      if (res.ok && json.ok) {
        setTemplates(json.data.templates ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [categoryFilter]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const handleToggleActive = async (t: TemplateRow) => {
    const res = await fetch("/api/team/social-studio/templates", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: t.id, isActive: !t.isActive }),
    });
    if (res.ok) {
      toast.success("Template status updated");
      loadTemplates();
    }
  };

  const handleSetDefault = async (t: TemplateRow) => {
    const res = await fetch("/api/team/social-studio/templates", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: t.id, isDefault: true }),
    });
    if (res.ok) {
      toast.success(`${t.name} set as default`);
      loadTemplates();
    }
  };

  const handleDuplicate = async (t: TemplateRow) => {
    const res = await fetch("/api/team/social-studio/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `${t.name} (Copy)`,
        category: t.category,
        description: t.description ?? undefined,
        supportedFormats: t.supportedFormats,
        defaultFormat: t.defaultFormat,
        colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: "#FFFFFF", text: "#0F172A" },
        elements: [],
      }),
    });
    if (res.ok) {
      toast.success("Template duplicated");
      loadTemplates();
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/team/social-studio/templates?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      toast.success("Template deleted");
      loadTemplates();
    }
  };

  const categories = Array.from(new Set(templates.map((t) => t.category)));

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Report & Social Media Template Library"
        subtitle="16 standardized Atomic Pathshala template categories for LinkedIn, Instagram, Carousels, and PDFs"
        action={
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c.replace(/_/g, " ")}</option>
            ))}
          </select>
        }
      />

      {loading ? (
        <div className="h-48 rounded-xl bg-slate-100 animate-pulse" />
      ) : templates.length === 0 ? (
        <EmptyDataState message="No templates found." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {templates.map((t) => (
            <div
              key={t.id}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-50 text-[#0B5ED7]">
                    {t.category.replace(/_/g, " ")}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {t.isDefault && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">
                        Default
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        t.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {t.isActive ? "Active" : "Inactive"}
                    </span>
                  </div>
                </div>
                <h4 className="text-sm font-bold text-slate-900">{t.name}</h4>
                <p className="text-xs text-slate-500">{t.description || "Standard Atomic Pathshala layout"}</p>
                <div className="flex flex-wrap gap-1 pt-1">
                  {t.supportedFormats.map((f) => (
                    <span key={f} className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                      {f}
                    </span>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {canDesign && (
                    <>
                      <button type="button" onClick={() => handleSetDefault(t)} className="p-1.5 rounded hover:bg-slate-100 text-slate-600" title="Set Default">
                        <Star className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => handleDuplicate(t)} className="p-1.5 rounded hover:bg-slate-100 text-slate-600" title="Duplicate">
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => handleToggleActive(t)} className="px-2 py-1 rounded text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200">
                        {t.isActive ? "Disable" : "Enable"}
                      </button>
                      <button type="button" onClick={() => handleDelete(t.id)} className="p-1.5 rounded hover:bg-red-50 text-red-600" title="Delete">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
                <SendToDesignerButton
                  label="Use"
                  onClick={() =>
                    onUseTemplate({
                      title: t.name,
                      category: t.category,
                      subtitle: t.description ?? undefined,
                      metrics: [
                        { label: "Template", value: t.name },
                        { label: "Format", value: t.defaultFormat },
                      ],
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
