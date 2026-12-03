"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  GRAPHIC_FORMATS,
  type CanvasElement,
  type GraphicFormatId,
  type StudioSlideData,
} from "@/lib/social-studio/types";
import {
  exportSlideAsImage,
  exportSlidesAsPdf,
  exportSlidesAsZip,
} from "@/lib/social-studio/export-engine";
import { SectionHeader } from "./StudioCharts";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Copy,
  Download,
  FileText,
  FolderArchive,
  Plus,
  Redo2,
  Save,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

export interface DesignerDraftPayload {
  title: string;
  category: string;
  subtitle?: string;
  screenshotUrl?: string;
  metrics: Array<{ label: string; value: string }>;
}

function buildSlidesFromPayload(payload: DesignerDraftPayload): StudioSlideData[] {
  const elements: CanvasElement[] = [
    {
      id: "badge-1",
      type: "badge",
      x: 72,
      y: 72,
      width: 340,
      height: 48,
      text: payload.category.replace(/_/g, " "),
      backgroundColor: "#EFF6FF",
      color: "#0B5ED7",
      fontSize: 18,
      fontWeight: "800",
      borderRadius: 999,
    },
    {
      id: "title-1",
      type: "text",
      x: 72,
      y: 145,
      width: 936,
      height: 130,
      text: payload.title,
      color: "#0F172A",
      fontSize: 44,
      fontWeight: "900",
      textAlign: "left",
    },
  ];

  if (payload.subtitle) {
    elements.push({
      id: "sub-1",
      type: "text",
      x: 72,
      y: 280,
      width: 936,
      height: 80,
      text: payload.subtitle,
      color: "#475569",
      fontSize: 24,
      fontWeight: "500",
      textAlign: "left",
    });
  }

  payload.metrics.slice(0, 4).forEach((m, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    elements.push({
      id: `metric-${idx + 1}`,
      type: "metric_card",
      x: 72 + col * 486,
      y: 390 + row * 215,
      width: 450,
      height: 190,
      label: m.label,
      value: m.value,
      backgroundColor: idx === 0 ? "#0F172A" : idx === 1 ? "#0B5ED7" : "#F8FAFC",
      color: idx < 2 ? "#FFFFFF" : "#0F172A",
      borderColor: "#E2E8F0",
      borderRadius: 24,
    });
  });

  if (payload.screenshotUrl) {
    elements.push({
      id: "img-1",
      type: "image",
      x: 72,
      y: 840,
      width: 936,
      height: 340,
      imageUrl: payload.screenshotUrl,
      borderRadius: 20,
    });
  }

  elements.push({
    id: "footer-1",
    type: "footer",
    x: 72,
    y: 1230,
    width: 936,
    height: 64,
    text: "Atomic Pathshala • atomicpathshala.com",
    color: "#475569",
    fontSize: 20,
    fontWeight: "700",
  });

  return [
    {
      id: `slide-${Date.now()}`,
      order: 0,
      title: "Slide 1",
      background: { type: "solid", value: "#FFFFFF" },
      elements,
    },
  ];
}

