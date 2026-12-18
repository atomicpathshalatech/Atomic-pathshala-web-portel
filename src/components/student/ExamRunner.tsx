"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FormulaText } from "@/components/test-portal/FormulaText";
import { stripEmbeddedOptions } from "@/lib/questions/structure-parser";
import { DwellTracker } from "@/lib/test-engine/dwell";
import { isNativeApp } from "@/lib/platform";
import { ExamLanguageModal } from "./ExamLanguageModal";
import { ExamInstructionsView } from "./ExamInstructionsView";
import { CamDrawRenderer } from "@/components/camdraw/CamDrawRenderer";

export type QuestionData = {
  id: string;
  order: number;
  subject?: string | null;
  body: string;
  type: "MCQ" | "INTEGER";
  optionA: string | null;
  optionB: string | null;
  optionC: string | null;
  optionD: string | null;
  bodyHi?: string | null;
  optionAHi?: string | null;
  optionBHi?: string | null;
  optionCHi?: string | null;
  optionDHi?: string | null;
  imageUrl?: string | null;
  camDrawData?: any;
  mySelection: string | null;
};

export type ExamAttemptData = {
  attempt: { id: string; status: string; startedAt: string; deadlineAt: string };
  test: { id: string; title: string; instructions: string | null; durationMin: number; targetExam?: string };
  questions: QuestionData[];
  candidateName?: string;
  candidatePhoto?: string | null;
};

type QuestionState = "NOT_VISITED" | "NOT_ANSWERED" | "ANSWERED" | "MARKED_FOR_REVIEW" | "ANSWERED_AND_MARKED";

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

/**
 * Where the student is in a running attempt (question, language, palette
 * marks), kept on the device so a refresh reopens the exam right there.
 * Answers themselves are saved on the server on every click.
 */
type SavedProgress = { lang: "en" | "hi"; index: number; subject: string; states: Record<string, QuestionState> };
const progressKey = (attemptId: string) => `ap:exam-progress:${attemptId}`;

function readProgress(attemptId: string): SavedProgress | null {
  try {
    const raw = window.localStorage.getItem(progressKey(attemptId));
    return raw ? (JSON.parse(raw) as SavedProgress) : null;
  } catch {
    return null;
  }
}

function clearProgress(attemptId: string | undefined) {
  if (!attemptId) return;
  try {
    window.localStorage.removeItem(progressKey(attemptId));
    window.localStorage.removeItem(unsavedKey(attemptId));
  } catch {}
}

/**
 * Answers chosen on this device that the server has not confirmed yet. Kept
 * on the device so a refresh or a dropped connection does not lose them; they
 * are sent again until the server says it has them.
 */
const unsavedKey = (attemptId: string) => `ap:exam-unsaved:${attemptId}`;

function readUnsaved(attemptId: string): Record<string, string | null> {
  try {
    const raw = window.localStorage.getItem(unsavedKey(attemptId));
    return raw ? (JSON.parse(raw) as Record<string, string | null>) : {};
  } catch {
    return {};
  }
}

function writeUnsaved(attemptId: string, unsaved: Record<string, string | null>) {
  try {
    if (Object.keys(unsaved).length === 0) window.localStorage.removeItem(unsavedKey(attemptId));
    else window.localStorage.setItem(unsavedKey(attemptId), JSON.stringify(unsaved));
  } catch {}
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits up to ms, or until wakeSavers() is called (the connection came back). */
const sleepers = new Set<() => void>();
function sleepUnlessWoken(ms: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      sleepers.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    sleepers.add(done);
  });
}
const wakeSavers = () => [...sleepers].forEach((wake) => wake());

/** Palette states from the server's answers, keeping this device's visited / marked flags. */
function initialStates(d: ExamAttemptData, saved: SavedProgress | null): Record<string, QuestionState> {
  const states: Record<string, QuestionState> = {};
  d.questions.forEach((q, idx) => {
    const prev = saved?.states[q.id];
    const marked = prev === "MARKED_FOR_REVIEW" || prev === "ANSWERED_AND_MARKED";
    if (q.mySelection) states[q.id] = marked ? "ANSWERED_AND_MARKED" : "ANSWERED";
    else if (marked) states[q.id] = "MARKED_FOR_REVIEW";
    else if (prev && prev !== "NOT_VISITED") states[q.id] = "NOT_ANSWERED";
    else states[q.id] = idx === 0 ? "NOT_ANSWERED" : "NOT_VISITED";
  });
  return states;
}

