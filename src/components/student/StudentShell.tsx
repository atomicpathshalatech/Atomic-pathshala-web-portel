"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoutButton } from "@/components/student/LogoutButton";
import { GoalSelectionModal } from "@/components/student/GoalSelectionModal";
import { NotificationBell } from "@/components/student/NotificationBell";
import { NotificationPopupLayer } from "@/components/common/NotificationPopupLayer";
import { EnablePushPrompt } from "@/components/common/EnablePushPrompt";
import { RateAppPrompt } from "@/components/student/RateAppPrompt";
import { GlobalSearchBar } from "@/components/search/GlobalSearchBar";
import { BackButton } from "@/components/layout/BackButton";
import { IosSwipeBack } from "@/components/layout/IosSwipeBack";
import { isRootRoute } from "@/lib/navigation/hierarchy";
import { StudentUpcomingTestBanner } from "@/components/student/StudentUpcomingTestBanner";
import { DownloadAppsModal } from "@/components/common/DownloadAppsModal";
import { PortalSwitch } from "@/components/common/PortalSwitch";
import { useIsNativeApp } from "@/lib/platform/use-native-app";
import { FloatingMiniPlayer } from "@/components/video-player/FloatingMiniPlayer";

export type StudentNavItem = {
  href: string;
  label: string;
  icon: string;
};

// Sidebar items for Student Learning Hub
const SIDEBAR_ITEMS: StudentNavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "space_dashboard" },
  { href: "/attendance", label: "Attendance", icon: "calendar_today" },
  { href: "/courses", label: "My Batches", icon: "school" },
  { href: "/messages", label: "Messages & Inbox", icon: "forum" },
  { href: "/practice/ncert", label: "NCERT Practice", icon: "menu_book" },
  { href: "/practice/board-exam", label: "Board Exam Papers", icon: "description" },
  { href: "/store", label: "Store", icon: "storefront" },
  { href: "/tests", label: "My Test", icon: "assignment_turned_in" },
  { href: "/dpp", label: "My DPP", icon: "fact_check" },
  { href: "/schedule", label: "My Schedule", icon: "calendar_month" },
  { href: "/guru", label: "AI Doubt Solver", icon: "psychology_alt" },
  { href: "/book-session", label: "Book a Session", icon: "event_available" },
  { href: "/predictor", label: "Rank Predictor", icon: "insights" },
  { href: "/downloads", label: "Downloads", icon: "download_for_offline" },
  { href: "/subscription/billing", label: "Payments & Receipts", icon: "receipt_long" },
];

// Bottom dock — 5 tap targets total (4 links + the Menu trigger). Kept
// deliberately short; DPP / doubts / study material live in Quick Access
// on the home screen and in the drawer.
const DOCK_ITEMS: StudentNavItem[] = [
  { href: "/dashboard", label: "Home", icon: "home" },
  { href: "/courses", label: "Batches", icon: "school" },
  { href: "/schedule", label: "My Schedule", icon: "calendar_month" },
  { href: "/tests", label: "Tests", icon: "assignment_turned_in" },
  { href: "/store", label: "Store", icon: "storefront" },
  { href: "/downloads", label: "Downloads", icon: "download_for_offline" },
];

function isActive(pathname: string, href: string) {
  return pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));
}

