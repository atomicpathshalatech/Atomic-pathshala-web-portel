import React from "react";
import { MathText } from "@/components/ai-chat/MathText";
import type { MatchColumns } from "@/lib/questions/match-columns";

/**
 * Finding F-03 / F-13 — the single Match-the-Following renderer.
 *
 * Renders the required FOUR visually separate columns (six for a 3-column
 * match): each column is split into a narrow LABEL cell and a CONTENT cell, so
 * "(A)" and "Benzene" are never merged into one cell. Used on screen and in PDF
 * (via `variant`) so teacher preview, student practice, tests, DPP, question
 * bank and PDF export all render identically.
 */
export function MatchColumnsTable({
  data,
  variant = "screen",
}: {
  data: MatchColumns;
  variant?: "screen" | "pdf";
}) {
  const isPdf = variant === "pdf";
  const rowCount = Math.max(data.colI.length, data.colII.length, data.colIII?.length ?? 0);
  const hasThird = Boolean(data.colIII && data.colIII.length);

  const Content = ({ cell }: { cell?: { text: string; textHi?: string } }) => {
    if (!cell) return null;
    return (
      <>
        <MathText text={cell.text} />
        {cell.textHi ? (
          <div
            style={isPdf ? { fontSize: "12.5px", color: "#334155", marginTop: "2px" } : undefined}
            className={isPdf ? undefined : "mt-0.5 text-[11px] text-slate-600 dark:text-slate-300"}
          >
            <MathText text={cell.textHi} />
          </div>
        ) : null}
      </>
    );
  };

  const tableStyle: React.CSSProperties | undefined = isPdf
    ? { width: "100%", borderCollapse: "collapse", marginBottom: "8px", border: "1px solid #334155", fontSize: "14px" }
    : undefined;
  const cellBorder = isPdf ? "1px solid #475569" : undefined;
  const labelCell: React.CSSProperties | undefined = isPdf
    ? { border: cellBorder, padding: "4px 6px", verticalAlign: "top", fontWeight: 700, whiteSpace: "nowrap", textAlign: "center" }
    : undefined;
  const contentCell: React.CSSProperties | undefined = isPdf
    ? { border: cellBorder, padding: "4px 8px", verticalAlign: "top" }
    : undefined;
  const headCell: React.CSSProperties | undefined = isPdf
    ? { border: cellBorder, padding: "4px 6px", fontWeight: 700, textAlign: "center", background: "#f1f5f9" }
    : undefined;

  return (
    <table
      style={tableStyle}
      className={isPdf ? undefined : "mb-3 mt-1 w-full border-collapse overflow-hidden rounded-md border border-slate-300 text-sm dark:border-slate-600"}
    >
      <thead>
        <tr>
          <th colSpan={2} style={headCell} className={isPdf ? undefined : "border border-slate-300 bg-slate-100 px-2 py-1 text-center text-xs font-semibold dark:border-slate-600 dark:bg-slate-800"}>
            {data.titleI || "Column-I"}
          </th>
          <th colSpan={2} style={headCell} className={isPdf ? undefined : "border border-slate-300 bg-slate-100 px-2 py-1 text-center text-xs font-semibold dark:border-slate-600 dark:bg-slate-800"}>
            {data.titleII || "Column-II"}
          </th>
          {hasThird && (
            <th colSpan={2} style={headCell} className={isPdf ? undefined : "border border-slate-300 bg-slate-100 px-2 py-1 text-center text-xs font-semibold dark:border-slate-600 dark:bg-slate-800"}>
              {data.titleIII || "Column-III"}
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: rowCount }).map((_, idx) => {
          const a = data.colI[idx];
          const b = data.colII[idx];
          const c = hasThird ? data.colIII![idx] : undefined;
          return (
            <tr key={idx}>
              <td style={labelCell} className={isPdf ? undefined : "border border-slate-200 px-2 py-1 text-center align-top font-semibold dark:border-slate-700"}>
                {a?.label ? `(${a.label})` : ""}
              </td>
              <td style={contentCell} className={isPdf ? undefined : "border border-slate-200 px-2 py-1 align-top dark:border-slate-700"}>
                <Content cell={a} />
              </td>
              <td style={labelCell} className={isPdf ? undefined : "border border-slate-200 px-2 py-1 text-center align-top font-semibold dark:border-slate-700"}>
                {b?.label ? `(${b.label})` : ""}
              </td>
              <td style={contentCell} className={isPdf ? undefined : "border border-slate-200 px-2 py-1 align-top dark:border-slate-700"}>
                <Content cell={b} />
              </td>
              {hasThird && (
                <>
                  <td style={labelCell} className={isPdf ? undefined : "border border-slate-200 px-2 py-1 text-center align-top font-semibold dark:border-slate-700"}>
                    {c?.label ? `(${c.label})` : ""}
                  </td>
                  <td style={contentCell} className={isPdf ? undefined : "border border-slate-200 px-2 py-1 align-top dark:border-slate-700"}>
                    <Content cell={c} />
                  </td>
                </>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
