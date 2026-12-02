const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

export type DateRangePreset =
  | "today"
  | "yesterday"
  | "7d"
  | "last_7_days"
  | "30d"
  | "last_30_days"
  | "this_month"
  | "prev_month"
  | "all_time"
  | "custom";

export function getISTDateKey(ref: Date = new Date()): string {
  return getISTDayBounds(ref).dayKey;
}

/**
 * Returns the UTC start and end timestamps corresponding to the Asia/Kolkata
 * calendar day for `ref` (defaults to now).
 */
export function getISTDayBounds(ref: Date = new Date()): { start: Date; end: Date; dayKey: string } {
  const ist = new Date(ref.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const d = ist.getUTCDate();
  const startUtcMs = Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS;
  const endUtcMs = startUtcMs + DAY_MS - 1;
  const dayKey = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return {
    start: new Date(startUtcMs),
    end: new Date(endUtcMs),
    dayKey,
  };
}

export function getISTDayBoundsFromKey(dayKey: string): { start: Date; end: Date; dayKey: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey.trim());
  if (!match) return getISTDayBounds(new Date());
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const startUtcMs = Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS;
  return {
    start: new Date(startUtcMs),
    end: new Date(startUtcMs + DAY_MS - 1),
    dayKey,
  };
}

export function getDateRangeBounds(
  preset: DateRangePreset | string = "30d",
  customFrom?: string | null,
  customTo?: string | null
): { start: Date; end: Date; from: Date; to: Date; label: string } {
  const now = new Date();
  const today = getISTDayBounds(now);

  switch (preset) {
    case "today":
      return { start: today.start, end: today.end, from: today.start, to: today.end, label: "Today" };
    case "yesterday": {
      const y = new Date(today.start.getTime() - DAY_MS);
      const yb = getISTDayBounds(new Date(y.getTime() + IST_OFFSET_MS));
      return { start: yb.start, end: yb.end, from: yb.start, to: yb.end, label: "Yesterday" };
    }
    case "7d":
    case "last_7_days": {
      const s = new Date(today.start.getTime() - 6 * DAY_MS);
      return { start: s, end: today.end, from: s, to: today.end, label: "Last 7 Days" };
    }
    case "this_month": {
      const ist = new Date(now.getTime() + IST_OFFSET_MS);
      const startMs = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1, 0, 0, 0, 0) - IST_OFFSET_MS;
      const s = new Date(startMs);
      return { start: s, end: today.end, from: s, to: today.end, label: "This Month" };
    }
    case "prev_month": {
      const ist = new Date(now.getTime() + IST_OFFSET_MS);
      const startMs = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS;
      const endMs = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1, 0, 0, 0, 0) - IST_OFFSET_MS - 1;
      const s = new Date(startMs);
      const e = new Date(endMs);
      return { start: s, end: e, from: s, to: e, label: "Previous Month" };
    }
    case "all_time": {
      const s = new Date(Date.UTC(2024, 0, 1));
      return { start: s, end: today.end, from: s, to: today.end, label: "All Time" };
    }
    case "custom": {
      if (customFrom) {
        const fromB = getISTDayBoundsFromKey(customFrom);
        const toB = customTo ? getISTDayBoundsFromKey(customTo) : today;
        return { start: fromB.start, end: toB.end, from: fromB.start, to: toB.end, label: `${fromB.dayKey} – ${toB.dayKey}` };
      }
      const s = new Date(today.start.getTime() - 29 * DAY_MS);
      return { start: s, end: today.end, from: s, to: today.end, label: "Last 30 Days" };
    }
    case "30d":
    case "last_30_days":
    default: {
      const s = new Date(today.start.getTime() - 29 * DAY_MS);
      return { start: s, end: today.end, from: s, to: today.end, label: "Last 30 Days" };
    }
  }
}

export function formatDurationSeconds(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${sec}s`;
}