function AccountMenu({
  studentName,
  studentIdCode,
  onOpenDownloadApp,
}: {
  studentName: string;
  studentIdCode: string;
  onOpenDownloadApp: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Must be called unconditionally at the top level — NOT inside the
  // `{open && (...)}` dropdown JSX below. useIsNativeApp() is a hook
  // (useState + useEffect); calling it only when the menu is open made the
  // hook count jump from 3 to 5 on open, which is React error #310
  // ("rendered more hooks than during the previous render") and crashed the
  // whole page the moment a student opened their profile/account menu.
  const isNative = useIsNativeApp();
  const initial = studentName.trim().charAt(0).toUpperCase() || "A";

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 cursor-pointer group focus:outline-none"
        title={studentName}
      >
        <div className="w-10 h-10 rounded-full bg-blue-50 border border-blue-100 dark:bg-blue-950/60 dark:border-blue-800 flex items-center justify-center text-blue-600 dark:text-blue-400 font-bold text-base shadow-xs group-hover:ring-2 group-hover:ring-blue-300/60 transition-all">
          {initial}
        </div>
        <svg
          className="w-4 h-4 text-slate-400 group-hover:text-slate-600 transition-colors ml-0.5"
          fill="currentColor"
          viewBox="0 0 20 20"
        >
          <path
            clipRule="evenodd"
            d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
            fillRule="evenodd"
          />
        </svg>
      </button>

      {open && (
        <div className="absolute right-0 top-12 w-64 bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200/80 dark:border-slate-800 py-2 z-50 animate-in fade-in duration-150">
          <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800 mb-1">
            <p className="font-bold text-sm text-slate-900 dark:text-white truncate">{studentName}</p>
            <p className="text-xs text-slate-400 font-mono truncate">{studentIdCode}</p>
          </div>
          <Link
            href="/id-card"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-blue-500">badge</span>
            Profile &amp; ID Card
          </Link>
          <Link
            href="/messages"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-indigo-500">forum</span>
            Messages &amp; Inbox
          </Link>
          <Link
            href="/practice/ncert"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-teal-600">menu_book</span>
            NCERT Question Practice
          </Link>
          <Link
            href="/leaderboard"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-amber-500">leaderboard</span>
            Leaderboard
          </Link>
          <Link
            href="/notifications"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-blue-500">notifications</span>
            Notifications
          </Link>
          <Link
            href="/bookmarks"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-rose-500">bookmark</span>
            My Bookmarks
          </Link>
          <Link
            href="/settings"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-slate-500">settings</span>
            Settings
          </Link>
          <Link
            href="/guru"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-blue-500">psychology</span>
            Atomic Guru AI
          </Link>
          <Link
            href="/predictor"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-cyan-500">insights</span>
            NEET 2026 Rank Predictor
          </Link>
          {!isNative && (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenDownloadApp();
            }}
            className="flex w-full items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-sky-600">install_mobile</span>
            Download App
          </button>
          )}
          <Link
            href="/"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 transition"
          >
            <span className="material-symbols-outlined text-lg text-emerald-500">public</span>
            Website Homepage
          </Link>
          <div className="border-t border-slate-100 dark:border-slate-800 mt-1 pt-1 px-4">
            <LogoutButton />
          </div>
        </div>
      )}
    </div>
  );
}