function formatClock(totalSec: number) {
  const s = Math.max(0, totalSec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

const isReferenceImageUrl = (url?: string | null) => {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    url.includes("/questions/q_") ||
    url.includes("/ref_") ||
    lower.includes("reference") ||
    lower.includes("question-ref")
  );
};

export function ExamRunner({
  testId,
  initialData,
  apiBase,
  resultHref,
}: {
  testId: string;
  initialData?: ExamAttemptData;
  /** Where this attempt's endpoints live — a re-attempt uses /reattempts/:n. */
  apiBase?: string;
  /** Where to go after submitting. */
  resultHref?: string;
}) {
  const router = useRouter();
  const base = apiBase ?? `/api/tests/${testId}/attempts/my`;
  const resultUrl = resultHref ?? `/tests/${testId}/result`;
  const [data, setData] = useState<ExamAttemptData | null>(() => {
    if (!initialData) return null;
    return {
      ...initialData,
      questions: initialData.questions.map((q) => ({
        ...q,
        imageUrl: q.imageUrl && !isReferenceImageUrl(q.imageUrl) ? q.imageUrl : null,
      })),
    };
  });
  const [loading, setLoading] = useState(!initialData);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Exam Phases: 1. LANGUAGE_MODAL -> 2. INSTRUCTIONS -> 3. RUNNING
  const [phase, setPhase] = useState<"LANGUAGE_MODAL" | "INSTRUCTIONS" | "RUNNING">("LANGUAGE_MODAL");
  const [defaultLanguage, setDefaultLanguage] = useState<"en" | "hi">("en");
  const [currentQuestionLang, setCurrentQuestionLang] = useState<"en" | "hi">("en");

  // Navigation & Active Subject
  const [currentIndex, setCurrentIndex] = useState(0);
  const [activeSubject, setActiveSubject] = useState<string>("");

  // Question States & Answers
  const [answers, setAnswers] = useState<Record<string, string | null>>({});
  const [questionStates, setQuestionStates] = useState<Record<string, QuestionState>>({});

  // Mobile Palette Drawer (closed by default on mobile; desktop always shows sidebar)
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Mobile Orientation & Security UI
  const [isMobileLandscape, setIsMobileLandscape] = useState(false);
  const [landscapeNoticeDismissed, setLandscapeNoticeDismissed] = useState(false);

  // Timer & Submission
  const [remainingSec, setRemainingSec] = useState(0);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Anti-Cheating / Fullscreen Proctoring
  const [fullscreenWarning, setFullscreenWarning] = useState(false);
  const [violationsCount, setViolationsCount] = useState(0);
  const submittedRef = useRef(false);
  const lastViolationAtRef = useRef<Record<string, number>>({});
  const examEnteredAtRef = useRef<number>(0);

  // Answer saving: every choice is sent to the server and sent again until the
  // server confirms it. Only the latest choice per question is ever sent.
  const answersRef = useRef<Record<string, string | null>>({});
  const unsavedRef = useRef<Record<string, string | null>>({});
  const sendingRef = useRef<Set<string>>(new Set());
  const stopSavingRef = useRef(false);
  const [unsavedCount, setUnsavedCount] = useState(0);

  // Per-question dwell timing (wall-clock, immune to background-tab throttling
  // and double-timer drift). `enter(qid)` is driven by the effect below on
  // every question change; saves and the final submit read its running totals.
  const dwellRef = useRef<DwellTracker | null>(null);
  if (!dwellRef.current) dwellRef.current = new DwellTracker();

  // Answers from the server; after a refresh, the same question, language and marks as before.
  const startFrom = useCallback((d: ExamAttemptData) => {
    const saved = typeof window === "undefined" ? null : readProgress(d.attempt.id);
    const unsaved = typeof window === "undefined" ? {} : readUnsaved(d.attempt.id);
    const ans: Record<string, string | null> = {};
    d.questions.forEach((q) => {
      ans[q.id] = q.id in unsaved ? unsaved[q.id] ?? null : q.mySelection;
    });
    answersRef.current = ans;
    setAnswers(ans);
    // Choices made on this device before a refresh that never reached the server.
    const pending = Object.fromEntries(Object.entries(unsaved).filter(([id]) => d.questions.some((q) => q.id === id)));
    unsavedRef.current = pending;
    setUnsavedCount(Object.keys(pending).length);
    const withLocal = { ...d, questions: d.questions.map((q) => ({ ...q, mySelection: ans[q.id] ?? null })) };
    setQuestionStates(initialStates(withLocal, saved));
    const index = saved && saved.index >= 0 && saved.index < d.questions.length ? saved.index : 0;
    setCurrentIndex(index);
    const subject = d.questions[index]?.subject || d.questions[0]?.subject;
    if (subject) setActiveSubject(subject);
    if (saved) {
      setDefaultLanguage(saved.lang);
      setCurrentQuestionLang(saved.lang);
      setPhase("RUNNING");
    }
  }, []);

  // 1. Fetch or initialize attempt data
  const loadData = useCallback(async () => {
    try {
      const res = await fetch(base);
      const json = await res.json();
      if (!res.ok || !json.success) {
        setLoadError(json.error ?? "Could not load exam data.");
        return;
      }
      const d: ExamAttemptData = json.data;
      if (d.attempt.status !== "IN_PROGRESS") {
        router.replace(resultUrl);
        return;
      }
      const sanitized: ExamAttemptData = {
        ...d,
        questions: d.questions.map((q) => ({
          ...q,
          imageUrl: q.imageUrl && !isReferenceImageUrl(q.imageUrl) ? q.imageUrl : null,
        })),
      };
      setData(sanitized);
      startFrom(sanitized);
    } catch {
      setLoadError("Could not connect to the exam server. Please check your internet connection.");
    } finally {
      setLoading(false);
    }
  }, [base, resultUrl, router, startFrom]);

  useEffect(() => {
    if (!initialData) {
      loadData();
    } else {
      startFrom(initialData);
    }
  }, [initialData, loadData, startFrom]);

  // Keep the student's place on this device while the exam runs.
  const attemptId = data?.attempt?.id;
  useEffect(() => {
    if (phase !== "RUNNING" || !attemptId || submittedRef.current) return;
    try {
      const saved: SavedProgress = { lang: defaultLanguage, index: currentIndex, subject: activeSubject, states: questionStates };
      window.localStorage.setItem(progressKey(attemptId), JSON.stringify(saved));
    } catch {}
  }, [phase, attemptId, defaultLanguage, currentIndex, activeSubject, questionStates]);

  // 2. Compute Subjects with Question Counts
  const subjectsList = useMemo(() => {
    if (!data?.questions) return [];
    const map = new Map<string, { subject: string; count: number; firstIndex: number }>();
    data.questions.forEach((q, idx) => {
      const sub = q.subject || "General";
      if (!map.has(sub)) {
        map.set(sub, { subject: sub, count: 1, firstIndex: idx });
      } else {
        map.get(sub)!.count += 1;
      }
    });
    return Array.from(map.values());
  }, [data?.questions]);

  // Ensure active subject is set
  useEffect(() => {
    if (subjectsList.length > 0 && !activeSubject && subjectsList[0]?.subject) {
      setActiveSubject(subjectsList[0].subject);
    }
  }, [subjectsList, activeSubject]);

  // Filter questions for active subject in palette
  const activeSubjectQuestions = useMemo(() => {
    if (!data?.questions) return [];
    return data.questions
      .map((q, globalIdx) => ({ ...q, globalIdx }))
      .filter((q) => (q.subject || "General") === activeSubject);
  }, [data?.questions, activeSubject]);

  // 3. Question Palette Counts
  const paletteCounts = useMemo(() => {
    let notVisited = 0;
    let notAnswered = 0;
    let answered = 0;
    let marked = 0;
    let answeredMarked = 0;

    if (!data?.questions) return { notVisited, notAnswered, answered, marked, answeredMarked };

    data.questions.forEach((q) => {
      const st = questionStates[q.id] || "NOT_VISITED";
      if (st === "ANSWERED") answered += 1;
      else if (st === "ANSWERED_AND_MARKED") answeredMarked += 1;
      else if (st === "MARKED_FOR_REVIEW") marked += 1;
      else if (st === "NOT_ANSWERED") notAnswered += 1;
      else notVisited += 1;
    });

    return { notVisited, notAnswered, answered, marked, answeredMarked };
  }, [data?.questions, questionStates]);

  // 4. Server-Authoritative Timer & Auto-Submit
  useEffect(() => {
    if (phase !== "RUNNING" || !data?.attempt?.deadlineAt) return;

    const deadline = new Date(data.attempt.deadlineAt).getTime();

    const updateTimer = () => {
      const now = Date.now();
      const sec = Math.max(0, Math.floor((deadline - now) / 1000));
      setRemainingSec(sec);

      if (sec <= 0 && !submittedRef.current) {
        handleFinalSubmit(true);
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [phase, data?.attempt?.deadlineAt]);

  // Fullscreen & Orientation helpers (with safe vendor-prefix & browser fallbacks)
  const getFullscreenElement = () =>
    document.fullscreenElement ||
    (document as unknown as { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ||
    null;

  const requestFullscreenSafe = async () => {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    if (el.requestFullscreen) {
      await el.requestFullscreen();
    } else if (el.webkitRequestFullscreen) {
      await el.webkitRequestFullscreen();
    }
  };

  const exitFullscreenSafe = () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
      Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
    }
  };

  const tryLockPortrait = useCallback(async () => {
    if (typeof window === "undefined") return;
    const isTouchDevice =
      window.matchMedia?.("(pointer: coarse)")?.matches || isNativeApp();
    if (!isTouchDevice) return;
    const orientation = window.screen?.orientation as
      | (ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void })
      | undefined;
    if (!orientation || typeof orientation.lock !== "function") return;
    try {
      await orientation.lock("portrait-primary");
    } catch {
      try {
        await orientation.lock("portrait");
      } catch {
        // Orientation lock unsupported or requires fullscreen; fail silently
      }
    }
  }, []);

  // 5. Anti-Cheating, Fullscreen, Orientation & Wake-Lock Monitors
  const logViolation = useCallback(
    async (type: "TAB_SWITCH" | "FULLSCREEN_EXIT" | "COPY_PASTE" | "CONTEXT_MENU") => {
      if (phase !== "RUNNING" || submittedRef.current) return;
      const now = Date.now();
      const cooldownMs = type === "TAB_SWITCH" ? 2500 : 3000;
      if (now - (lastViolationAtRef.current[type] ?? 0) < cooldownMs) return;
      lastViolationAtRef.current[type] = now;

      setViolationsCount((prev) => prev + 1);
      const payload = JSON.stringify({ type });
      try {
        const res = await fetch(`${base}/violations`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
        });
        if (!res.ok) throw new Error("violation_post_failed");
      } catch {
        setTimeout(() => {
          void fetch(`${base}/violations`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: payload,
          }).catch(() => {});
        }, 2000);
      }
    },
    [base, phase]
  );

  useEffect(() => {
    if (phase !== "RUNNING") return;
    examEnteredAtRef.current = Date.now();

    let wakeLockSentinel: { release: () => Promise<void> } | null = null;
    const acquireWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && !document.hidden) {
          wakeLockSentinel = await nav.wakeLock.request("screen");
        }
      } catch {
        // Wake Lock API unsupported or rejected; ignore
      }
    };

    void tryLockPortrait();
    void acquireWakeLock();

    const checkMobileOrientation = () => {
      const isTouchDevice =
        window.matchMedia?.("(pointer: coarse)")?.matches || isNativeApp();
      if (!isTouchDevice) {
        setIsMobileLandscape(false);
        return;
      }
      const orientType = window.screen?.orientation?.type;
      let landscape = false;
      if (orientType) {
        landscape = orientType.startsWith("landscape");
      } else {
        const legacy = (window as unknown as { orientation?: number }).orientation;
        landscape =
          typeof legacy === "number"
            ? Math.abs(legacy) === 90
            : window.innerWidth > window.innerHeight;
      }
      setIsMobileLandscape(landscape);
      if (landscape) {
        setLandscapeNoticeDismissed(false);
        void tryLockPortrait();
      }
    };
    checkMobileOrientation();

    const handleFullscreenChange = () => {
      if (isNativeApp()) return;
      if (!getFullscreenElement()) {
        setFullscreenWarning(true);
        void logViolation("FULLSCREEN_EXIT");
      } else {
        setFullscreenWarning(false);
        void tryLockPortrait();
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        void logViolation("TAB_SWITCH");
      } else {
        void acquireWakeLock();
        if (Date.now() - (lastViolationAtRef.current.TAB_SWITCH ?? 0) < 10_000) {
          toast.warning("Tab or app switch detected and logged. Stay on the exam screen.");
        }
      }
    };

    const handleWindowBlur = () => {
      // Ignore transient blur right when entering fullscreen (permission prompt)
      if (Date.now() - examEnteredAtRef.current < 1500) return;
      if (!document.hidden) {
        void logViolation("TAB_SWITCH");
      }
    };

    const handleCopyCutPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      e.preventDefault();
      toast.warning("Copy/paste is disabled during the exam.");
      void logViolation("COPY_PASTE");
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      void logViolation("CONTEXT_MENU");
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPaletteOpen(false);
      }
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("copy", handleCopyCutPaste);
    document.addEventListener("cut", handleCopyCutPaste);
    document.addEventListener("paste", handleCopyCutPaste);
    document.addEventListener("contextmenu", handleContextMenu);
    window.addEventListener("orientationchange", checkMobileOrientation);
    window.screen?.orientation?.addEventListener?.("change", checkMobileOrientation);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleWindowBlur);
      document.removeEventListener("copy", handleCopyCutPaste);
      document.removeEventListener("cut", handleCopyCutPaste);
      document.removeEventListener("paste", handleCopyCutPaste);
      document.removeEventListener("contextmenu", handleContextMenu);
      window.removeEventListener("orientationchange", checkMobileOrientation);
      window.screen?.orientation?.removeEventListener?.("change", checkMobileOrientation);
      window.removeEventListener("keydown", handleKeyDown);

      if (wakeLockSentinel) {
        wakeLockSentinel.release().catch(() => {});
      }
      try {
        (window.screen?.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.();
      } catch {
        // ignore
      }
    };
  }, [phase, logViolation, tryLockPortrait]);

  // 6. Save Answer API Call — retried until the server confirms it.
  const markUnsaved = useCallback(() => {
    const id = data?.attempt?.id;
    if (id) writeUnsaved(id, unsavedRef.current);
    setUnsavedCount(Object.keys(unsavedRef.current).length);
  }, [data?.attempt?.id]);

  const sendLatest = useCallback(
    async (questionId: string) => {
      if (sendingRef.current.has(questionId)) return; // the running loop picks up the newest choice
      sendingRef.current.add(questionId);
      let delay = 1000;
      try {
        while (questionId in unsavedRef.current && !stopSavingRef.current) {
          const value = unsavedRef.current[questionId] ?? null;
          let outcome: "saved" | "retry" | "give-up" = "retry";
          try {
            const res = await fetch(`${base}/answers`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ questionId, selectedOption: value, timeTakenSec: dwellRef.current?.secondsFor(questionId) ?? 0 }),
            });
            if (res.ok) outcome = "saved";
            // Time is up / already submitted / not part of the test: sending again cannot help.
            // The answer still goes with the final submit.
            else if (res.status === 400 || res.status === 404 || res.status === 409) outcome = "give-up";
          } catch {
            outcome = "retry";
          }
          if (outcome === "saved") {
            // Done only if the student did not pick something else meanwhile.
            if (unsavedRef.current[questionId] === value) {
              delete unsavedRef.current[questionId];
              markUnsaved();
            }
            delay = 1000;
            continue;
          }
          if (outcome === "give-up") break;
          await sleepUnlessWoken(delay);
          delay = Math.min(delay * 2, 10_000);
        }
      } finally {
        sendingRef.current.delete(questionId);
      }
    },
    [base, markUnsaved]
  );

  const persistAnswerToServer = (questionId: string, selectedOption: string | null) => {
    answersRef.current = { ...answersRef.current, [questionId]: selectedOption };
    unsavedRef.current[questionId] = selectedOption;
    markUnsaved();
    void sendLatest(questionId);
  };

  // Resume sending what a previous page load could not save.
  useEffect(() => {
    if (phase !== "RUNNING") return;
    for (const id of Object.keys(unsavedRef.current)) void sendLatest(id);
  }, [phase, sendLatest]);

  // Coming back online: retry at once instead of waiting for the back-off.
  useEffect(() => {
    const retryAll = () => {
      wakeSavers();
      for (const id of Object.keys(unsavedRef.current)) void sendLatest(id);
    };
    window.addEventListener("online", retryAll);
    return () => window.removeEventListener("online", retryAll);
  }, [sendLatest]);

  // 7. Actions: Save & Next, Clear, Save & Mark, Mark & Next
  const currentQ = data?.questions[currentIndex];

  // Start the dwell clock for whichever question is on screen. Runs on first
  // paint, on every navigation, and after a resume-from-refresh — `enter`
  // commits the previous question's time and is a no-op if the id is unchanged
  // (e.g. a language toggle re-render), so no time is lost or double-counted.
  useEffect(() => {
    if (phase === "RUNNING" && currentQ?.id) dwellRef.current?.enter(currentQ.id);
  }, [phase, currentQ?.id]);

  const handleSelectOption = (optKey: string) => {
    if (!currentQ) return;
    setAnswers((prev) => ({ ...prev, [currentQ.id]: optKey }));
    persistAnswerToServer(currentQ.id, optKey);

    // Update state to ANSWERED if not marked
    setQuestionStates((prev) => {
      const currentSt = prev[currentQ.id];
      if (currentSt === "MARKED_FOR_REVIEW" || currentSt === "ANSWERED_AND_MARKED") {
        return { ...prev, [currentQ.id]: "ANSWERED_AND_MARKED" };
      }
      return { ...prev, [currentQ.id]: "ANSWERED" };
    });
  };

  const navigateToQuestion = (targetIdx: number) => {
    if (!data?.questions || targetIdx < 0 || targetIdx >= data.questions.length) return;

    // Mark current question as NOT_ANSWERED if visited and un-answered
    if (currentQ && (!answers[currentQ.id] || answers[currentQ.id] === null)) {
      setQuestionStates((prev) => {
        if (prev[currentQ.id] === "NOT_VISITED") {
          return { ...prev, [currentQ.id]: "NOT_ANSWERED" };
        }
        return prev;
      });
    }

    const targetQ = data.questions[targetIdx];
    if (!targetQ) return;
    setCurrentIndex(targetIdx);

    // Revert question language to default language
    setCurrentQuestionLang(defaultLanguage);

    // Sync active subject tab
    if (targetQ.subject) {
      setActiveSubject(targetQ.subject);
    }

    // Mark target question as visited / not-answered if first time
    setQuestionStates((prev) => {
      if (!prev[targetQ.id] || prev[targetQ.id] === "NOT_VISITED") {
        return { ...prev, [targetQ.id]: "NOT_ANSWERED" };
      }
      return prev;
    });
  };

  const handleSaveAndNext = () => {
    if (!currentQ) return;
    const ans = answers[currentQ.id];
    if (ans) {
      setQuestionStates((prev) => ({ ...prev, [currentQ.id]: "ANSWERED" }));
    } else {
      setQuestionStates((prev) => ({ ...prev, [currentQ.id]: "NOT_ANSWERED" }));
    }
    if (currentIndex < (data?.questions.length || 1) - 1) {
      navigateToQuestion(currentIndex + 1);
    }
  };

  const handleClearResponse = () => {
    if (!currentQ) return;
    setAnswers((prev) => ({ ...prev, [currentQ.id]: null }));
    setQuestionStates((prev) => ({ ...prev, [currentQ.id]: "NOT_ANSWERED" }));
    persistAnswerToServer(currentQ.id, null);
  };

  const handleSaveAndMarkForReview = () => {
    if (!currentQ) return;
    const ans = answers[currentQ.id];
    if (ans) {
      setQuestionStates((prev) => ({ ...prev, [currentQ.id]: "ANSWERED_AND_MARKED" }));
    } else {
      setQuestionStates((prev) => ({ ...prev, [currentQ.id]: "MARKED_FOR_REVIEW" }));
    }
  };

  const handleMarkForReviewAndNext = () => {
    if (!currentQ) return;
    const ans = answers[currentQ.id];
    if (ans) {
      setQuestionStates((prev) => ({ ...prev, [currentQ.id]: "ANSWERED_AND_MARKED" }));
    } else {
      setQuestionStates((prev) => ({ ...prev, [currentQ.id]: "MARKED_FOR_REVIEW" }));
    }
    if (currentIndex < (data?.questions.length || 1) - 1) {
      navigateToQuestion(currentIndex + 1);
    }
  };

  // 8. Submit Final Exam Attempt
  const handleFinalSubmit = async (auto = false) => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    try {
      // Give answers still on their way a moment to arrive.
      for (let i = 0; i < 20 && sendingRef.current.size > 0 && Object.keys(unsavedRef.current).length > 0; i++) await wait(250);
      // The submit carries every answer shown on this screen, so nothing the
      // student chose is lost even if a save above never got through.
      // Fold in the time still accruing on the current question, then send the
      // final per-question dwell so the last question is credited too.
      dwellRef.current?.commit();
      const timings = dwellRef.current?.snapshot() ?? {};
      const res = await fetch(`${base}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: answersRef.current, timings }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setSubmitError(json.error ?? "Failed to submit exam.");
        submittedRef.current = false;
        setSubmitting(false);
        return;
      }

      stopSavingRef.current = true;
      unsavedRef.current = {};
      clearProgress(data?.attempt?.id);
      toast.success(auto ? "Time expired. Test auto-submitted!" : "Test submitted successfully!");
      exitFullscreenSafe();
      try {
        (window.screen?.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.();
      } catch {
        // ignore
      }
      router.replace(resultUrl);
    } catch {
      setSubmitError("Network error while submitting. Please try again.");
      submittedRef.current = false;
      setSubmitting(false);
    }
  };

  // 9. Fullscreen Gatekeeper Transition from Instructions
  const handleProceedToFullscreenExam = async () => {
    try {
      await requestFullscreenSafe();
      void tryLockPortrait();
      setPhase("RUNNING");
    } catch {
      toast.error("Please allow fullscreen mode to start the exam.");
    }
  };

  // Color mapping helper for question palette buttons
  const getPaletteBtnClass = (qId: string, isCurrent: boolean) => {
    const st = questionStates[qId] || "NOT_VISITED";
    const base = "w-9 h-8 sm:w-10 sm:h-9 rounded-lg font-bold text-xs flex items-center justify-center transition shadow-sm ";

    if (isCurrent) {
      return base + "ring-2 ring-blue-600 ring-offset-2 " + getStatusColorClass(st);
    }
    return base + getStatusColorClass(st);
  };

  const getStatusColorClass = (st: QuestionState) => {
    switch (st) {
      case "ANSWERED":
        return "bg-[#22c55e] text-white hover:bg-emerald-600";
      case "ANSWERED_AND_MARKED":
        return "bg-[#9333ea] text-white border-2 border-[#22c55e] hover:bg-purple-700";
      case "MARKED_FOR_REVIEW":
        return "bg-[#9333ea] text-white hover:bg-purple-700";
      case "NOT_ANSWERED":
        return "bg-[#ef4444] text-white hover:bg-red-600";
      case "NOT_VISITED":
      default:
        return "bg-[#e2e8f0] dark:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 hover:bg-slate-300";
    }
  };

  if (loading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3">
        <span className="w-10 h-10 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-bold text-slate-500">Preparing live CBT examination room...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="max-w-lg mx-auto p-8 my-12 bg-white dark:bg-slate-900 rounded-3xl border border-red-200 dark:border-red-800 text-center space-y-4 shadow-xl">
        <span className="material-symbols-outlined text-4xl text-red-500">error</span>
        <h3 className="text-base font-black text-slate-900 dark:text-white">Unable to Enter Exam Room</h3>
        <p className="text-xs text-slate-500">{loadError}</p>
        <button
          type="button"
          onClick={() => router.replace("/tests")}
          className="px-6 py-2.5 rounded-2xl bg-blue-600 text-white font-bold text-xs"
        >
          Return to Test Portal
        </button>
      </div>
    );
  }

  // ==========================================
  // PHASE 1: Default Language Selection Modal
  // ==========================================
  if (phase === "LANGUAGE_MODAL") {
    return (
      <ExamLanguageModal
        onSelectLanguage={(lang) => {
          setDefaultLanguage(lang);
          setCurrentQuestionLang(lang);
          setPhase("INSTRUCTIONS");
        }}
      />
    );
  }

  // ==========================================
  // PHASE 2: Bilingual Instructions Page
  // ==========================================
  if (phase === "INSTRUCTIONS") {
    return (
      <div
        data-exam-runner="true"
        className="fixed inset-0 overflow-y-auto overscroll-contain touch-pan-y bg-slate-100 dark:bg-slate-950 p-4 sm:p-6 lg:p-8 z-50"
        style={{ WebkitOverflowScrolling: "touch" }}
      >
        <ExamInstructionsView
          testId={testId}
          testTitle={data?.test.title || "Test"}
          durationMin={data?.test.durationMin || 180}
          totalQuestions={data?.questions.length || 187}
          targetExam={data?.test.targetExam}
          defaultLanguage={defaultLanguage}
          onProceed={handleProceedToFullscreenExam}
        />
      </div>
    );
  }

  // ==========================================
  // PHASE 3: Actual High-Stakes NTA CBT Exam
  // ==========================================
  const rawStatement =
    currentQuestionLang === "hi"
      ? currentQ?.bodyHi?.trim()
        ? currentQ.bodyHi
        : currentQ?.body || ""
      : currentQ?.body?.trim()
        ? currentQ.body
        : currentQ?.bodyHi || "";

  const optionA =
    currentQuestionLang === "hi" && currentQ?.optionAHi ? currentQ.optionAHi : currentQ?.optionA;
  const optionB =
    currentQuestionLang === "hi" && currentQ?.optionBHi ? currentQ.optionBHi : currentQ?.optionB;
  const optionC =
    currentQuestionLang === "hi" && currentQ?.optionCHi ? currentQ.optionCHi : currentQ?.optionC;
  const optionD =
    currentQuestionLang === "hi" && currentQ?.optionDHi ? currentQ.optionDHi : currentQ?.optionD;

  const strippedStem = stripEmbeddedOptions(rawStatement, {
    A: optionA || "",
    B: optionB || "",
    C: optionC || "",
    D: optionD || "",
  }).cleanStem;
  const statement = strippedStem.trim() ? strippedStem : rawStatement.trim();

  const optionsObj: Record<string, string | null | undefined> = {
    A: optionA,
    B: optionB,
    C: optionC,
    D: optionD,
  };

  return (
    <div
      data-exam-runner="true"
      className="w-full min-h-screen overflow-x-clip bg-[#f8fafc] dark:bg-slate-950 text-slate-900 dark:text-white flex flex-col justify-between touch-pan-y"
      style={{ WebkitOverflowScrolling: "touch" }}
    >
      {/* 1. TOP HEADER (Matches Screenshot media_1788449327614.png) */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-2 sm:py-2.5 sticky top-0 z-40 shadow-sm">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          {/* Candidate Info */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 shrink-0 flex items-center justify-center">
              {data?.candidatePhoto ? (
                <img src={data.candidatePhoto} alt="Candidate" className="w-full h-full object-cover" />
              ) : (
                <span className="material-symbols-outlined text-xl sm:text-2xl text-slate-400">person</span>
              )}
            </div>

            <div className="text-[10px] sm:text-[11px] leading-tight space-y-0.5 min-w-0">
              <div className="truncate max-w-[170px] sm:max-w-none">
                <span className="text-slate-400">Candidate Name : </span>
                <span className="font-black text-slate-800 dark:text-slate-100">{data?.candidateName}</span>
              </div>
              <div className="hidden sm:block">
                <span className="text-slate-400">Exam Name : </span>
                <span className="font-bold text-slate-700 dark:text-slate-200">{data?.test.targetExam || "NEET"}</span>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span className="text-slate-400 hidden sm:inline">Test Name : </span>
                <span className="font-bold text-slate-700 dark:text-slate-200 truncate max-w-[140px] sm:max-w-none">{data?.test.title}</span>
                <span className="hidden sm:inline-block px-1.5 py-0.2 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-mono text-[10px] font-bold">
                  {formatClock(remainingSec)}
                </span>
                <span className="hidden sm:inline-block px-1 py-0.2 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 text-[10px] font-bold">
                  🔋 98%
                </span>
              </div>
            </div>
          </div>

          {/* Right Controls: Independent Language Toggle & Time Left */}
          <div className="flex items-center gap-2 sm:gap-3 ml-auto">
            {/* Language Switcher Popover Button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setCurrentQuestionLang((prev) => (prev === "en" ? "hi" : "en"))}
                className="px-2.5 sm:px-3.5 py-1.5 rounded-full bg-blue-600 hover:bg-blue-500 text-white text-[11px] sm:text-xs font-black transition flex items-center gap-1 sm:gap-1.5 shadow-sm whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-sm">translate</span>
                <span>{currentQuestionLang === "hi" ? "🌐 हिंदी ▾" : "🌐 English ▾"}</span>
              </button>
            </div>

            {/* Answers not yet confirmed by the server */}
            {unsavedCount > 0 && (
              <span
                className="hidden sm:inline-block px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px] font-bold"
                title="These answers are kept on this device and are being sent again. They are also sent when you submit."
              >
                Saving {unsavedCount} answer{unsavedCount === 1 ? "" : "s"}…
              </span>
            )}

            {/* Time Left Clock */}
            <div className="text-right shrink-0">
              <span className="text-[9px] sm:text-[10px] font-bold text-slate-400 block uppercase tracking-wider">
                Time Left
              </span>
              <span className="text-sm sm:text-lg font-black font-mono text-slate-900 dark:text-white tracking-wider">
                {formatClock(remainingSec)}
              </span>
            </div>

            {/* Mobile Palette Drawer Toggle Button */}
            <button
              type="button"
              onClick={() => setPaletteOpen((prev) => !prev)}
              aria-expanded={paletteOpen}
              aria-label="Toggle Question Palette"
              className="lg:hidden px-2.5 py-1.5 sm:p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs flex items-center gap-1 shrink-0"
            >
              <span className="material-symbols-outlined text-base">grid_view</span>
              <span>Palette</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Orientation & Security Status Strip (non-blocking, visible above controls) */}
      {((isMobileLandscape && !landscapeNoticeDismissed) || violationsCount > 0 || unsavedCount > 0) && (
        <div className="max-w-7xl mx-auto w-full px-3 sm:px-6 pt-2 space-y-1.5">
          {isMobileLandscape && !landscapeNoticeDismissed && (
            <div className="lg:hidden flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-[11px] font-semibold">
              <span>Portrait mode is recommended for the best exam view. Rotate your device upright.</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void tryLockPortrait()}
                  className="px-2 py-1 rounded-lg bg-amber-600 text-white text-[10px] font-bold"
                >
                  Portrait
                </button>
                <button
                  type="button"
                  onClick={() => setLandscapeNoticeDismissed(true)}
                  aria-label="Dismiss orientation notice"
                  className="px-1.5 py-1 text-amber-700 dark:text-amber-300 text-xs font-bold"
                >
                  ✕
                </button>
              </div>
            </div>
          )}
          {violationsCount > 0 && (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 text-[11px] font-bold">
              <span className="flex items-center gap-1.5">
                <span className="material-symbols-outlined text-sm">shield_alert</span>
                <span>Proctoring Notice: {violationsCount} security warning{violationsCount === 1 ? "" : "s"} logged</span>
              </span>
            </div>
          )}
          {unsavedCount > 0 && (
            <div className="sm:hidden px-3 py-1.5 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[11px] font-bold">
              Saving {unsavedCount} answer{unsavedCount === 1 ? "" : "s"}…
            </div>
          )}
        </div>
      )}

      {/* 2. MAIN EXAM BODY */}
      <main className="max-w-7xl mx-auto w-full p-3 sm:p-6 pb-8 sm:pb-20 flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
        {/* LEFT COLUMN: Question Display & Subject Tabs (8 Cols) — min-w-0 so a
            wide equation/table can never stretch the grid past the screen */}
        <div className="lg:col-span-8 space-y-4 min-w-0">
          {/* Question Counter & Subject Tabs */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span>Q{currentIndex + 1}/{data?.questions.length || 180}</span>
            </div>

            {/* Subject Tabs (Biology 97, Chemistry 45, Physics 45) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
              {subjectsList.map((sub) => {
                const isActive = activeSubject === sub.subject;
                return (
                  <button
                    key={sub.subject}
                    type="button"
                    onClick={() => {
                      setActiveSubject(sub.subject);
                      navigateToQuestion(sub.firstIndex);
                    }}
                    className={`px-4 py-2 rounded-full text-xs font-black transition whitespace-nowrap flex items-center gap-1.5 ${
                      isActive
                        ? "bg-blue-600 text-white shadow-md shadow-blue-500/20"
                        : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-blue-300"
                    }`}
                  >
                    <span>{sub.subject}</span>
                    <span className={`text-[10px] ${isActive ? "text-blue-200" : "text-slate-400"}`}>
                      ({sub.count})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Question Card */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-8 border border-slate-200 dark:border-slate-800 shadow-sm space-y-5 sm:space-y-6 min-h-[240px] sm:min-h-[380px] min-w-0">
            {/* Statement */}
            <div className="space-y-2 min-w-0">
              <FormulaText
                text={statement || "No statement available."}
                className="text-sm sm:text-base font-normal text-slate-900 dark:text-white leading-relaxed block"
              />

              {/* CamDraw Universal Vector Structure */}
              {currentQ?.camDrawData && (
                <div className="p-2.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex justify-center my-3 w-full max-w-full overflow-x-auto">
                  <CamDrawRenderer
                    document={currentQ.camDrawData}
                    theme="light"
                    maxWidth={550}
                    className="w-full max-w-full"
                  />
                </div>
              )}

              {/* Student-Facing Question Diagram (if genuine diagram and no CamDraw vector; reference crops are never shown) */}
              {!currentQ?.camDrawData && currentQ?.imageUrl && !isReferenceImageUrl(currentQ.imageUrl) && (
                <div className="flex justify-center my-3 p-2 bg-white dark:bg-slate-950/40 rounded-2xl border border-slate-200 dark:border-slate-800">
                  <img
                    src={currentQ.imageUrl}
                    alt="Question Diagram"
                    className="max-h-64 max-w-full object-contain rounded-xl"
                  />
                </div>
              )}
            </div>

            {/* Options List */}
            <div className="space-y-2.5 sm:space-y-3 pt-1 sm:pt-2">
              {OPTION_KEYS.map((key) => {
                const optVal = optionsObj[key];
                if (!optVal && optVal !== "") return null;
                const isSelected = answers[currentQ?.id || ""] === key;

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSelectOption(key)}
                    className={`w-full p-3 sm:p-4 rounded-2xl border text-left transition flex items-start gap-3 sm:gap-3.5 group ${
                      isSelected
                        ? "bg-blue-50/80 dark:bg-blue-950/40 border-blue-500 ring-2 ring-blue-500/20 shadow-sm"
                        : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80 hover:border-slate-300"
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-xl flex items-center justify-center font-mono font-bold text-xs shrink-0 transition ${
                        isSelected
                          ? "bg-blue-600 text-white shadow-sm"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 group-hover:bg-slate-200"
                      }`}
                    >
                      {key}
                    </span>
                    <div className="flex-1 min-w-0">
                      <FormulaText
                        text={optVal || ""}
                        className="text-xs sm:text-sm font-medium text-slate-900 dark:text-white block"
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Action Buttons Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 pt-1 sm:pt-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Save & Next (Green) */}
              <button
                type="button"
                onClick={handleSaveAndNext}
                className="px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-[#047857] hover:bg-[#065f46] text-white font-bold text-xs shadow transition active:scale-95"
              >
                Save &amp; Next
              </button>

              {/* Clear (White outline) */}
              <button
                type="button"
                onClick={handleClearResponse}
                className="px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs transition active:scale-95"
              >
                Clear
              </button>

              {/* Save & Mark for Review (Orange) */}
              <button
                type="button"
                onClick={handleSaveAndMarkForReview}
                className="px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-[#d97706] hover:bg-[#b45309] text-white font-bold text-xs shadow transition active:scale-95"
              >
                Save &amp; Mark for Review
              </button>

              {/* Mark for Review & Next (Dark Blue) */}
              <button
                type="button"
                onClick={handleMarkForReviewAndNext}
                className="px-3.5 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-[#0369a1] hover:bg-[#075985] text-white font-bold text-xs shadow transition active:scale-95"
              >
                Mark for Review &amp; Next
              </button>
            </div>

            {/* Navigation & Submit */}
            <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => navigateToQuestion(currentIndex - 1)}
                  className="px-3 py-2 sm:px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 disabled:opacity-40"
                >
                  &lt;&lt; Back
                </button>

                <button
                  type="button"
                  disabled={currentIndex === (data?.questions.length || 1) - 1}
                  onClick={() => navigateToQuestion(currentIndex + 1)}
                  className="px-3 py-2 sm:px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 disabled:opacity-40"
                >
                  Next &gt;&gt;
                </button>
              </div>

              {/* Submit (Dark Red) */}
              <button
                type="button"
                onClick={() => setConfirmingSubmit(true)}
                className="px-5 py-2 sm:px-6 sm:py-2.5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white font-black text-xs shadow-md shadow-red-700/20 transition active:scale-95"
              >
                Submit
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Palette Backdrop */}
        {paletteOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
            onClick={() => setPaletteOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* RIGHT COLUMN (Desktop) / SLIDE-OVER DRAWER (Mobile): Question Palette */}
        <div
          className={`min-w-0 space-y-4 ${
            paletteOpen
              ? "fixed inset-y-0 right-0 z-50 w-[88vw] max-w-sm bg-[#f8fafc] dark:bg-slate-950 p-4 overflow-y-auto overscroll-contain shadow-2xl border-l border-slate-200 dark:border-slate-800 lg:static lg:inset-auto lg:z-auto lg:w-auto lg:max-w-none lg:bg-transparent lg:dark:bg-transparent lg:p-0 lg:overflow-visible lg:shadow-none lg:border-0 lg:col-span-4 lg:block"
              : "hidden lg:block lg:col-span-4"
          }`}
        >
          {/* Mobile Drawer Header */}
          <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800 lg:hidden">
            <h3 className="text-sm font-black text-slate-900 dark:text-white">Question Palette</h3>
            <button
              type="button"
              onClick={() => setPaletteOpen(false)}
              aria-label="Close Question Palette"
              className="px-2.5 py-1 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold"
            >
              ✕ Close
            </button>
          </div>

          {/* Status Summary Box */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <div className="grid grid-cols-2 gap-2.5 text-[11px] font-bold">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-[#e2e8f0] dark:bg-slate-700 border border-slate-300 flex items-center justify-center font-bold text-[10px] shrink-0">
                  {paletteCounts.notVisited}
                </span>
                <span className="text-slate-500">Not Visited</span>
              </div>

              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-[#ef4444] text-white flex items-center justify-center font-bold text-[10px] shrink-0">
                  {paletteCounts.notAnswered}
                </span>
                <span className="text-slate-500">Not Answered</span>
              </div>

              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-[#22c55e] text-white flex items-center justify-center font-bold text-[10px] shrink-0">
                  {paletteCounts.answered}
                </span>
                <span className="text-slate-500">Answered</span>
              </div>

              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-[#9333ea] text-white flex items-center justify-center font-bold text-[10px] shrink-0">
                  {paletteCounts.marked}
                </span>
                <span className="text-slate-500">Marked for Review</span>
              </div>

              <div className="flex items-center gap-2 col-span-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                <span className="w-5 h-5 rounded-md bg-[#9333ea] border-2 border-[#22c55e] text-white flex items-center justify-center font-bold text-[10px] shrink-0">
                  {paletteCounts.answeredMarked}
                </span>
                <span className="text-slate-500">Answered &amp; Marked (considered for evaluation)</span>
              </div>
            </div>
          </div>

          {/* Question Grid for Active Subject */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <h4 className="text-xs font-black text-slate-800 dark:text-slate-200">
              Question Palette — {activeSubject}
            </h4>

            <div className="grid grid-cols-5 gap-2 max-h-[52vh] lg:max-h-[420px] overflow-y-auto pr-1">
              {activeSubjectQuestions.map((q) => {
                const isCurrent = q.globalIdx === currentIndex;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      navigateToQuestion(q.globalIdx);
                      setPaletteOpen(false);
                    }}
                    className={getPaletteBtnClass(q.id, isCurrent)}
                  >
                    {String(q.globalIdx + 1).padStart(2, "0")}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </main>

      {/* 4. FULLSCREEN EXIT WARNING MODAL */}
      {fullscreenWarning && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 max-w-md w-full text-center space-y-5 shadow-2xl border border-red-300 dark:border-red-900 animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 rounded-3xl bg-red-100 dark:bg-red-950 text-red-600 mx-auto flex items-center justify-center shadow-lg shadow-red-500/10">
              <span className="material-symbols-outlined text-3xl">warning</span>
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-black text-slate-900 dark:text-white">
                You&apos;ve left fullscreen mode
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                The exam must stay in fullscreen. This has been logged as a warning. Click below to continue.
              </p>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await requestFullscreenSafe();
                    void tryLockPortrait();
                  } catch {
                    // ignore
                  } finally {
                    setFullscreenWarning(false);
                  }
                }}
                className="w-full py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-black text-xs shadow-lg shadow-blue-500/20 transition cursor-pointer"
              >
                Return to Fullscreen
              </button>
              <button
                type="button"
                onClick={() => setFullscreenWarning(false)}
                className="w-full py-2.5 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 text-xs font-bold transition cursor-pointer"
              >
                Continue Exam
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. SUBMIT CONFIRMATION MODAL */}
      {confirmingSubmit && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 max-w-lg w-full space-y-6 shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="text-center space-y-1">
              <h3 className="text-lg font-black text-slate-900 dark:text-white">
                Are you sure you want to submit the test?
              </h3>
              <p className="text-xs text-slate-500">
                Review your question attempt summary before final submission.
              </p>
            </div>

            {/* Attempt Summary Grid */}
            <div className="grid grid-cols-2 gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs font-bold">
              <div className="flex justify-between items-center p-2 rounded-xl bg-white dark:bg-slate-900">
                <span className="text-slate-500">Total Questions</span>
                <span className="text-slate-900 dark:text-white">{data?.questions.length}</span>
              </div>
              <div className="flex justify-between items-center p-2 rounded-xl bg-white dark:bg-slate-900">
                <span className="text-emerald-600">Answered</span>
                <span className="text-emerald-600 font-black">{paletteCounts.answered}</span>
              </div>
              <div className="flex justify-between items-center p-2 rounded-xl bg-white dark:bg-slate-900">
                <span className="text-red-500">Not Answered</span>
                <span className="text-red-500 font-black">{paletteCounts.notAnswered}</span>
              </div>
              <div className="flex justify-between items-center p-2 rounded-xl bg-white dark:bg-slate-900">
                <span className="text-purple-600">Marked for Review</span>
                <span className="text-purple-600 font-black">{paletteCounts.marked + paletteCounts.answeredMarked}</span>
              </div>
            </div>

            {submitError && (
              <p className="text-xs text-red-500 font-bold text-center">{submitError}</p>
            )}

            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmingSubmit(false)}
                className="px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100"
              >
                Cancel &amp; Resume
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFinalSubmit(false)}
                className="px-6 py-2.5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white font-black text-xs shadow-lg shadow-red-700/20 transition disabled:opacity-50"
              >
                {submitting ? "Submitting..." : "Submit Test"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
