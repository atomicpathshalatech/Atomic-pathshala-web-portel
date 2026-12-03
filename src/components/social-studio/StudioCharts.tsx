"use client";

import React from "react";
import { Sparkles, AlertCircle } from "lucide-react";

export function formatMetric(
  value: number | string | null | undefined,
  suffix = ""
): string {
  if (value === null || value === undefined || value === "") {
    return "Data unavailable";
  }
  if (typeof value === "number") {
    return `${value.toLocaleString("en-IN")}${suffix}`;
  }
  return `${value}${suffix}`;
}

export function KpiCard({
  label,
  value,
  subValue,
  variant = "white",
  trend,
}: {
  label: string;
  value: string;
  subValue?: string;
  variant?: "white" | "navy" | "blue";
  trend?: "positive" | "warning" | "neutral";
}) {
  const isUnavailable = value === "Data unavailable";
  const containerClass =
    variant === "navy"
      ? "bg-[#0F172A] text-white border-[#1E293B]"
      : variant === "blue"
      ? "bg-[#0B5ED7] text-white border-[#0A53BE]"
      : "bg-white text-slate-900 border-slate-200";

  const labelClass =
    variant === "white" ? "text-slate-500" : "text-slate-300";

  const valueClass = isUnavailable
    ? "text-sm font-medium italic opacity-75"
    : trend === "positive"
    ? variant === "white"
      ? "text-emerald-600"
      : "text-emerald-300"
    : trend === "warning"
    ? variant === "white"
      ? "text-orange-600"
      : "text-orange-300"
    : "";

  return (
    <div className={`rounded-xl border p-4 shadow-sm ${containerClass}`}>
      <div className={`text-xs font-semibold uppercase tracking-wider ${labelClass}`}>
        {label}
      </div>
      <div className={`mt-1.5 text-2xl font-bold tracking-tight ${valueClass}`}>
        {value}
      </div>
      {subValue && (
        <div className={`mt-1 text-xs ${labelClass}`}>{subValue}</div>
      )}
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
      <div>
        <h2 className="text-xl font-bold text-slate-900">{title}</h2>
        {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
    </div>
  );
}

export function SendToDesignerButton({
  label = "Create Graphic",
  onClick,
}: {
  label?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B5ED7] hover:bg-[#094DB3] text-white px-3.5 py-2 text-xs font-semibold shadow-sm transition-colors"
    >
      <Sparkles className="w-3.5 h-3.5" />
      {label}
    </button>
  );
}

export function EmptyDataState({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
      <AlertCircle className="w-5 h-5 text-slate-400" />
      <span>{message}</span>
    </div>
  );
}

export function SvgBarChart({
  data,
  height = 220,
  barColor = "#0B5ED7",
  suffix = "",
}: {
  data: Array<{ label: string; value: number; color?: string }>;
  height?: number;
  barColor?: string;
  suffix?: string;
}) {
  if (data.length === 0) {
    return <EmptyDataState message="No chart data available for the selected filters." />;
  }

  const maxVal = Math.max(1, ...data.map((d) => d.value));

  return (
    <div className="space-y-2.5" style={{ minHeight: Math.min(height, 140) }}>
      {data.map((item, idx) => {
        const pct = Math.max(2, Math.round((item.value / maxVal) * 100));
        return (
          <div key={`${item.label}-${idx}`} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 truncate max-w-[70%]">
                {item.label}
              </span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {item.value.toLocaleString("en-IN")}
                {suffix}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${pct}%`,
                  backgroundColor: item.color || barColor,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function SvgLineChart({
  data,
  stroke = "#0B5ED7",
  height = 200,
}: {
  data: Array<{ label: string; value: number }>;
  stroke?: string;
  height?: number;
}) {
  if (data.length === 0) {
    return <EmptyDataState message="No time-series data recorded in this period." />;
  }

  const w = 600;
  const h = height;
  const padX = 28;
  const padY = 20;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;
  const maxVal = Math.max(1, ...data.map((d) => d.value));

  const points = data.map((d, i) => {
    const x =
      data.length === 1 ? padX + innerW / 2 : padX + (i / (data.length - 1)) * innerW;
    const y = padY + innerH - (d.value / maxVal) * innerH;
    return { x, y, ...d };
  });

  const polyline = points.map((p) => `${p.x},${p.y}`).join(" ");
  const area = `${padX},${padY + innerH} ${polyline} ${points[points.length - 1]!.x},${padY + innerH}`;

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto overflow-visible">
        <line
          x1={padX}
          y1={padY + innerH}
          x2={w - padX}
          y2={padY + innerH}
          stroke="#E2E8F0"
          strokeWidth={1}
        />
        <polygon points={area} fill={stroke} fillOpacity={0.1} />
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          points={polyline}
        />
        {points.map((p, idx) => (
          <g key={idx}>
            <circle cx={p.x} cy={p.y} r={4} fill="#FFFFFF" stroke={stroke} strokeWidth={2} />
            <title>{`${p.label}: ${p.value}`}</title>
          </g>
        ))}
      </svg>
      <div className="flex items-center justify-between text-[11px] text-slate-500 px-2 mt-1">
        <span>{data[0]?.label}</span>
        {data.length > 2 && <span>{data[Math.floor(data.length / 2)]?.label}</span>}
        <span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}

export function SvgDonutChart({
  data,
}: {
  data: Array<{ label: string; value: number; color: string }>;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) {
    return <EmptyDataState message="No distribution data available." />;
  }

  const size = 140;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke="#F1F5F9"
          strokeWidth={18}
        />
        {data.map((d, idx) => {
          const dash = (d.value / total) * circumference;
          const el = (
            <circle
              key={idx}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="transparent"
              stroke={d.color}
              strokeWidth={18}
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          );
          offset += dash;
          return el;
        })}
        <text
          x="50%"
          y="50%"
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-slate-900 font-bold text-base"
        >
          {total.toLocaleString("en-IN")}
        </text>
      </svg>
      <div className="flex-1 space-y-2 w-full">
        {data.map((d, idx) => (
          <div key={idx} className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: d.color }}
              />
              <span className="text-slate-700 truncate">{d.label}</span>
            </div>
            <span className="font-semibold text-slate-900 tabular-nums">
              {d.value.toLocaleString("en-IN")} ({Math.round((d.value / total) * 100)}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
