"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoutButton } from "@/components/student/LogoutButton";
import { TeamProfileMenu } from "@/components/team-portal/TeamProfileMenu";
import { OpsBackButton } from "@/components/common/OpsBackButton";
import { GlobalSearchBar } from "@/components/search/GlobalSearchBar";
import { NotificationBell } from "@/components/student/NotificationBell";
import { NotificationPopupLayer } from "@/components/common/NotificationPopupLayer";
import { DownloadAppsModal } from "@/components/common/DownloadAppsModal";
import { PortalSwitch } from "@/components/common/PortalSwitch";

export type TeamNavItem = { href: string; label: string; icon: string };
export type TeamNavSection = { title?: string; items: TeamNavItem[] };

/**
 * Team Portal shell — sidebar + top bar, replacing the old horizontal
 * scrolling top-nav. Structure follows the reference layout the user
 * pointed at (fixed left sidebar grouped into labeled sections, top bar
 * with logo + profile menu on the right) — rebuilt with this project's own
 * branding and design tokens, not the reference site's assets.
 *
 * Data-fetching (session, permissions, which nav items this role can see)
 * happens in the server layout; this component only renders what it's
 * handed and owns purely presentational state (mobile drawer open/closed,
 * active-link highlighting via usePathname).
 */
export function TeamShell({
  userName,
  userRoleLabel,
  hasTeacherProfile,
  canViewAsStudent = false,
  sections,
  children,
}: {
  userName: string;
  userRoleLabel: string;
  hasTeacherProfile: boolean;
  /** Shows the Team | Student switch (permission "student.view_as"). */
  canViewAsStudent?: boolean;
  sections: TeamNavSection[];
  children: React.ReactNode;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [downloadAppOpen, setDownloadAppOpen] = useState(false);
  const pathname = usePathname();
  const isRootTeam = pathname === "/team";
  const isLiveStudio =
    pathname?.startsWith("/team/live-class") ||
    pathname?.startsWith("/team/live-studio") ||
    pathname?.startsWith("/team/whiteboard/test");

  if (isLiveStudio) {
    return (
      <div className="fixed inset-0 overflow-hidden bg-[#10131b]">
        {children}
      </div>
    );
  }

  return (
    <div className="min-h-screen-safe bg-surface-container-low/30">
      <header className="sticky top-0 z-header bg-surface/90 backdrop-blur-md border-b border-outline-variant/20">
        <div className="h-[var(--header-h)] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="md:hidden shrink-0 -ml-1 w-11 h-11 flex items-center justify-center text-on-surface-variant hover:text-primary transition-colors"
              aria-label="Open menu"
            >
              <span className="material-symbols-outlined text-2xl">menu</span>
            </button>
            <Link href="/team" className="flex items-center gap-2.5 font-headline-md text-headline-md font-bold text-primary min-w-0">
              <img src="/brand/logo.png" alt="Atomic OPS Logo" className="w-8 h-8 rounded-lg object-contain shrink-0" />
              <span className="truncate flex items-center gap-1.5 font-black tracking-tight">
                <span>ATOMIC</span>
                <span className="px-1.5 py-0.5 rounded-md bg-orange-500 text-white text-xs font-black tracking-wider">OPS</span>
              </span>
            </Link>

            {!isRootTeam && (
              <div className="hidden sm:flex items-center pl-2 border-l border-outline-variant/30">
                <OpsBackButton label="Back" fallbackHref="/team" />
              </div>
            )}
          </div>

          <div className="hidden md:flex flex-1 justify-center px-4 lg:px-8">
            <GlobalSearchBar />
          </div>

          <div className="flex items-center gap-1.5">
            <div className="md:hidden">
              <GlobalSearchBar compact />
            </div>
            {canViewAsStudent && <PortalSwitch current="team" />}
            <NotificationBell />
            <TeamProfileMenu userName={userName} userRoleLabel={userRoleLabel} hasTeacherProfile={hasTeacherProfile} />
          </div>
        </div>
      </header>

      <div className="flex">
        {/* Tablet icon rail (md) -> full sidebar (lg+) */}
        <aside className="hidden md:flex md:flex-col w-[4.5rem] lg:w-[var(--sidebar-w)] shrink-0 border-r border-primary-dark/40 bg-primary text-white sticky top-[var(--header-h)] h-below-header overflow-hidden transition-[width] duration-200">
          <SidebarNav sections={sections} onOpenDownloadApp={() => setDownloadAppOpen(true)} collapsible />
        </aside>

        {/* Mobile drawer */}
        {drawerOpen && (
          <div className="md:hidden fixed inset-0 z-drawer">
            <div className="absolute inset-0 bg-black/40" onClick={() => setDrawerOpen(false)} />
            <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-primary text-white shadow-xl flex flex-col overflow-hidden">
              <div className="shrink-0 flex items-center justify-between px-4 py-3.5 border-b border-white/15">
                <span className="font-headline-md text-headline-md font-bold text-white">Menu</span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="text-white/70 hover:text-white transition-colors"
                  aria-label="Close menu"
                >
                  <span className="material-symbols-outlined text-2xl">close</span>
                </button>
              </div>
              <SidebarNav
                sections={sections}
                onNavigate={() => setDrawerOpen(false)}
                onOpenDownloadApp={() => {
                  setDrawerOpen(false);
                  setDownloadAppOpen(true);
                }}
              />
            </aside>
          </div>
        )}

        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          <div className="mx-auto w-full min-w-0 max-w-screen-2xl space-y-4">
            {!isRootTeam && (
              <div className="sm:hidden pb-1">
                <OpsBackButton label="Back" fallbackHref="/team" />
              </div>
            )}
            {children}
          </div>
        </main>
      </div>

      <NotificationPopupLayer />
      <DownloadAppsModal isOpen={downloadAppOpen} onClose={() => setDownloadAppOpen(false)} />
    </div>
  );
}

function SidebarNav({
  sections,
  onNavigate,
  onOpenDownloadApp,
  collapsible = false,
}: {
  sections: TeamNavSection[];
  onNavigate?: () => void;
  onOpenDownloadApp?: () => void;
  /**
   * Renders as an icon-only rail below `lg` and expands to the full labelled
   * sidebar at `lg` and above. Used by the persistent sidebar so tablets get
   * navigation instead of nothing; the mobile drawer always renders labels.
   */
  collapsible?: boolean;
}) {
  const pathname = usePathname();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLAnchorElement | null>(null);

  const isActive = (href: string) => (href === "/team" ? pathname === "/team" : pathname === href || pathname.startsWith(`${href}/`));

  // Reveal the active link inside the sidebar's own scroll area on load and on
  // route change — scroll only the sidebar list, never the page.
  useEffect(() => {
    const container = scrollRef.current;
    const active = activeRef.current;
    if (!container || !active) return;
    const cRect = container.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    if (aRect.top < cRect.top || aRect.bottom > cRect.bottom) {
      container.scrollTop += aRect.top - cRect.top - container.clientHeight / 2 + active.clientHeight / 2;
    }
  }, [pathname]);

  // Collapsible section accordion. Default: only the section containing the
  // active route is open; the rest start collapsed to cut the list length.
  // User toggles are remembered in localStorage. The active section is always
  // kept open so the current page's link is never hidden.
  let activeSectionTitle: string | undefined;
  for (const section of sections) {
    if (section.title && section.items.some((it) => isActive(it.href))) {
      activeSectionTitle = section.title;
      break;
    }
  }
  const [filter, setFilter] = useState("");
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      const raw = localStorage.getItem("team-nav-expanded");
      if (raw) setOverrides(JSON.parse(raw));
    } catch {}
  }, []);
  const isOpen = (title?: string) => {
    if (!title) return true; // untitled top section is always visible
    if (title === activeSectionTitle) return true;
    return overrides[title] ?? false;
  };
  const toggleSection = (title: string) => {
    setOverrides((prev) => {
      const next = { ...prev, [title]: !(prev[title] ?? false) };
      try {
        localStorage.setItem("team-nav-expanded", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const q = filter.trim().toLowerCase();

  return (
    <nav className="flex flex-col flex-1 min-h-0">
      <div className={`shrink-0 pt-3 ${collapsible ? "hidden lg:block px-3" : "px-3"}`}>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter menu…"
          aria-label="Filter navigation"
          className="w-full rounded-lg bg-white/10 border border-white/15 px-3 py-1.5 text-xs text-white placeholder:text-white/50 focus:outline-none focus:ring-1 focus:ring-white/40"
        />
      </div>
      <div ref={scrollRef} className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-4 space-y-5 ${collapsible ? "px-2 lg:px-3" : "px-3"}`}>
        {sections.map((section, i) => {
          const items = q ? section.items.filter((it) => it.label.toLowerCase().includes(q)) : section.items;
          if (q && items.length === 0) return null;
          const open = q ? true : isOpen(section.title);
          return (
          <div key={section.title ?? i}>
            {section.title && (
              <button
                type="button"
                onClick={() => toggleSection(section.title!)}
                aria-expanded={open}
                title={section.title}
                className={`w-full items-center justify-between gap-2 px-3 mb-1.5 text-[11px] font-bold uppercase tracking-wide text-white/55 hover:text-white/80 transition-colors ${
                  collapsible ? "hidden lg:flex" : "flex"
                }`}
              >
                <span className="truncate">{section.title}</span>
                <span
                  className={`material-symbols-outlined text-base shrink-0 transition-transform duration-200 ${
                    open ? "rotate-180" : ""
                  }`}
                >
                  expand_more
                </span>
              </button>
            )}
            <div
              className={`space-y-0.5 ${
                open ? "" : collapsible ? "lg:hidden" : "hidden"
              }`}
            >
              {items.map((item) => {
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    ref={active ? activeRef : undefined}
                    href={item.href}
                    onClick={onNavigate}
                    title={item.label}
                    className={`relative flex items-center gap-3 py-2 rounded-lg font-label-md text-label-md transition-colors ${
                      collapsible ? "justify-center lg:justify-start px-2 lg:px-3" : "px-3"
                    } ${
                      active
                        ? "bg-white/[0.16] text-white font-bold before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1 before:rounded-full before:bg-white"
                        : "text-white/85 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <span className="material-symbols-outlined text-lg shrink-0">{item.icon}</span>
                    <span className={collapsible ? "hidden lg:block truncate" : "truncate"}>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
          );
        })}
      </div>

      {/* Bottom Download App & Logout Section — pinned, outside the scroll area */}
      <div className={`shrink-0 space-y-2 py-3 border-t border-white/15 ${collapsible ? "px-2 lg:px-3" : "px-3"}`}>
        {onOpenDownloadApp && (
          <button
            type="button"
            onClick={onOpenDownloadApp}
            title="Download the Atomic Pathshala app (Windows / Android)"
            className={`w-full flex items-center gap-2.5 py-2 rounded-xl bg-gradient-to-r from-orange-500/20 to-amber-500/10 hover:from-orange-500/30 hover:to-amber-500/20 text-white text-xs font-bold transition-all border border-orange-400/30 shadow-xs group text-left ${
              collapsible ? "justify-center lg:justify-start px-2 lg:px-3" : "px-3"
            }`}
          >
            <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-orange-500 to-amber-600 flex items-center justify-center shrink-0 shadow-xs group-hover:scale-105 transition-transform">
              <span className="material-symbols-outlined text-[15px] text-white">install_desktop</span>
            </div>
            <div className={collapsible ? "hidden lg:block truncate min-w-0" : "truncate min-w-0"}>
              <span className="block truncate">Download App</span>
              <p className="text-[10px] text-white/70 font-normal truncate">Windows · Android</p>
            </div>
          </button>
        )}

        <div className="md:hidden px-1 pt-1 [&_button]:!text-white/80 [&_button:hover]:!text-white">
          <LogoutButton />
        </div>
      </div>
    </nav>
  );
}

