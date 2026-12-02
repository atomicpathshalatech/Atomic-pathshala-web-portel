"use client";

import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { WhiteboardPdfDownloadButton } from "@/components/whiteboard/WhiteboardPdfDownloadButton";
import { PrepareSlidesModal } from "@/components/live-class/PrepareSlidesModal";
import { UnifiedStartClassModal } from "@/components/team-portal/UnifiedStartClassModal";
import { CompletedClassModal } from "@/components/schedule/CompletedClassModal";
import { ClassNotesUploadButton } from "@/components/schedule/ClassNotesUploadButton";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  formatISTTime,
  formatISTDate,
  getISTDayKey,
} from "@/lib/date-utils";
import {
  canStudentJoin,
  canTeacherStart,
  getEffectiveScheduleStatus,
  JOIN_WINDOW_MS,
  type NormalizedScheduleStatus,
} from "@/lib/schedule/access-rules";

export interface ScheduleItem {
  id: string;
  title: string;
  subject?: string | null;
  type: string; // LIVE_CLASS | TEST | DPP | DOUBT_SESSION | OTHER
  status: string; // SCHEDULED | LIVE | COMPLETED | CANCELLED
  startsAt: string | Date;
  endsAt: string | Date;
  batchId: string;
  batch: {
    id: string;
    name: string;
    code?: string;
  };
  teacher?: {
    id: string;
    user: {
      name: string | null;
      email?: string | null;
      image?: string | null;
    };
  } | null;
  lectureId?: string | null;
  lectureVideoUrl?: string | null;
  /** RECORDED: a scheduled recorded lecture (plays by itself, live in its slot). */
  classMode?: string | null;
  isRecorded?: boolean;
  liveWhiteboardSession?: {
    id?: string;
    status?: string;
    livePhase?: string;
    recordingStatus?: string | null;
    recordingStorageKey?: string | null;
    pdfStatus?: string | null;
    pdfStorageKey?: string | null;
    presentationUrl?: string | null;
    videoTransport?: "LIVEKIT" | "YOUTUBE" | "BOTH" | string | null;
    youtubeArchiveVideoUrl?: string | null;
    youtubeVideoId?: string | null;
  } | null;
  bookingId?: string | null;
  studentName?: string | null;
  /** A test item: the test itself, so the student starts it right here. */
  testId?: string | null;
  /** The student has already submitted this test. */
  testSubmitted?: boolean;
}

export interface BatchOption {
  id: string;
  name: string;
  code?: string;
}

const TYPE_LABELS: Record<string, string> = {
  LIVE_CLASS: "Live Class",
  TEST: "Test",
  DPP: "DPP",
  DOUBT_SESSION: "Doubt Session",
  OTHER: "Special Class",
};

const DAY_NAMES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

