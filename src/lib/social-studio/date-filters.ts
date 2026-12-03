import { getDateRangeBounds, getISTDayBounds, getISTDateKey } from "@/lib/analytics/ist-dates";
import type { StudioDatePreset } from "./types";

const DAY_MS = 86_400_000;

export function resolveStudioDateRange(
  preset: StudioDatePreset | string = "30d",
  customFrom?: string | null,
  customTo?: string | null
): { start: Date; end: Date; label: string; preset: StudioDatePreset } {
  if (preset === "90d") {
    const today = getISTDayBounds(new Date());
    const start = new Date(today.start.getTime() - 89 * DAY_MS);
    return { start, end: today.end, label: "Last 90 Days", preset: "90d" };
  }
  const normalized = (
    ["today", "yesterday", "7d", "30d", "this_month", "prev_month", "all_time", "custom"].includes(preset)
      ? preset
      : "30d"
  ) as StudioDatePreset;

  const bounds = getDateRangeBounds(normalized, customFrom, customTo);
  return {
    start: bounds.start,
    end: bounds.end,
    label: bounds.label,
    preset: normalized,
  };
}

export { getISTDateKey, getISTDayBounds };