export function StudentShell({
  studentName,
  studentIdCode,
  targetExam,
  currentStreakDays,
  hasActiveSubscription,
  teamPreview = false,
  children,
}: {
  studentName: string;
  studentIdCode: string;
  targetExam: string;
  currentStreakDays: number;
  hasActiveSubscription: boolean;
  /** A team member viewing the student portal through the Team ⇄ Student switch. */
  teamPreview?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isExamAttempt = pathname?.includes("/attempt");
  const isLiveClass = pathname?.startsWith("/live-class");
  // The recorded-class player owns the whole screen (same layout on every
  // device) instead of sitting boxed inside the portal chrome.
  const isRecordedPlayer = pathname?.startsWith("/watch");
  const [activeGoal, setActiveGoal] = useState<string>(targetExam || "NEET");
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [downloadAppOpen, setDownloadAppOpen] = useState(false);
  // No Store in the Android app (Google Play billing policy).
  const nativeApp = useIsNativeApp();
  const sidebarItems = nativeApp ? SIDEBAR_ITEMS.filter((i) => i.href !== "/store") : SIDEBAR_ITEMS;
  // Native app: Store is hidden (app-store policy), so Downloads takes its dock
  // slot — offline saving matters most on the phone app. Web: keep Store in the
  // dock and surface Downloads from the side menu, so neither bar overflows.
  const dockItems = nativeApp
    ? DOCK_ITEMS.filter((i) => i.href !== "/store")
    : DOCK_ITEMS.filter((i) => i.href !== "/downloads");

  useEffect(() => {
    if (targetExam) setActiveGoal(targetExam);
  }, [targetExam]);

  // Close sidebar on ESC key
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setSidebarOpen(false);
    }
    if (sidebarOpen) {
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }
  }, [sidebarOpen]);

  // Auto close sidebar on route change
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  // Sync app-open attendance once per IST day / foreground resume
  useEffect(() => {
    const getISTDay = () =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());

    const syncAppOpen = () => {
      try {
        const today = getISTDay();
        const key = "ap_attendance_synced_day";
        if (sessionStorage.getItem(key) === today) return;
        sessionStorage.setItem(key, today);
        fetch("/api/student/attendance/app-open", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ newSession: true }),
          keepalive: true,
        }).catch(() => {
          sessionStorage.removeItem(key);
        });
      } catch {
        // ignore storage errors
      }
    };

    syncAppOpen();
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncAppOpen();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  if (isExamAttempt || isLiveClass || isRecordedPlayer) {
    return (
      <div
        className={`fixed inset-0 overflow-y-auto overscroll-contain pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] ${
          isRecordedPlayer ? "bg-black" : "bg-[#0b0d14]"
        }`}
      >
        {children}
      </div>
    );
  }

  return (
    <div className="min-h-screen-safe bg-white text-slate-800 flex flex-col selection:bg-blue-100 selection:text-blue-900 font-sans antialiased">
      <IosSwipeBack />
      {/* BEGIN: MainHeader */}
      <header className="sticky top-0 z-header w-full bg-white/90 backdrop-blur-xl border-b border-slate-200/80 shadow-2xs transition-all pt-[env(safe-area-inset-top)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-[var(--header-h)] flex items-center justify-between gap-2">
          {/* Left: 3-Lines Hamburger Menu + Brand & Goal Selector */}
          <div className="flex items-center gap-2 sm:gap-3.5 min-w-0">
            {/* 3-Lines Hamburger Pop-up Trigger Button */}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="flex items-center justify-center w-10 h-10 rounded-xl bg-slate-50 hover:bg-orange-50 border border-slate-200/80 hover:border-orange-300 text-slate-700 hover:text-orange-600 transition-all shadow-2xs active:scale-95 focus:outline-none cursor-pointer group"
              aria-label="Toggle Navigation Menu"
              title={sidebarOpen ? "Close Menu" : "Open Menu"}
            >
              <span className="material-symbols-outlined text-[22px] group-hover:scale-105 transition-transform">
                {sidebarOpen ? "close" : "menu"}
              </span>
            </button>

            {/* Logo Mark Card */}
            <Link
              href="/dashboard"
              aria-label="Home"
              className="group relative flex items-center justify-center w-10 h-10 rounded-xl bg-white border border-slate-200/80 shadow-2xs hover:shadow-xs transition-all duration-200 p-1"
            >
              <img
                src="/brand/logo.png"
                alt="Atomic Pathshala Logo"
                className="w-full h-full object-contain transition-transform group-hover:scale-105 duration-200"
              />
            </Link>

            {/* Subtle Vertical Separator */}
            <div aria-hidden="true" className="h-7 w-[1px] bg-slate-200 rounded-full" />

            {/* Current Goal Dropdown Button */}
            <div className="flex flex-col justify-center min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 leading-none mb-0.5">
                Current goal
              </span>
              <button
                type="button"
                onClick={() => setGoalModalOpen(true)}
                className="group flex items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50 rounded min-w-0"
              >
                <span className="text-sm sm:text-lg font-extrabold text-slate-900 tracking-tight group-hover:text-orange-600 transition-colors truncate max-w-[92px] sm:max-w-none">
                  {activeGoal}
                </span>
                <svg
                  className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-600 transition-transform duration-200 group-hover:translate-y-0.5"
                  fill="currentColor"
                  viewBox="0 0 20 20"
                >
                  <path
                    clipRule="evenodd"
                    d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
                    fillRule="evenodd"
                  />
                </svg>
              </button>
            </div>
          </div>

          {/* Center: Global Search (desktop) */}
          <div className="hidden lg:flex flex-1 justify-center px-6">
            <GlobalSearchBar />
          </div>

          {/* Right: Search (mobile) · Notifications · Profile — compact,
              premium. Streak moved into the home Progress card; wallet
              lives in the drawer / Subscription page. */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="lg:hidden">
              <GlobalSearchBar compact />
            </div>
            {teamPreview && <PortalSwitch current="student" />}
            <NotificationBell />
            <AccountMenu studentName={studentName} studentIdCode={studentIdCode} onOpenDownloadApp={() => setDownloadAppOpen(true)} />
          </div>
        </div>
      </header>

      {/* POP-UP SIDEBAR DRAWER (Animated 3-Lines Pop-up Overlay for Website, App, Mobile & Tablet) */}
      {/* POP-UP / SLIDE-IN SIDEBAR DRAWER (Smooth inside/outside toggle) */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex animate-in fade-in duration-150">
          {/* Backdrop Blur Overlay */}
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs transition-opacity"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />

          {/* Sliding Drawer Body */}
          <aside className="relative w-80 max-w-[85vw] bg-primary text-white h-full shadow-2xl border-r border-black/10 flex flex-col justify-between z-10 animate-in slide-in-from-left duration-200 overflow-y-auto pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
            {/* Drawer Header */}
            <div>
              <div className="p-4 border-b border-white/15 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-white border border-white/25 shadow-2xs overflow-hidden p-1">
                    <img
                      src="/brand/logo.png"
                      alt="Atomic Pathshala Logo"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div>
                    <h2 className="text-sm font-extrabold text-white tracking-tight">
                      Atomic Pathshala
                    </h2>
                    <p className="text-[10px] text-white/60 font-medium">Student Learning Portal</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors focus:outline-none cursor-pointer"
                  aria-label="Close Sidebar"
                >
                  <span className="material-symbols-outlined text-xl">close</span>
                </button>
              </div>

              {/* Student Profile Card inside Drawer */}
              <div className="p-3.5 pb-2">
                <div className="bg-white/10 border border-white/15 rounded-xl p-3 flex items-center gap-2.5 shadow-2xs">
                  <div className="w-9 h-9 rounded-full bg-white/15 text-white font-black text-sm flex items-center justify-center shrink-0 border border-white/25">
                    {studentName.charAt(0).toUpperCase() || "A"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-white truncate">{studentName}</p>
                    <p className="text-[10px] text-white/60 font-mono truncate">{studentIdCode}</p>
                  </div>
                  {/* the single orange brand accent kept in the student nav */}
                  <span className="text-[10px] font-bold text-white bg-atomic-orange px-2 py-0.5 rounded-md shrink-0">
                    {activeGoal}
                  </span>
                </div>
              </div>

              {/* Main Navigation Items */}
              <div className="p-3 pt-1 space-y-1">
                <div className="px-3 pb-1 text-[10px] font-bold text-white/50 uppercase tracking-wider font-mono">
                  Learning Hub
                </div>
                <nav className="space-y-1">
                  {sidebarItems.map((item) => {
                    const active = isActive(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setSidebarOpen(false)}
                        className={`relative flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
                          active
                            ? "bg-white/[0.16] text-white before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1 before:rounded-full before:bg-white"
                            : "text-white/85 hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </nav>

                {/* Additional Student Features & Utilities */}
                <div className="pt-3 mt-3 border-t border-white/15 space-y-1">
                  <div className="px-3 pb-1 text-[10px] font-bold text-white/50 uppercase tracking-wider font-mono">
                    Utilities &amp; Tools
                  </div>
                  <Link
                    href="/id-card"
                    onClick={() => setSidebarOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white/85 hover:bg-white/10 hover:text-white transition"
                  >
                    <span className="material-symbols-outlined text-[18px] text-white/70">badge</span>
                    <span>Profile &amp; ID Card</span>
                  </Link>
                  <Link
                    href="/practice/board-exam"
                    onClick={() => setSidebarOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-sky-300 hover:bg-white/10 hover:text-white transition"
                  >
                    <span className="material-symbols-outlined text-[18px] text-sky-400">description</span>
                    <span>Board Exam Papers</span>
                  </Link>
                  <Link
                    href="/practice/ncert"
                    onClick={() => setSidebarOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-emerald-300 hover:bg-white/10 hover:text-white transition"
                  >
                    <span className="material-symbols-outlined text-[18px] text-emerald-400">menu_book</span>
                    <span>NCERT Question Practice</span>
                  </Link>
                  <Link
                    href="/leaderboard"
                    onClick={() => setSidebarOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white/85 hover:bg-white/10 hover:text-white transition"
                  >
                    <span className="material-symbols-outlined text-[18px] text-white/70">leaderboard</span>
                    <span>Leaderboard</span>
                  </Link>
                  <Link
                    href="/settings"
                    onClick={() => setSidebarOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white/85 hover:bg-white/10 hover:text-white transition"
                  >
                    <span className="material-symbols-outlined text-[18px] text-white/70">settings</span>
                    <span>Settings</span>
                  </Link>
                  {!nativeApp && (
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarOpen(false);
                      setDownloadAppOpen(true);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white/85 hover:bg-white/10 hover:text-white transition"
                  >
                    <span className="material-symbols-outlined text-[18px] text-white/70">install_mobile</span>
                    <span>Install App (iPhone / Android / PC)</span>
                  </button>
                  )}
                </div>
              </div>
            </div>

            {/* Drawer Bottom Footer (Logout) */}
            <div className="p-3 border-t border-white/15 bg-primary [&_button]:!text-white/80 [&_button:hover]:!text-white">
              <LogoutButton />
            </div>
          </aside>
        </div>
      )}

      {/* Main Layout Container (Clean Pure White Full-Width Space) */}
      <div className="flex-1 flex flex-col relative w-full bg-white">
        {/* Quick Horizontal Sub-Navigation Bar for Desktop / Laptops */}
        <div className="hidden lg:block bg-white border-b border-slate-200/80 px-4 sm:px-6 lg:px-8 py-2">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
            <nav className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {sidebarItems.map((item) => {
                const active = isActive(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                      active
                        ? "bg-orange-500 text-white shadow-2xs"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[18px]">{item.icon}</span>
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            {/* Quick Pop-up / Slide-in Sidebar Button */}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-orange-600 bg-slate-50 hover:bg-orange-50 px-3 py-1.5 rounded-lg border border-slate-200/80 hover:border-orange-200 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">{sidebarOpen ? "close" : "menu"}</span>
              <span>Menu</span>
            </button>
          </div>
        </div>

        {/* Content Area (Pure White Background) */}
        <main className="flex-1 pb-[calc(5.75rem+env(safe-area-inset-bottom))] lg:pb-12 w-full bg-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5">
            {/* One Back control for every nested student page, rendered by
                the shell rather than repeated in ~30 page files. Hidden on
                the roots the student can always reach from the bottom dock
                (dashboard, courses, schedule, ...), where there is nothing
                above to go back to. Fullscreen routes (exam attempt, live
                class) never reach here - they return early above and own
                their exit affordance. */}
            {!isRootRoute(pathname) && (
              <div className="mb-3">
                <BackButton />
              </div>
            )}
            <EnablePushPrompt />
            {pathname === "/dashboard" && <StudentUpcomingTestBanner />}
            {children}
          </div>
        </main>
      </div>

      {/* The upgrade prompt is no longer a fixed banner stacked on the dock —
          it renders inline in the page (see <PromoCard/> on the home). */}

      {/* Mobile & Tablet Bottom Tab Bar (iOS-style frosted glass + safe area) */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-header pointer-events-auto bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border-t border-slate-200/80 dark:border-slate-800 pb-[env(safe-area-inset-bottom)]">
        <nav
          id="bottom-dock-nav"
          aria-label="Primary navigation"
          className="max-w-lg mx-auto px-2 py-1 flex items-center justify-around gap-1"
        >
          {dockItems.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`dock-item relative rounded-xl px-2 py-1.5 min-h-[48px] flex flex-col items-center justify-center gap-0.5 group select-none flex-1 text-center transition-all duration-150 ease-out active:scale-95 ${
                  active
                    ? "active text-primary dark:text-blue-400 font-bold"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0.5 h-0.5 w-6 rounded-full bg-primary dark:bg-blue-400"
                  />
                )}
                <span className="material-symbols-outlined text-[22px] leading-none">
                  {item.icon}
                </span>
                <span className="text-[10px] font-semibold leading-none tracking-tight">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Goal Selection Modal */}
      <GoalSelectionModal
        currentGoal={activeGoal}
        isOpen={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        onGoalChanged={(newGoal) => setActiveGoal(newGoal)}
      />

      {/* Global In-App Notification Pop-up Queue */}
      <NotificationPopupLayer />
      <RateAppPrompt />

      <FloatingMiniPlayer />
      <DownloadAppsModal isOpen={downloadAppOpen} onClose={() => setDownloadAppOpen(false)} />
    </div>
  );
}