function SlideCanvasRenderer({
  slide,
  width,
  height,
  selectedId,
  onSelect,
  onDragStart,
  interactive,
  slideNumber,
  totalSlides,
}: {
  slide: StudioSlideData;
  width: number;
  height: number;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onDragStart?: (e: React.MouseEvent, el: CanvasElement) => void;
  interactive?: boolean;
  slideNumber: number;
  totalSlides: number;
}) {
  return (
    <div
      style={{
        width: `${width}px`,
        height: `${height}px`,
        background: slide.background.value || "#FFFFFF",
        position: "relative",
        overflow: "hidden",
        fontFamily: "'Noto Sans', 'Noto Sans Devanagari', Inter, system-ui, sans-serif",
      }}
      onClick={() => interactive && onSelect?.("")}
    >
      {/* Subtle brand top accent bar */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: "10px",
          backgroundColor: "#0B5ED7",
        }}
      />

      {totalSlides > 1 && (
        <div
          style={{
            position: "absolute",
            top: 40,
            right: 56,
            padding: "6px 16px",
            borderRadius: "999px",
            backgroundColor: "rgba(15, 23, 42, 0.08)",
            color: "#334155",
            fontSize: "18px",
            fontWeight: 700,
          }}
        >
          {slideNumber} / {totalSlides}
        </div>
      )}

      {slide.elements.map((el) => {
        const isSelected = interactive && selectedId === el.id;
        const baseStyle: React.CSSProperties = {
          position: "absolute",
          left: `${el.x}px`,
          top: `${el.y}px`,
          width: `${el.width}px`,
          height: `${el.height}px`,
          cursor: interactive ? "move" : "default",
          outline: isSelected ? "3px solid #0B5ED7" : "none",
          outlineOffset: "4px",
          userSelect: "none",
        };

        if (el.type === "badge") {
          return (
            <div
              key={el.id}
              onMouseDown={(e) => interactive && onDragStart?.(e, el)}
              onClick={(e) => {
                e.stopPropagation();
                interactive && onSelect?.(el.id);
              }}
              style={{
                ...baseStyle,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: el.backgroundColor || "#EFF6FF",
                color: el.color || "#0B5ED7",
                fontSize: `${el.fontSize ?? 18}px`,
                fontWeight: el.fontWeight ?? "800",
                borderRadius: `${el.borderRadius ?? 999}px`,
                padding: "0 20px",
              }}
            >
              {el.text}
            </div>
          );
        }

        if (el.type === "metric_card") {
          return (
            <div
              key={el.id}
              onMouseDown={(e) => interactive && onDragStart?.(e, el)}
              onClick={(e) => {
                e.stopPropagation();
                interactive && onSelect?.(el.id);
              }}
              style={{
                ...baseStyle,
                backgroundColor: el.backgroundColor || "#0F172A",
                color: el.color || "#FFFFFF",
                border: el.borderColor ? `2px solid ${el.borderColor}` : "none",
                borderRadius: `${el.borderRadius ?? 24}px`,
                padding: "28px 32px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
              }}
            >
              <div style={{ fontSize: "18px", fontWeight: 700, opacity: 0.78, textTransform: "uppercase" }}>
                {el.label}
              </div>
              <div style={{ fontSize: "48px", fontWeight: 900, marginTop: "8px", lineHeight: 1.1 }}>
                {el.value}
              </div>
              {el.subValue && (
                <div style={{ fontSize: "18px", marginTop: "8px", opacity: 0.75 }}>
                  {el.subValue}
                </div>
              )}
            </div>
          );
        }

        if (el.type === "chart_bar" || el.type === "list") {
          const items = el.items ?? [];
          const maxV = Math.max(1, ...items.map((i) => Number(i.value) || 0));
          return (
            <div
              key={el.id}
              onMouseDown={(e) => interactive && onDragStart?.(e, el)}
              onClick={(e) => {
                e.stopPropagation();
                interactive && onSelect?.(el.id);
              }}
              style={{
                ...baseStyle,
                backgroundColor: el.backgroundColor || "#F8FAFC",
                border: `2px solid ${el.borderColor || "#E2E8F0"}`,
                borderRadius: `${el.borderRadius ?? 24}px`,
                padding: "28px 32px",
                display: "flex",
                flexDirection: "column",
                gap: "16px",
              }}
            >
              {el.label && (
                <div style={{ fontSize: "22px", fontWeight: 800, color: "#0F172A" }}>
                  {el.label}
                </div>
              )}
              {items.map((item, i) => {
                const num = Number(item.value);
                const pct = Number.isFinite(num) ? Math.min(100, Math.round((num / maxV) * 100)) : 100;
                return (
                  <div key={i} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: "20px", fontWeight: 700, color: "#1E293B" }}>
                      <span>{item.label}</span>
                      <span>{item.value}{el.type === "chart_bar" && !String(item.value).includes("%") ? "%" : ""}</span>
                    </div>
                    {el.type === "chart_bar" && (
                      <div style={{ width: "100%", height: "16px", borderRadius: "999px", backgroundColor: "#E2E8F0", overflow: "hidden" }}>
                        <div style={{ width: `${pct}%`, height: "100%", borderRadius: "999px", backgroundColor: item.color || "#0B5ED7" }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        }

        if (el.type === "image" && el.imageUrl) {
          return (
            <img
              key={el.id}
              src={el.imageUrl}
              alt="Graphic Asset"
              onMouseDown={(e) => interactive && onDragStart?.(e, el)}
              onClick={(e) => {
                e.stopPropagation();
                interactive && onSelect?.(el.id);
              }}
              style={{
                ...baseStyle,
                objectFit: "cover",
                borderRadius: `${el.borderRadius ?? 16}px`,
                border: "2px solid #E2E8F0",
              }}
            />
          );
        }

        if (el.type === "footer") {
          return (
            <div
              key={el.id}
              onMouseDown={(e) => interactive && onDragStart?.(e, el)}
              onClick={(e) => {
                e.stopPropagation();
                interactive && onSelect?.(el.id);
              }}
              style={{
                ...baseStyle,
                borderTop: "2px solid #E2E8F0",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                color: el.color || "#475569",
                fontSize: `${el.fontSize ?? 20}px`,
                fontWeight: el.fontWeight ?? "700",
              }}
            >
              <span>{el.text}</span>
              <span style={{ color: "#0B5ED7", fontWeight: 800 }}>ATOMIC PATHSHALA</span>
            </div>
          );
        }

        return (
          <div
            key={el.id}
            onMouseDown={(e) => interactive && onDragStart?.(e, el)}
            onClick={(e) => {
              e.stopPropagation();
              interactive && onSelect?.(el.id);
            }}
            style={{
              ...baseStyle,
              color: el.color || "#0F172A",
              fontSize: `${el.fontSize ?? 32}px`,
              fontWeight: el.fontWeight ?? "700",
              textAlign: el.textAlign ?? "left",
              lineHeight: 1.2,
              whiteSpace: "pre-wrap",
            }}
          >
            {el.text}
          </div>
        );
      })}
    </div>
  );
}

export function GraphicDesignerSection({
  initialPayload,
  canDesign,
}: {
  initialPayload: DesignerDraftPayload | null;
  canDesign: boolean;
}) {
  const [title, setTitle] = useState("Atomic Pathshala — Performance Highlight");
  const [category, setCategory] = useState("TEST_PERFORMANCE");
  const [format, setFormat] = useState<GraphicFormatId>("LINKEDIN_PORTRAIT");
  const [slides, setSlides] = useState<StudioSlideData[]>(() =>
    buildSlidesFromPayload({
      title: "Atomic Pathshala — Real-Time EdTech Analytics",
      category: "MONTHLY_GROWTH",
      subtitle: "Verified data from Atomic OPS",
      metrics: [
        { label: "Platform", value: "Live" },
        { label: "Medium", value: "EN + HI" },
      ],
    })
  );
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [selectedElId, setSelectedElId] = useState<string | null>(null);
  const [history, setHistory] = useState<StudioSlideData[][]>([]);
  const [future, setFuture] = useState<StudioSlideData[][]>([]);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [savedGraphicId, setSavedGraphicId] = useState<string | null>(null);

  const exportRefs = useRef<Array<HTMLDivElement | null>>([]);
  const dragRef = useRef<{
    elId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    if (initialPayload) {
      setTitle(initialPayload.title);
      setCategory(initialPayload.category);
      setSlides(buildSlidesFromPayload(initialPayload));
      setActiveSlideIdx(0);
      setSelectedElId(null);
      setSavedGraphicId(null);
    }
  }, [initialPayload]);

  const spec = GRAPHIC_FORMATS[format];
  const previewScale = Math.min(0.46, 520 / spec.width);
  const activeSlide = slides[activeSlideIdx] ?? slides[0]!;
  const selectedEl = activeSlide.elements.find((e) => e.id === selectedElId) ?? null;

  const commitSlides = (next: StudioSlideData[]) => {
    setHistory((h) => [...h.slice(-20), slides]);
    setFuture([]);
    setSlides(next);
  };

  const handleUndo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setFuture((f) => [slides, ...f]);
    setHistory((h) => h.slice(0, -1));
    setSlides(prev);
  };

  const handleRedo = () => {
    const next = future[0];
    if (!next) return;
    setHistory((h) => [...h, slides]);
    setFuture((f) => f.slice(1));
    setSlides(next);
  };

  const updateSelectedElement = (patch: Partial<CanvasElement>) => {
    if (!selectedElId) return;
    const next = slides.map((s, idx) =>
      idx === activeSlideIdx
        ? {
            ...s,
            elements: s.elements.map((e) => (e.id === selectedElId ? { ...e, ...patch } : e)),
          }
        : s
    );
    commitSlides(next);
  };

  const handleDragStart = (e: React.MouseEvent, el: CanvasElement) => {
    e.stopPropagation();
    setSelectedElId(el.id);
    dragRef.current = {
      elId: el.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: el.x,
      origY: el.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragRef.current) return;
    const dx = (e.clientX - dragRef.current.startX) / previewScale;
    const dy = (e.clientY - dragRef.current.startY) / previewScale;
    const targetId = dragRef.current.elId;
    const nx = Math.round(dragRef.current.origX + dx);
    const ny = Math.round(dragRef.current.origY + dy);
    setSlides((curr) =>
      curr.map((s, idx) =>
        idx === activeSlideIdx
          ? {
              ...s,
              elements: s.elements.map((el) =>
                el.id === targetId ? { ...el, x: nx, y: ny } : el
              ),
            }
          : s
      )
    );
  };

  const handleMouseUp = () => {
    dragRef.current = null;
  };

  const handleUploadImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const newEl: CanvasElement = {
        id: `img-${Date.now()}`,
        type: "image",
        x: 120,
        y: 380,
        width: 540,
        height: 360,
        imageUrl: dataUrl,
        borderRadius: 16,
      };
      const next = slides.map((s, idx) =>
        idx === activeSlideIdx ? { ...s, elements: [...s.elements, newEl] } : s
      );
      commitSlides(next);
      setSelectedElId(newEl.id);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveDraft = async () => {
    if (!canDesign) {
      toast.error("You do not have permission to save graphics.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/team/social-studio/graphics", {
        method: savedGraphicId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(savedGraphicId ? { id: savedGraphicId } : {}),
          title,
          category,
          format,
          width: spec.width,
          height: spec.height,
          elements: activeSlide.elements,
          background: activeSlide.background,
          slides: slides.map((s, i) => ({
            order: i,
            title: s.title,
            background: s.background,
            elements: s.elements,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to save draft");
      setSavedGraphicId(json.data.graphic.id);
      toast.success("Graphic draft saved to Content Library!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsTemplate = async () => {
    if (!canDesign) return;
    const res = await fetch("/api/team/social-studio/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `${title} (Template)`,
        category,
        defaultFormat: format,
        supportedFormats: [format],
        colorTheme: { primary: "#0B5ED7", secondary: "#0F172A", accent: "#38BDF8", background: activeSlide.background.value, text: "#0F172A" },
        elements: activeSlide.elements,
      }),
    });
    if (res.ok) toast.success("Saved as reusable template!");
    else toast.error("Could not save template.");
  };

  const logExport = async (fmt: "PNG" | "JPG" | "PDF" | "ZIP", fileName: string) => {
    await fetch("/api/team/social-studio/exports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        graphicId: savedGraphicId,
        title,
        format: fmt,
        platformFormat: format,
        fileName,
        reportSource: category,
      }),
    });
  };

  const handleExport = async (fmt: "PNG" | "JPG" | "PDF" | "ZIP") => {
    setExporting(true);
    try {
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "atomic-graphic";
      const nodes = exportRefs.current.filter((n): n is HTMLDivElement => n !== null);
      const activeNode = nodes[activeSlideIdx] ?? nodes[0];
      if (!activeNode) throw new Error("Render surface not ready");

      if (fmt === "PNG" || fmt === "JPG") {
        const fileName = `${slug}.${fmt.toLowerCase()}`;
        await exportSlideAsImage(activeNode, spec.width, spec.height, fmt, fileName);
        await logExport(fmt, fileName);
      } else if (fmt === "PDF") {
        const fileName = `${slug}.pdf`;
        await exportSlidesAsPdf(nodes, spec.width, spec.height, fileName);
        await logExport("PDF", fileName);
      } else if (fmt === "ZIP") {
        const fileName = `${slug}-slides.zip`;
        await exportSlidesAsZip(nodes, spec.width, spec.height, fileName);
        await logExport("ZIP", fileName);
      }
      toast.success(`Exported ${fmt} successfully!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5" onMouseMove={handleMouseMove} onMouseUp={handleMouseUp}>
      <SectionHeader
        title="Social Media Graphic Designer"
        subtitle="High-resolution vector/DOM studio with drag & drop, multi-slide carousels, Hindi & English typography, and PNG/JPG/PDF/ZIP export"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleUndo} disabled={history.length === 0} className="p-2 rounded-lg border border-slate-200 bg-white text-slate-700 disabled:opacity-40" title="Undo">
              <Undo2 className="w-4 h-4" />
            </button>
            <button type="button" onClick={handleRedo} disabled={future.length === 0} className="p-2 rounded-lg border border-slate-200 bg-white text-slate-700 disabled:opacity-40" title="Redo">
              <Redo2 className="w-4 h-4" />
            </button>
            <button type="button" onClick={handleSaveDraft} disabled={saving || !canDesign} className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] text-white px-3 py-2 text-xs font-semibold">
              <Save className="w-3.5 h-3.5" />
              {saving ? "Saving..." : "Save Draft"}
            </button>
            <button type="button" onClick={handleSaveAsTemplate} disabled={!canDesign} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700">
              Save Template
            </button>
          </div>
        }
      />

      {/* Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold w-64"
            placeholder="Graphic title..."
          />
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as GraphicFormatId)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold"
          >
            {Object.values(GRAPHIC_FORMATS).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label} ({f.aspectLabel})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={exporting} onClick={() => handleExport("PNG")} className="inline-flex items-center gap-1 rounded-lg bg-[#0B5ED7] text-white px-3 py-1.5 text-xs font-semibold">
            <Download className="w-3.5 h-3.5" /> PNG
          </button>
          <button type="button" disabled={exporting} onClick={() => handleExport("JPG")} className="inline-flex items-center gap-1 rounded-lg bg-slate-800 text-white px-3 py-1.5 text-xs font-semibold">
            <Download className="w-3.5 h-3.5" /> JPG
          </button>
          <button type="button" disabled={exporting} onClick={() => handleExport("PDF")} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-1.5 text-xs font-semibold">
            <FileText className="w-3.5 h-3.5" /> PDF
          </button>
          {slides.length > 1 && (
            <button type="button" disabled={exporting} onClick={() => handleExport("ZIP")} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white text-slate-800 px-3 py-1.5 text-xs font-semibold">
              <FolderArchive className="w-3.5 h-3.5" /> ZIP All Slides
            </button>
          )}
        </div>
      </div>

      {/* Main Studio Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left Controls */}
        <div className="xl:col-span-4 space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Slides ({slides.length})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const newSlide: StudioSlideData = {
                    ...activeSlide,
                    id: `slide-${Date.now()}`,
                    order: slides.length,
                    title: `Slide ${slides.length + 1}`,
                  };
                  commitSlides([...slides, newSlide]);
                  setActiveSlideIdx(slides.length);
                }}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                title="Duplicate Slide"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const blank: StudioSlideData = {
                    id: `slide-${Date.now()}`,
                    order: slides.length,
                    title: `Slide ${slides.length + 1}`,
                    background: { type: "solid", value: "#FFFFFF" },
                    elements: [
                      { id: `t-${Date.now()}`, type: "text", x: 72, y: 120, width: 936, height: 100, text: "New Slide Headline", color: "#0F172A", fontSize: 44, fontWeight: "800" },
                      { id: `f-${Date.now()}`, type: "footer", x: 72, y: 1230, width: 936, height: 64, text: "Atomic Pathshala • atomicpathshala.com", color: "#475569", fontSize: 20, fontWeight: "700" },
                    ],
                  };
                  commitSlides([...slides, blank]);
                  setActiveSlideIdx(slides.length);
                }}
                className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0B5ED7]"
                title="Add Slide"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              {slides.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const next = slides.filter((_, i) => i !== activeSlideIdx);
                    commitSlides(next);
                    setActiveSlideIdx(Math.max(0, activeSlideIdx - 1));
                  }}
                  className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                  title="Delete Slide"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveSlideIdx(idx)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                  idx === activeSlideIdx
                    ? "bg-[#0B5ED7] text-white"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                Slide {idx + 1}
              </button>
            ))}
          </div>

          {/* Add Elements & Background */}
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="text-xs font-bold text-slate-700">Add Element / Background</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const el: CanvasElement = {
                    id: `txt-${Date.now()}`,
                    type: "text",
                    x: 72,
                    y: 360,
                    width: 800,
                    height: 90,
                    text: "Editable Text (EN / हिंदी)",
                    color: "#0F172A",
                    fontSize: 32,
                    fontWeight: "700",
                  };
                  commitSlides(
                    slides.map((s, i) =>
                      i === activeSlideIdx ? { ...s, elements: [...s.elements, el] } : s
                    )
                  );
                  setSelectedElId(el.id);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold"
              >
                + Text
              </button>
              <button
                type="button"
                onClick={() => {
                  const el: CanvasElement = {
                    id: `mc-${Date.now()}`,
                    type: "metric_card",
                    x: 72,
                    y: 420,
                    width: 420,
                    height: 180,
                    label: "New Metric",
                    value: "95.2%",
                    backgroundColor: "#0B5ED7",
                    color: "#FFFFFF",
                    borderRadius: 24,
                  };
                  commitSlides(
                    slides.map((s, i) =>
                      i === activeSlideIdx ? { ...s, elements: [...s.elements, el] } : s
                    )
                  );
                  setSelectedElId(el.id);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold"
              >
                + Metric Card
              </button>
              <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold cursor-pointer">
                <Upload className="w-3 h-3" /> + Screenshot
                <input type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
              </label>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <span className="text-[11px] text-slate-500">Background:</span>
              {["#FFFFFF", "#F8FAFC", "#0F172A", "#EFF6FF"].map((bg) => (
                <button
                  key={bg}
                  type="button"
                  onClick={() =>
                    commitSlides(
                      slides.map((s, i) =>
                        i === activeSlideIdx
                          ? { ...s, background: { type: "solid", value: bg } }
                          : s
                      )
                    )
                  }
                  className="w-6 h-6 rounded-full border border-slate-300"
                  style={{ backgroundColor: bg }}
                  title={bg}
                />
              ))}
            </div>
          </div>

          {/* Selected Element Inspector */}
          {selectedEl && (
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#0B5ED7]">
                  Inspector ({selectedEl.type})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    commitSlides(
                      slides.map((s, i) =>
                        i === activeSlideIdx
                          ? { ...s, elements: s.elements.filter((e) => e.id !== selectedEl.id) }
                          : s
                      )
                    );
                    setSelectedElId(null);
                  }}
                  className="text-xs text-red-600 hover:underline"
                >
                  Remove
                </button>
              </div>

              {(selectedEl.type === "text" || selectedEl.type === "badge" || selectedEl.type === "footer") && (
                <textarea
                  rows={2}
                  value={selectedEl.text ?? ""}
                  onChange={(e) => updateSelectedElement({ text: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 p-2 text-xs"
                />
              )}

              {selectedEl.type === "metric_card" && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={selectedEl.label ?? ""}
                    onChange={(e) => updateSelectedElement({ label: e.target.value })}
                    placeholder="Label"
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={selectedEl.value ?? ""}
                    onChange={(e) => updateSelectedElement({ value: e.target.value })}
                    placeholder="Value"
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="flex items-center justify-between border border-slate-200 rounded-lg px-2 py-1">
                  <span>Text</span>
                  <input
                    type="color"
                    value={selectedEl.color || "#0F172A"}
                    onChange={(e) => updateSelectedElement({ color: e.target.value })}
                    className="w-6 h-5 border-0 bg-transparent"
                  />
                </label>
                <label className="flex items-center justify-between border border-slate-200 rounded-lg px-2 py-1">
                  <span>Fill</span>
                  <input
                    type="color"
                    value={selectedEl.backgroundColor || "#FFFFFF"}
                    onChange={(e) => updateSelectedElement({ backgroundColor: e.target.value })}
                    className="w-6 h-5 border-0 bg-transparent"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-500">Font Size</span>
                  <input
                    type="number"
                    value={selectedEl.fontSize ?? 28}
                    onChange={(e) => updateSelectedElement({ fontSize: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-500">Width</span>
                  <input
                    type="number"
                    value={selectedEl.width}
                    onChange={(e) => updateSelectedElement({ width: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-500">Height</span>
                  <input
                    type="number"
                    value={selectedEl.height}
                    onChange={(e) => updateSelectedElement({ height: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                  />
                </label>
              </div>

              <div className="flex items-center gap-1">
                {(["left", "center", "right"] as const).map((al) => (
                  <button
                    key={al}
                    type="button"
                    onClick={() => updateSelectedElement({ textAlign: al })}
                    className={`p-1.5 rounded border ${
                      selectedEl.textAlign === al
                        ? "border-[#0B5ED7] bg-blue-50 text-[#0B5ED7]"
                        : "border-slate-200 text-slate-600"
                    }`}
                  >
                    {al === "left" ? <AlignLeft className="w-3.5 h-3.5" /> : al === "center" ? <AlignCenter className="w-3.5 h-3.5" /> : <AlignRight className="w-3.5 h-3.5" />}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Center Live Scaled Canvas */}
        <div className="xl:col-span-8 rounded-xl border border-slate-200 bg-slate-100 p-6 flex items-center justify-center overflow-auto min-h-[640px]">
          <div
            style={{
              width: `${spec.width * previewScale}px`,
              height: `${spec.height * previewScale}px`,
              boxShadow: "0 20px 45px rgba(15, 23, 42, 0.14)",
              borderRadius: "8px",
              overflow: "hidden",
              position: "relative",
            }}
          >
            <div
              style={{
                transform: `scale(${previewScale})`,
                transformOrigin: "top left",
                width: `${spec.width}px`,
                height: `${spec.height}px`,
              }}
            >
              <SlideCanvasRenderer
                slide={activeSlide}
                width={spec.width}
                height={spec.height}
                selectedId={selectedElId}
                onSelect={(id) => setSelectedElId(id || null)}
                onDragStart={handleDragStart}
                interactive
                slideNumber={activeSlideIdx + 1}
                totalSlides={slides.length}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Offscreen 1:1 High-Resolution Export Surfaces */}
      <div
        aria-hidden="true"
        style={{
          position: "fixed",
          left: "-99999px",
          top: 0,
          pointerEvents: "none",
        }}
      >
        {slides.map((s, idx) => (
          <div
            key={s.id}
            ref={(el) => {
              exportRefs.current[idx] = el;
            }}
          >
            <SlideCanvasRenderer
              slide={s}
              width={spec.width}
              height={spec.height}
              slideNumber={idx + 1}
              totalSlides={slides.length}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
