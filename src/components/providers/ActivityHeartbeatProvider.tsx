"use client";

import { useEffect, useRef } from "react";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";

const HEARTBEAT_MS = 60_000;

function inferModuleFromPath(pathname: string): string {
  if (pathname.startsWith("/team/content-studio")) return "Content Studio";
  if (pathname.startsWith("/team/students")) return "Student Management";
  if (pathname.startsWith("/team/chapters")) return "Chapters";
  if (pathname.startsWith("/team/batches")) return "Batches";
  if (pathname.startsWith("/team/my-schedule")) return "Teaching Schedule";
  if (pathname.startsWith("/team/live-class")) return "Live Classroom";
  if (pathname.startsWith("/team/analytics")) return "Analytics";
  if (pathname.startsWith("/team/performance")) return "Performance Board";
  if (pathname.startsWith("/team")) return "Team Portal";
  if (pathname.startsWith("/guru")) return "Atomic Guru";
  if (pathname.startsWith("/practice")) return "Question Practice";
  if (pathname.startsWith("/tests")) return "Test Portal";
  if (pathname.startsWith("/schedule")) return "Student Schedule";
  if (pathname.startsWith("/live-class") || pathname.startsWith("/class")) return "Live Class";
  if (pathname.startsWith("/recorded-lectures")) return "Recorded Lectures";
  if (pathname.startsWith("/doubts")) return "Doubt Desk";
  if (pathname.startsWith("/dashboard")) return "Student Dashboard";
  return pathname || "Portal";
}

export function ActivityHeartbeatProvider() {
  const { status } = useSession();
  const pathname = usePathname();
  const lastModuleRef = useRef<string>("");

  useEffect(() => {
    if (status !== "authenticated") return;
    const mod = inferModuleFromPath(pathname || "/");

    const sendHeartbeat = (isVisible: boolean) => {
      fetch("/api/activity/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentModule: mod, isVisible }),
        keepalive: true,
      }).catch(() => {});
    };

    // Send immediately on mount or route change
    if (lastModuleRef.current !== mod) {
      lastModuleRef.current = mod;
      if (document.visibilityState === "visible") {
        sendHeartbeat(true);
      }
    }

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        sendHeartbeat(true);
      }
    }, HEARTBEAT_MS);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        sendHeartbeat(true);
      }
    };

    const onPageHide = () => {
      if (navigator.sendBeacon) {
        const blob = new Blob([JSON.stringify({ currentModule: mod, isVisible: false })], {
          type: "application/json",
        });
        navigator.sendBeacon("/api/activity/heartbeat", blob);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [status, pathname]);

  return null;
}