function getMonday(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

const SUBJECT_COLORS: Record<string, { bg: string; text: string }> = {
  chemistry: { bg: "bg-orange-100 dark:bg-orange-950/60", text: "text-orange-700 dark:text-orange-300" },
  physics: { bg: "bg-blue-100 dark:bg-blue-950/60", text: "text-blue-700 dark:text-blue-300" },
  mathematics: { bg: "bg-emerald-100 dark:bg-emerald-950/60", text: "text-emerald-700 dark:text-emerald-300" },
  maths: { bg: "bg-emerald-100 dark:bg-emerald-950/60", text: "text-emerald-700 dark:text-emerald-300" },
  biology: { bg: "bg-rose-100 dark:bg-rose-950/60", text: "text-rose-700 dark:text-rose-300" },
  botany: { bg: "bg-lime-100 dark:bg-lime-950/60", text: "text-lime-700 dark:text-lime-300" },
  zoology: { bg: "bg-teal-100 dark:bg-teal-950/60", text: "text-teal-700 dark:text-teal-300" },
  doubt: { bg: "bg-purple-100 dark:bg-purple-950/60", text: "text-purple-700 dark:text-purple-300" },
  "1:1": { bg: "bg-indigo-100 dark:bg-indigo-950/60", text: "text-indigo-700 dark:text-indigo-300" },
};

function getSubjectBadgeColor(subject?: string | null) {
  if (!subject) return { bg: "bg-slate-100 dark:bg-slate-800", text: "text-slate-700 dark:text-slate-300" };
  const lower = subject.toLowerCase();
  for (const [key, val] of Object.entries(SUBJECT_COLORS)) {
    if (lower.includes(key)) return val;
  }
  return { bg: "bg-blue-100 dark:bg-blue-950/60", text: "text-blue-700 dark:text-blue-300" };
}

const DAY_MS = 86_400_000;
const STRIP_EXTEND = 42;
/** "2026-10-01" → noon IST on that day (its IST calendar day is the key). */
function dateFromDayKey(key: string): Date {
  return new Date(`${key}T12:00:00+05:30`);
}
function shiftDayKey(key: string, days: number): string {
  return getISTDayKey(new Date(dateFromDayKey(key).getTime() + days * DAY_MS));
}
function daysBetweenKeys(from: string, to: string): number {
  return Math.round((dateFromDayKey(to).getTime() - dateFromDayKey(from).getTime()) / DAY_MS);
}

export function HorizontalScheduleCalendar({
  schedules: initialSchedules,
  batches,
  role = "STUDENT",
  title = "My Schedule",
  subtitle = "live lectures and test",
  blockedReason,
  initialBatchId,
}: {
  schedules: ScheduleItem[];
  batches: BatchOption[];
  role?: "STUDENT" | "TEACHER";
  title?: string;
  subtitle?: string;
  // Set when the page was reached via a redirect from a blocked live-class
  // entry attempt (?blocked=1&reason=...) — without this, that reason was
  // silently dropped and the class the user just tried to join simply
  // appeared to vanish, with no indication of why (too early, not
  // enrolled, cancelled, etc).
  blockedReason?: string | null;
  /** Opens filtered to this batch (the batch page's "Batch Schedule" box). */
  initialBatchId?: string | null;
}) {
  const [selectedBatchId, setSelectedBatchId] = useState<string>(() =>
    initialBatchId && batches.some((b) => b.id === initialBatchId) ? initialBatchId : "ALL"
  );
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => getISTDayKey(new Date()));
  // Day strip: 7 days in view, today in the middle, scrolls without limit both
  // ways (more days are added as either end comes near). Offsets are counted
  // from today's IST date.
  const [todayKey] = useState<string>(() => getISTDayKey(new Date()));
  const [dayRange, setDayRange] = useState<{ start: number; end: number }>({ start: -STRIP_EXTEND, end: STRIP_EXTEND });
  // Scroll position just before days were added in front (restored after).
  const prependFromRef = useRef<{ left: number; width: number } | null>(null);
  const extendingRef = useRef(false);
  const firstCenterRef = useRef(true);
  const [clientTimeMs, setClientTimeMs] = useState<number>(Date.now());
  const [batchDropdownOpen, setBatchDropdownOpen] = useState(false);
  const [blockedBannerDismissed, setBlockedBannerDismissed] = useState(false);
  const scrollContainerRef = React.useRef<HTMLDivElement>(null);
  const router = useRouter();

  // Auto-navigate to watch page if directed with ?completedClass=<id>
  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const autoId = params.get("completedClass");
      if (autoId) {
        router.replace(role === "TEACHER" ? `/team/live-class/${autoId}/recording` : `/watch/${autoId}`);
      }
    }
  }, [role, router]);

  // Local ticker every second for authoritative boundary updates
  useEffect(() => {
    const timer = setInterval(() => setClientTimeMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // The selected day always exists in the strip (the arrows can jump past its ends).
  useEffect(() => {
    const offset = daysBetweenKeys(todayKey, selectedDateKey);
    if (offset < dayRange.start + 3) setDayRange((r) => ({ ...r, start: Math.min(r.start, offset - STRIP_EXTEND) }));
    if (offset > dayRange.end - 3) setDayRange((r) => ({ ...r, end: Math.max(r.end, offset + STRIP_EXTEND) }));
  }, [selectedDateKey, todayKey, dayRange.start, dayRange.end]);

  // Keep the selected day in the middle of the strip (instantly on first load).
  useEffect(() => {
    const el = scrollContainerRef.current?.querySelector(`[data-day-key="${selectedDateKey}"]`) as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ behavior: firstCenterRef.current ? "auto" : "smooth", inline: "center", block: "nearest" });
    firstCenterRef.current = false;
  }, [selectedDateKey]);

  // Days added in front would push the view sideways: put it back exactly
  // where it was (by the width that was added, whatever the browser did).
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    const from = prependFromRef.current;
    if (el && from) {
      el.scrollLeft = from.left + (el.scrollWidth - from.width);
      prependFromRef.current = null;
    }
    extendingRef.current = false;
  }, [dayRange.start, dayRange.end]);

  const handleStripScroll = () => {
    const el = scrollContainerRef.current;
    const first = el?.firstElementChild as HTMLElement | null;
    if (!el || !first || extendingRef.current) return;
    const pitch = first.getBoundingClientRect().width + (parseFloat(getComputedStyle(el).columnGap) || 0);
    if (el.scrollLeft < pitch * 7) {
      extendingRef.current = true;
      prependFromRef.current = { left: el.scrollLeft, width: el.scrollWidth };
      setDayRange((r) => ({ ...r, start: r.start - STRIP_EXTEND }));
    } else if (el.scrollLeft + el.clientWidth > el.scrollWidth - pitch * 7) {
      extendingRef.current = true;
      setDayRange((r) => ({ ...r, end: r.end + STRIP_EXTEND }));
    }
  };

  // Filter schedules by batch
  const filteredSchedules = useMemo(() => {
    return initialSchedules.filter((s) => {
      if (selectedBatchId !== "ALL" && s.batchId !== selectedBatchId) return false;
      return true;
    });
  }, [initialSchedules, selectedBatchId]);

  // Every day in the strip's current range (IST calendar days).
  const monthDays = useMemo(() => {
    const days: { date: Date; key: string; dayName: string; dayNum: string; isToday: boolean }[] = [];
    for (let o = dayRange.start; o <= dayRange.end; o++) {
      const key = shiftDayKey(todayKey, o);
      const d = dateFromDayKey(key);
      const dayName = d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short" }).toUpperCase();
      days.push({ date: d, key, dayName, dayNum: key.slice(8, 10), isToday: o === 0 });
    }
    return days;
  }, [dayRange.start, dayRange.end, todayKey]);

  // Group filtered schedules by IST Date Key
  const groupedByDate = useMemo(() => {
    const map: Record<string, ScheduleItem[]> = {};
    for (const s of filteredSchedules) {
      const key = getISTDayKey(s.startsAt);
      (map[key] ??= []).push(s);
    }
    // Sort chronologically within each date
    for (const key of Object.keys(map)) {
      map[key]?.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
    }
    return map;
  }, [filteredSchedules]);

  // Navigation: the arrows move a week, Today jumps back.
  const handlePrevMonth = () => setSelectedDateKey((k) => shiftDayKey(k, -7));
  const handleNextMonth = () => setSelectedDateKey((k) => shiftDayKey(k, 7));
  const handleToday = () => setSelectedDateKey(getISTDayKey(new Date()));

  // Month & year of the selected day
  const monthYearLabel = useMemo(() => {
    return dateFromDayKey(selectedDateKey)
      .toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        month: "long",
        year: "numeric",
      })
      .toUpperCase();
  }, [selectedDateKey]);

  const clientNow = useMemo(() => new Date(clientTimeMs), [clientTimeMs]);

  // Selected date object & items
  const selectedDateObj = useMemo(() => dateFromDayKey(selectedDateKey), [selectedDateKey]);

  const selectedDateFormattedTitle = useMemo(() => {
    return selectedDateObj.toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      weekday: "long",
      month: "short",
      day: "2-digit",
      year: "numeric",
    });
  }, [selectedDateObj]);

  const selectedDateLectures = useMemo(() => {
    return groupedByDate[selectedDateKey] ?? [];
  }, [groupedByDate, selectedDateKey]);

  // Summary counts for selected date
  const selectedDateSummary = useMemo(() => {
    const total = selectedDateLectures.length;
    if (total === 0) return "No Classes Scheduled";

    let liveCount = 0;
    let completedCount = 0;
    for (const item of selectedDateLectures) {
      const status = getEffectiveScheduleStatus(item, clientNow);
      if (status === "LIVE") liveCount++;
      if (status === "COMPLETED") completedCount++;
    }

    if (liveCount > 0) {
      return `${total} Class${total > 1 ? "es" : ""} • ${liveCount} Live`;
    }
    if (completedCount === total) {
      return `${total} Class${total > 1 ? "es" : ""} Recorded`;
    }
    return `${total} Class${total > 1 ? "es" : ""} Scheduled`;
  }, [selectedDateLectures, clientNow]);

  const currentBatchName = useMemo(() => {
    if (selectedBatchId === "ALL") return "All Batches";
    return batches.find((b) => b.id === selectedBatchId)?.name ?? "Selected Batch";
  }, [selectedBatchId, batches]);

  return (
    <div className="max-w-4xl mx-auto space-y-4 px-2 sm:px-4 pb-16">
      {blockedReason && !blockedBannerDismissed && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-4 py-3 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
          <span className="material-symbols-outlined text-base mt-0.5">info</span>
          <p className="flex-1">{blockedReason}</p>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setBlockedBannerDismissed(true)}
            className="text-amber-500 hover:text-amber-700 dark:hover:text-amber-100"
          >
            <span className="material-symbols-outlined text-base">close</span>
          </button>
        </div>
      )}
      {/* Top Header */}
      <section className="pt-2 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white font-headline-sm">
              {title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 font-body-sm">
              {subtitle}
            </p>
          </div>
        </div>

        {/* Month Navigation & Batch Selector Control Bar */}
        <div className="flex items-center justify-between gap-2 mt-1">
          {/* Month Navigator */}
          <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm rounded-xl px-2 py-1">
            <button
              aria-label="Previous week"
              onClick={handlePrevMonth}
              className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
              type="button"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_left</span>
            </button>
            <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white px-2 tracking-wider select-none">
              {monthYearLabel}
            </span>
            <button
              aria-label="Next week"
              onClick={handleNextMonth}
              className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
              type="button"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_right</span>
            </button>
          </div>

          {/* Today Button & Batch Selector */}
          <div className="flex items-center gap-2 relative">
            <button
              onClick={handleToday}
              className="px-3.5 py-1.5 rounded-full bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 hover:bg-amber-200 text-[11px] uppercase tracking-wider font-extrabold transition-all shadow-sm active:scale-95"
              type="button"
            >
              TODAY
            </button>

            {/* Batch Selector Dropdown */}
            {batches.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setBatchDropdownOpen((prev) => !prev)}
                  className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-3 py-1.5 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shadow-sm text-xs font-semibold"
                  type="button"
                >
                  <span className="truncate max-w-[120px]">{currentBatchName}</span>
                  <span className="material-symbols-outlined text-[16px]">arrow_drop_down</span>
                </button>

                {batchDropdownOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setBatchDropdownOpen(false)}
                    />
                    <div className="absolute right-0 mt-1.5 w-48 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl z-50 p-1.5 space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBatchId("ALL");
                          setBatchDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                          selectedBatchId === "ALL"
                            ? "bg-[#a33900] text-white"
                            : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                      >
                        All Batches ({initialSchedules.length})
                      </button>
                      {batches.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => {
                            setSelectedBatchId(b.id);
                            setBatchDropdownOpen(false);
                          }}
                          className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-bold transition-all truncate ${
                            selectedBatchId === b.id
                              ? "bg-[#a33900] text-white"
                              : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          }`}
                        >
                          {b.name}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Day strip: 7 days in view, scrolls endlessly either way */}
      <section className="relative w-full">
        <div
          ref={scrollContainerRef}
          onScroll={handleStripScroll}
          className="w-full overflow-x-auto no-scrollbar py-1.5 px-0.5 snap-x touch-pan-x flex items-center gap-2 min-w-full"
        >
          {monthDays.map((day) => {
            const isSelected = selectedDateKey === day.key;
            const dayLectures = groupedByDate[day.key] ?? [];
            const hasClasses = dayLectures.length > 0;
            const hasLive = dayLectures.some(
              (l) => getEffectiveScheduleStatus(l, clientNow) === "LIVE"
            );

            return (
              <button
                key={day.key}
                data-day-key={day.key}
                onClick={() => setSelectedDateKey(day.key)}
                className={`flex flex-col items-center justify-center basis-[calc((100%-3rem)/7)] grow-0 min-w-[40px] py-1.5 sm:py-2 rounded-xl transition-all active:scale-95 border snap-center shrink-0 cursor-pointer ${
                  isSelected
                    ? "bg-[#a33900] text-white border-[#a33900] shadow-sm scale-105"
                    : day.isToday
                    ? "bg-orange-50 dark:bg-orange-950/30 border-orange-300 dark:border-orange-800 text-orange-900 dark:text-orange-200"
                    : "bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                }`}
                type="button"
              >
                <span
                  className={`text-[9px] font-bold uppercase tracking-wide leading-none ${
                    isSelected ? "text-orange-100" : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {day.dayName}
                </span>
                <span
                  className={`text-sm sm:text-[15px] font-black leading-none mt-1 ${
                    isSelected ? "text-white" : "text-slate-900 dark:text-white"
                  }`}
                >
                  {day.dayNum}
                </span>
                <span
                  className={`w-1 h-1 rounded-full mt-1 ${
                    hasLive
                      ? "bg-rose-500 animate-ping"
                      : hasClasses
                      ? isSelected
                        ? "bg-white"
                        : "bg-emerald-500"
                      : "bg-transparent"
                  }`}
                />
              </button>
            );
          })}
        </div>
      </section>

      {/* Selected Date Summary Banner */}
      <section>
        <div className="flex items-center justify-between bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/60 dark:border-blue-900/40 px-3.5 py-2.5 rounded-2xl shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[#a33900] text-[20px] shrink-0">
              calendar_month
            </span>
            <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
              {selectedDateFormattedTitle}
            </span>
          </div>
          <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-blue-200/60 dark:border-blue-800/60 px-2.5 py-1 rounded-full shrink-0 shadow-xs">
            {selectedDateLectures.length > 0 && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            )}
            <span className="text-[10px] sm:text-[11px] font-bold text-[#a33900] dark:text-orange-400 uppercase tracking-wide">
              {selectedDateSummary}
            </span>
          </div>
        </div>
      </section>

      {/* Interactive Timeline Feed */}
      <main className="flex flex-col gap-3">
        {selectedDateLectures.length === 0 ? (
          /* Empty State for Zero-Class Day */
          <div className="flex flex-col items-center justify-center py-12 px-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl text-center shadow-sm">
            <div className="w-16 h-16 rounded-full bg-orange-50 dark:bg-orange-950/40 flex items-center justify-center mb-3">
              <span className="material-symbols-outlined text-[#a33900] text-[36px]">
                self_improvement
              </span>
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              No Classes Scheduled
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-xs">
              This day is dedicated to self-paced revision, mock analysis, DPPs, and backlog clearing.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
              <Link
                href="/dpp"
                className="flex items-center gap-1.5 py-2 px-4 bg-[#a33900] hover:bg-orange-800 text-white rounded-xl text-xs font-bold shadow-sm transition active:scale-95"
              >
                <span className="material-symbols-outlined text-[16px]">quiz</span>
                <span>Take DPP Test</span>
              </Link>
              <Link
                href="/doubts"
                className="flex items-center gap-1.5 py-2 px-4 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold transition"
              >
                <span className="material-symbols-outlined text-[16px] text-[#a33900]">
                  psychology
                </span>
                <span>Ask Doubt AI</span>
              </Link>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {selectedDateLectures.map((item, idx) => {
              const isLast = idx === selectedDateLectures.length - 1;
              return (
                <TimelineLectureRow
                  key={item.id}
                  item={item}
                  role={role}
                  clientNow={clientNow}
                  isLast={isLast}
                />
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}

/**
 * Single Row in Timeline: Left Time Strip (with connecting vertical line) + Right Card
 */
function TimelineLectureRow({
  item,
  role,
  clientNow,
  isLast,
}: {
  item: ScheduleItem;
  role: "STUDENT" | "TEACHER";
  clientNow: Date;
  isLast: boolean;
}) {
  const isRecordedSlot = item.classMode === "RECORDED" || Boolean(item.isRecorded);
  const scheduleTarget = {
    id: item.id,
    startsAt: item.startsAt,
    endsAt: item.endsAt,
    status: item.status,
    type: item.type,
    classMode: item.classMode,
    isRecorded: isRecordedSlot,
    liveWhiteboardSession: item.liveWhiteboardSession,
  };
  const recordedHref = item.lectureId
    ? role === "TEACHER"
      ? `/team/recorded-lectures/${item.lectureId}`
      : `/recorded-lectures/${item.lectureId}`
    : `/watch/${item.id}`;

  const studentEval = canStudentJoin(scheduleTarget, clientNow);
  const teacherEval = canTeacherStart(scheduleTarget, clientNow);
  const effectiveStatus = getEffectiveScheduleStatus(scheduleTarget, clientNow);
  const router = useRouter();
  const [prepareSlidesOpen, setPrepareSlidesOpen] = useState(false);
  const [startClassModalOpen, setStartClassModalOpen] = useState(false);

  const watchUrl =
    role === "TEACHER"
      ? `/team/live-class/${item.id}/recording`
      : `/watch/${item.id}`;

  const isLive = effectiveStatus === "LIVE";
  const isCompleted = effectiveStatus === "COMPLETED";
  const isCancelled = effectiveStatus === "CANCELLED";
  const isStartingSoon = effectiveStatus === "STARTING_SOON";

  const startTimeStr = formatISTTime(item.startsAt);
  const endTimeStr = formatISTTime(item.endsAt);
  const subjectBadge = getSubjectBadgeColor(item.subject);

  // Time remaining calculation for countdown tags
  const minutesUntilStart = Math.ceil(
    (new Date(item.startsAt).getTime() - clientNow.getTime()) / (1000 * 60)
  );

  // Teacher-only: how many minutes past its scheduled start a Live Class
  // still hasn't gone live — a visible accountability signal for exactly
  // what src/lib/batch/late-start-penalty.ts penalizes server-side once it
  // crosses 5 minutes (this just shows it building up in real time; the
  // penalty itself is applied when the teacher actually clicks Start
  // Class, not by this display). Not shown to students - lateness/penalty
  // tracking is a teacher/admin concern, not something a student acts on.
  const minutesLate = Math.floor((clientNow.getTime() - new Date(item.startsAt).getTime()) / (1000 * 60));
  const isLateNotStarted =
    role === "TEACHER" && item.type === "LIVE_CLASS" && !isRecordedSlot && !isLive && !isCompleted && !isCancelled && minutesLate > 0;

  return (
    <div className="relative flex gap-3 sm:gap-4 items-start">
      {/* Left Column: Timeline Indicator & Times */}
      <div className="flex flex-col items-center shrink-0 w-14 sm:w-16 pt-0.5">
        {/* Status Indicator Icon */}
        {isLive ? (
          <div className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600" />
            </span>
            <span className="text-[10px] font-black uppercase">LIVE</span>
          </div>
        ) : isLateNotStarted ? (
          <div className="flex items-center gap-0.5 text-rose-600 dark:text-rose-400" title={`${minutesLate}m past scheduled start`}>
            <span className="material-symbols-outlined text-[14px] animate-pulse">error</span>
          </div>
        ) : isStartingSoon ? (
          <div className="flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
            <span className="material-symbols-outlined text-[14px]">timer</span>
          </div>
        ) : isCompleted ? (
          <div className="flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
            <span className="material-symbols-outlined text-[16px]">check_circle</span>
          </div>
        ) : isCancelled ? (
          <div className="flex items-center gap-0.5 text-rose-500">
            <span className="material-symbols-outlined text-[16px]">cancel</span>
          </div>
        ) : (
          <div className="flex items-center gap-0.5 text-slate-400">
            <span className="material-symbols-outlined text-[14px]">schedule</span>
          </div>
        )}

        {/* Start & End Times */}
        <span
          className={`font-extrabold text-xs sm:text-[13px] leading-none mt-1 ${
            isLateNotStarted ? "text-rose-600 dark:text-rose-400" : "text-slate-900 dark:text-white"
          }`}
        >
          {startTimeStr}
        </span>
        {isLateNotStarted && (
          <span className="text-[9px] font-bold text-rose-600 dark:text-rose-400 leading-tight mt-0.5">
            {minutesLate}m late
          </span>
        )}
        <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight mt-0.5">
          {endTimeStr}
        </span>

        {/* Vertical Connecting Line to next item */}
        {!isLast && (
          <div className="w-0.5 bg-slate-200 dark:bg-slate-700/80 h-24 sm:h-20 mt-2 rounded-full" />
        )}
      </div>

      {/* Right Column: Full Details Card */}
      <div
        onClick={() => {
          if (isRecordedSlot && (isLive || isCompleted)) {
            router.push(recordedHref);
          } else if (isCompleted && item.type === "LIVE_CLASS") {
            router.push(watchUrl);
          }
        }}
        className={`flex-1 bg-white dark:bg-slate-900 rounded-2xl p-2.5 sm:p-3 shadow-xs hover:shadow-sm transition-all border ${
          isCompleted && item.type === "LIVE_CLASS"
            ? "cursor-pointer hover:border-orange-300 dark:hover:border-orange-700/80"
            : ""
        } ${
          isLive
            ? "border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/20 dark:bg-emerald-950/10"
            : isCancelled
            ? "border-rose-200 dark:border-rose-900/40 bg-rose-50/10"
            : "border-slate-200/80 dark:border-slate-800"
        }`}
      >
        {/* Header Tags Row */}
        <div className="flex items-center justify-between gap-1 mb-1 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {/* Live / Recorded / Status Badge */}
            {isRecordedSlot ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 text-[10px] font-bold uppercase tracking-wide shrink-0">
                <span className="material-symbols-outlined text-[12px]">play_circle</span>
                Recorded
              </span>
            ) : isLive ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wide shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                Live
              </span>
            ) : isStartingSoon ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 text-[10px] font-bold uppercase tracking-wide shrink-0">
                <span className="material-symbols-outlined text-[12px]">bolt</span>
                Opens in {minutesUntilStart > 0 ? `${minutesUntilStart}m` : "now"}
              </span>
            ) : isCompleted ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-bold uppercase tracking-wide shrink-0">
                COMPLETED
              </span>
            ) : isCancelled ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 text-[10px] font-bold uppercase tracking-wide shrink-0">
                <span className="material-symbols-outlined text-[12px]">cancel</span>
                Class Cancelled
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10px] font-bold uppercase tracking-wide shrink-0">
                Upcoming
              </span>
            )}

            {/* Subject Badge */}
            {item.subject && (
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${subjectBadge.bg} ${subjectBadge.text}`}
              >
                {item.subject}
              </span>
            )}

            {/* Batch Badge */}
            <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded shrink-0">
              {item.batch.name}
            </span>
          </div>

          {/* Right Status Pill / Info */}
          <div className="shrink-0 text-[10px] text-slate-500 flex items-center gap-1">
            {isLive ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-0.5">
                <span className="material-symbols-outlined text-[13px]">chat</span>
                Doubt Open
              </span>
            ) : isStartingSoon ? (
              <span className="text-amber-600 dark:text-amber-400 font-bold">
                T-15 Active
              </span>
            ) : isCompleted ? (
              <span className="text-slate-500 dark:text-slate-400 font-semibold text-[10px]">
                Concluded
              </span>
            ) : isCancelled ? (
              <span className="text-rose-500 font-semibold flex items-center gap-0.5">
                <span className="material-symbols-outlined text-[13px]">event_busy</span>
                Cancelled
              </span>
            ) : isRecordedSlot ? (
              <span className="text-indigo-600 dark:text-indigo-400 font-semibold flex items-center gap-0.5">
                <span className="material-symbols-outlined text-[13px]">video_library</span>
                {isCompleted ? "Available" : isLive ? "Premiere" : "Scheduled"}
              </span>
            ) : (
              <span className="text-slate-400 flex items-center gap-0.5">
                <span className="material-symbols-outlined text-[13px]">lock_clock</span>
                T-15 mins
              </span>
            )}
          </div>
        </div>

        {/* Lecture / Test Title */}
        {item.type === "TEST" && item.testId ? (
          <Link
            href={item.testSubmitted ? `/tests/${item.testId}/result` : `/tests/${item.testId}/attempt`}
            className="font-bold text-xs sm:text-sm text-slate-900 hover:text-blue-600 dark:text-white dark:hover:text-blue-400 leading-tight mt-1 line-clamp-2 transition block"
            title="Click to open test"
          >
            {item.title}
          </Link>
        ) : (
          <p className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white leading-tight mt-1 line-clamp-2">
            {item.title}
          </p>
        )}

        {/* Footer Row: Teacher Info & Role-Aware Action Button */}
        <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          {/* Teacher/Student Avatar & Name */}
          <div className="flex items-center gap-1.5 min-w-0">
            {item.type === "DOUBT_SESSION" && role === "TEACHER" ? (
              <>
                <div className="w-6 h-6 rounded-full bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 flex items-center justify-center shrink-0 text-[10px] font-bold">
                  {item.studentName ? item.studentName.charAt(0).toUpperCase() : "S"}
                </div>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">
                  Student: {item.studentName ?? "Student"}
                </span>
              </>
            ) : (
              <>
                <div className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center shrink-0 text-slate-700 dark:text-slate-200 text-[10px] font-bold overflow-hidden">
                  {item.teacher?.user?.name ? item.teacher.user.name.charAt(0).toUpperCase() : "T"}
                </div>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">
                  {item.teacher?.user?.name ?? "Atomic Faculty"}
                </span>
              </>
            )}
          </div>

          {/* Action Button(s) */}
          <div className="shrink-0 flex items-center gap-1.5">
            {item.type === "DOUBT_SESSION" ? (
              <Link
                href={
                  role === "TEACHER"
                    ? `/team/doubt-booking/${item.bookingId || item.id.replace("doubt-booking-", "")}`
                    : `/book-session/bookings/${item.bookingId || item.id.replace("doubt-booking-", "")}`
                }
                className="inline-flex items-center gap-1.5 py-1 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold shadow-sm transition active:scale-95"
              >
                <span className="material-symbols-outlined text-[14px]">videocam</span>
                <span>Join 1:1 Session</span>
              </Link>
            ) : item.type !== "LIVE_CLASS" ? (
              item.type === "TEST" && item.testId && role !== "TEACHER" ? (
                // Straight from the schedule: Start / Result, or when it opens.
                item.testSubmitted ? (
                  <Link
                    href={`/tests/${item.testId}/result`}
                    className="inline-flex items-center gap-1 py-1 px-3 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-[11px] font-bold shadow-sm transition active:scale-95"
                  >
                    <span className="material-symbols-outlined text-[14px]">insights</span>
                    <span>Result</span>
                  </Link>
                ) : clientNow.getTime() < new Date(item.startsAt).getTime() ? (
                  <Link
                    href={`/tests/${item.testId}/attempt`}
                    className="inline-flex items-center gap-1 py-1 px-3 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 rounded-lg text-[11px] font-bold shadow-2xs transition active:scale-95"
                    title="Click to view test instructions and preparation room"
                  >
                    <span className="material-symbols-outlined text-[14px] text-amber-600">schedule</span>
                    <span>Opens {startTimeStr}</span>
                  </Link>
                ) : (
                  <Link
                    href={`/tests/${item.testId}/attempt`}
                    className="inline-flex items-center gap-1 py-1 px-3.5 bg-violet-600 hover:bg-violet-700 text-white rounded-lg text-[11px] font-bold shadow-md shadow-violet-500/20 transition active:scale-95 animate-pulse"
                  >
                    <span className="material-symbols-outlined text-[14px]">play_arrow</span>
                    <span>Start Test</span>
                  </Link>
                )
              ) : item.type === "TEST" ? (
                <Link
                  href="/tests"
                  className="inline-flex items-center gap-1 py-1 px-3 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[11px] font-bold shadow-sm transition active:scale-95"
                >
                  <span className="material-symbols-outlined text-[14px]">fact_check</span>
                  <span>View Test</span>
                </Link>
              ) : (
                <Link
                  href="/dpp"
                  className="inline-flex items-center gap-1 py-1 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold shadow-sm transition active:scale-95"
                >
                  <span className="material-symbols-outlined text-[14px]">description</span>
                  <span>View DPP</span>
                </Link>
              )
            ) : isRecordedSlot ? (
              isCancelled ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-[10px] font-bold border border-rose-200 dark:border-rose-900/50 shrink-0">
                  <span className="material-symbols-outlined text-[12px]">cancel</span>
                  <span>Class Cancelled</span>
                </span>
              ) : role === "STUDENT" && !isLive && !isCompleted ? (
                <span className="inline-flex items-center gap-1 py-1 px-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 rounded-lg text-[10px] font-semibold">
                  <span className="material-symbols-outlined text-[12px]">schedule</span>
                  <span>Starts {startTimeStr}</span>
                </span>
              ) : (
                <Link
                  href={recordedHref}
                  onClick={(e) => e.stopPropagation()}
                  className={`inline-flex items-center gap-1 py-1 px-3 rounded-lg text-[11px] font-bold shadow-sm transition active:scale-95 text-white ${
                    isLive ? "bg-[#a33900] hover:bg-orange-800 animate-pulse" : role === "TEACHER" && !isCompleted ? "bg-slate-700 hover:bg-slate-800" : "bg-[#a33900] hover:bg-orange-800"
                  }`}
                >
                  <span className="material-symbols-outlined text-[14px]">{isLive ? "live_tv" : role === "TEACHER" && !isCompleted ? "video_library" : "play_circle"}</span>
                  <span>{isLive ? "Watch Live" : role === "TEACHER" && !isCompleted ? "Recorded lecture" : "Play Class"}</span>
                </Link>
              )
            ) : isCompleted ? (
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                <Link
                  href={watchUrl}
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1.5 py-1 px-3 bg-[#a33900] hover:bg-orange-800 text-white rounded-lg text-[11px] font-bold shadow-sm transition active:scale-95 shrink-0"
                  title="Play Class Recording"
                >
                  <span className="material-symbols-outlined text-[14px]">play_circle</span>
                  <span>Play Class</span>
                </Link>
                {role === "TEACHER" && item.type === "LIVE_CLASS" && (
                  <div onClick={(e) => e.stopPropagation()}>
                    <ClassNotesUploadButton scheduleId={item.id} />
                  </div>
                )}
                {item.liveWhiteboardSession?.id && (
                  <div onClick={(e) => e.stopPropagation()}>
                    <WhiteboardPdfDownloadButton
                      sessionId={item.liveWhiteboardSession.id}
                      className="inline-flex items-center gap-1 py-1 px-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-semibold border border-slate-200 dark:border-slate-700 transition active:scale-95"
                    >
                      <span className="material-symbols-outlined text-[13px]">picture_as_pdf</span>
                      <span>Class PDF</span>
                    </WhiteboardPdfDownloadButton>
                  </div>
                )}
              </div>
            ) : isCancelled ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-[10px] font-bold border border-rose-200 dark:border-rose-900/50 shrink-0">
                <span className="material-symbols-outlined text-[12px]">cancel</span>
                <span>Class Cancelled</span>
              </span>
            ) : role === "STUDENT" ? (
              studentEval.allowed ? (
                <Link
                  href={`/live-class/${item.id}`}
                  className={`inline-flex items-center justify-center gap-1 py-1 px-3 rounded-lg text-[11px] font-bold shadow-sm active:scale-95 transition-all text-white ${
                    isLive
                      ? "bg-[#a33900] hover:bg-orange-800 animate-pulse shadow-orange-600/30"
                      : "bg-blue-600 hover:bg-blue-500 shadow-blue-600/20"
                  }`}
                >
                  <span className="material-symbols-outlined text-[14px]">videocam</span>
                  <span>{isLive ? "Enter Live Class" : "Enter Classroom"}</span>
                </Link>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex items-center justify-center gap-1 py-1 px-2.5 bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 rounded-lg text-[10px] font-semibold cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[12px]">lock</span>
                  <span>Locked • Opens {formatISTTime(studentEval.opensAt)}</span>
                </button>
              )
            ) : teacherEval.allowed ? (
              isLive ? (
                <Link
                  href={`/team/live-class/${item.id}`}
                  className="inline-flex items-center justify-center gap-1 py-1 px-3 rounded-lg text-[11px] font-bold shadow-sm active:scale-95 transition-all text-white bg-[#a33900] hover:bg-orange-800 animate-pulse shadow-orange-600/30"
                  title="Resume live class session"
                >
                  <span className="material-symbols-outlined text-[14px]">videocam</span>
                  <span>Resume Class</span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => setStartClassModalOpen(true)}
                  className="inline-flex items-center justify-center gap-1 py-1 px-3 rounded-lg text-[11px] font-bold shadow-sm active:scale-95 transition-all text-white bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/20 cursor-pointer"
                  title="Choose delivery mode and start live class"
                >
                  <span className="material-symbols-outlined text-[14px]">videocam</span>
                  <span>Start Class</span>
                </button>
              )
            ) : teacherEval.isCancelled ? (
              <span className="inline-flex items-center gap-1 py-1 px-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded-lg text-[10px] font-semibold">
                <span className="material-symbols-outlined text-[12px]">event_busy</span>
                <span>Expired / Missed</span>
              </span>
            ) : (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled
                  className="inline-flex items-center justify-center gap-1 py-1 px-2.5 bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 rounded-lg text-[10px] font-semibold cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[12px]">lock</span>
                  <span>Start from {formatISTTime(teacherEval.opensAt)}</span>
                </button>
                {/* Slide prep is metadata prep, not room entry - allowed any
                    time before the class starts (see canTeacherPrepareClass),
                    unlike the T-15-gated "Start" button next to it. */}
                <button
                  type="button"
                  onClick={() => setPrepareSlidesOpen(true)}
                  className="inline-flex items-center gap-1 py-1 px-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg text-[10px] font-semibold shadow-xs transition active:scale-95"
                  title="Upload slides now so they auto-load when this class starts"
                >
                  <span className="material-symbols-outlined text-[12px]">upload_file</span>
                  <span>Prepare Slides</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      {startClassModalOpen && (
        <UnifiedStartClassModal
          isOpen={startClassModalOpen}
          onClose={() => setStartClassModalOpen(false)}
          scheduleId={item.id}
          title={item.title}
          subjectName={item.subject}
          assignedBatches={[{ id: item.batch.id, name: item.batch.name }]}
          dateStr={formatISTDate(item.startsAt)}
          timeStr={`${startTimeStr} - ${endTimeStr}`}
          isLive={isLive}
          initialTransport={item.liveWhiteboardSession?.videoTransport === "YOUTUBE" ? "YOUTUBE" : "LIVEKIT"}
          initialYoutubeId={item.liveWhiteboardSession?.youtubeVideoId}
        />
      )}
      {prepareSlidesOpen && (
        <PrepareSlidesModal
          scheduleId={item.id}
          classTitle={item.title}
          onClose={() => setPrepareSlidesOpen(false)}
        />
      )}
    </div>
  );
}
