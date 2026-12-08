export type ScreenProtectionSectionKey =
  | "liveClasses"
  | "recordedClasses"
  | "videoPlayback"
  | "pdfNotesViewer"
  | "testPortal"
  | "pyqSection"
  | "questionPracticeZone"
  | "doubtSection"
  | "dppSection"
  | "courseContent";

export type ScreenProtectionPolicy = Record<ScreenProtectionSectionKey, boolean>;

export const DEFAULT_SCREEN_PROTECTION_POLICY: ScreenProtectionPolicy = {
  liveClasses: false,
  recordedClasses: false,
  videoPlayback: false,
  pdfNotesViewer: false,
  testPortal: false,
  pyqSection: false,
  questionPracticeZone: false,
  doubtSection: false,
  dppSection: false,
  courseContent: false,
};

export interface ScreenProtectionSectionMeta {
  key: ScreenProtectionSectionKey;
  label: string;
  description: string;
  routesSummary: string;
}

export const SCREEN_PROTECTION_SECTIONS: ScreenProtectionSectionMeta[] = [
  {
    key: "liveClasses",
    label: "Live Classes",
    description: "Live classroom sessions, live video streams, and live class schedules.",
    routesSummary: "/live-class, /live, /classroom, /class",
  },
  {
    key: "recordedClasses",
    label: "Recorded Classes",
    description: "Recorded lecture pages and course chapter lecture players.",
    routesSummary: "/recorded-lectures/*, /courses/.../lectures/*",
  },
  {
    key: "videoPlayback",
    label: "Video Playback",
    description: "Dedicated video watch screens, embedded players, and floating mini-player.",
    routesSummary: "/watch/*, inline & fullscreen video players",
  },
  {
    key: "pdfNotesViewer",
    label: "PDF / Notes Viewer",
    description: "Study material, PDF viewer modals, custom PDF reader, and downloads.",
    routesSummary: "/study-material, /downloads, PDF viewer modals",
  },
  {
    key: "testPortal",
    label: "Test Portal",
    description: "Test listings, live test attempt screens, and test result analysis.",
    routesSummary: "/tests, /tests/*/attempt, /tests/*/result",
  },
  {
    key: "pyqSection",
    label: "PYQ Section",
    description: "Previous Year Questions practice and exam-wise PYQ archives.",
    routesSummary: "/practice/pyq, /pyq/*",
  },
  {
    key: "questionPracticeZone",
    label: "Question Practice Zone",
    description: "Practice quiz mode, NCERT practice, board exam practice, exercises, and mistakes.",
    routesSummary: "/practice, /practice/ncert, /practice/board-exam, /practice/exercises, /mistakes",
  },
  {
    key: "doubtSection",
    label: "Doubt Section",
    description: "Student doubts portal and Atomic Guru AI doubt solver.",
    routesSummary: "/doubts/*, /guru/*",
  },
  {
    key: "dppSection",
    label: "DPP Portal (Independent Module)",
    description: "Daily Practice Problems portal and DPP attempt screens.",
    routesSummary: "/dpp, /dpp/*/attempt",
  },
  {
    key: "courseContent",
    label: "Course & Batch Content (Independent Module)",
    description: "Enrolled batch subjects and chapter content screens.",
    routesSummary: "/courses/[batchId]/*",
  },
];

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Maps a Next.js pathname to the corresponding independent protection section(s).
 * Returns null for unprotected/general app routes (e.g., /dashboard, /store, /profile, /team).
 */
export function getProtectionSectionsForPath(rawPathname: string | null | undefined): ScreenProtectionSectionKey[] {
  if (!rawPathname) return [];
  const pathname = (rawPathname.split("?")[0] ?? "").split("#")[0] || "/";

  // Admin / team / auth / public marketing pages (except /pyq) are never protected by student section flags
  if (
    matchesPrefix(pathname, "/team") ||
    matchesPrefix(pathname, "/login") ||
    matchesPrefix(pathname, "/register") ||
    matchesPrefix(pathname, "/forgot-password") ||
    matchesPrefix(pathname, "/reset-password") ||
    matchesPrefix(pathname, "/founder-dashboard")
  ) {
    return [];
  }

  const sections: ScreenProtectionSectionKey[] = [];

  // 1. Live Classes
  if (
    matchesPrefix(pathname, "/live-class") ||
    matchesPrefix(pathname, "/live") ||
    matchesPrefix(pathname, "/classroom") ||
    matchesPrefix(pathname, "/class") ||
    (pathname.startsWith("/schedule/") && pathname.length > "/schedule/".length)
  ) {
    sections.push("liveClasses");
  }

  // 2. Recorded Classes
  if (
    matchesPrefix(pathname, "/recorded-lectures") ||
    (matchesPrefix(pathname, "/courses") && pathname.includes("/lectures/"))
  ) {
    sections.push("recordedClasses");
  }

  // 3. Video Playback
  if (matchesPrefix(pathname, "/watch")) {
    sections.push("videoPlayback");
  }

  // 4. PDF / Notes Viewer
  if (matchesPrefix(pathname, "/study-material") || matchesPrefix(pathname, "/downloads")) {
    sections.push("pdfNotesViewer");
  }

  // 5. Test Portal
  if (matchesPrefix(pathname, "/tests")) {
    sections.push("testPortal");
  }

  // 6. PYQ Section (checked separately from /practice so toggling Question Practice does not toggle PYQ)
  if (matchesPrefix(pathname, "/practice/pyq") || matchesPrefix(pathname, "/pyq")) {
    sections.push("pyqSection");
  }

  // 7. Question Practice Zone
  if (
    pathname === "/practice" ||
    matchesPrefix(pathname, "/practice/board-exam") ||
    matchesPrefix(pathname, "/practice/exercises") ||
    matchesPrefix(pathname, "/practice/ncert") ||
    matchesPrefix(pathname, "/practice-board") ||
    matchesPrefix(pathname, "/mistakes")
  ) {
    sections.push("questionPracticeZone");
  }

  // 8. Doubt Section
  if (matchesPrefix(pathname, "/doubts") || matchesPrefix(pathname, "/guru")) {
    sections.push("doubtSection");
  }

  // 9. DPP Portal
  if (matchesPrefix(pathname, "/dpp")) {
    sections.push("dppSection");
  }

  // 10. Course & Batch Content (excluding /courses root listing and /lectures/ which belongs to Recorded Classes)
  if (
    pathname.startsWith("/courses/") &&
    !pathname.includes("/lectures/")
  ) {
    sections.push("courseContent");
  }

  return sections;
}

export function isPathProtected(
  pathname: string | null | undefined,
  policy: ScreenProtectionPolicy
): boolean {
  const sections = getProtectionSectionsForPath(pathname);
  return sections.some((section) => Boolean(policy[section]));
}
