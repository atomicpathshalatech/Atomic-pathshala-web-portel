# Atomic OPS — Admin Sidebar Audit & Navigation Architecture Proposal

**Status:** AUDIT ONLY — no code changed, no routes renamed, no permissions touched.
**Date:** 2026-12-27
**Scope:** Team/Admin portal (`/team/*`) navigation.

**Source of truth inspected:**
- `src/lib/navigation/team-nav.ts` — the single nav config (`TEAM_NAV_CONFIG`)
- `src/components/team-portal/TeamShell.tsx` — sidebar + top-bar shell
- `src/app/(team)/team/layout.tsx` — server layout that permission-filters the nav
- `src/app/(team)/team/**/page.tsx` — ~180 real route files on disk (cross-referenced)
- `src/app/globals.css` — layout variables (`--header-h`, `--sidebar-w`, `.h-below-header`)

**Headline finding:** the sidebar renders **91 nav entries across 12 always-expanded sections** from a single flat config. A FOUNDER/ADMIN sees all 91 at once. Everything is driven by one array, there is no grouping/accordion, and several routes are duplicated or orphaned. The good news: the sidebar is **already structurally sticky with independent scroll** — Phase 4 is mostly a length/behavior problem, not a `position` problem.

---

## REPORT 1 — Existing Sidebar Inventory

12 sections, 91 items. Each row = label → route (permission). `★` = `superAdminOnly`.

### Section 0 (untitled / top)
| Label | Route | Permission |
|---|---|---|
| Dashboard | `/team` | TEAM_PORTAL_ACCESS |
| Messages & Inbox | `/team/messages` | MESSAGE_READ |
| Website Homepage | `/` | TEAM_PORTAL_ACCESS |

### Teaching (17)
My Schedule `/team/my-schedule` · Doubt Book Session `/team/doubt-booking` · Batches `/team/batches` · Chapters `/team/chapters` · Class Strategy Engine `/team/class-strategy` · Recorded Lectures `/team/recorded-lectures` ★ · Study Material `/team/study-material` · Tests `/team/tests` · Test Series `/team/test-series` · **Atomic Exercise `/team/exercises`** · Whiteboard `/team/whiteboard` · DPP `/team/dpp` · NCERT Practice Hub `/team/ncert` · NCERT Smart Highlights `/team/ncert/highlights` · Board Exam Hub `/team/board-exam` · Download Center `/team/download-center` · Doubt Desk `/team/doubts`

### Question Bank (12)
Question Bank `/team/questions` · Atomic Question Bank `/team/questions/atomic` · **Atomic Exercise `/team/exercises` ← DUPLICATE of Teaching entry** · My Assigned Questions `/team/my-question-bank` · Question Reports `/team/questions/reports` · Question QC `/team/qc` · Question Collections `/team/questions/collections` · Question ID to PPT `/team/questions/ppt-export` · AI Generated Questions `/team/questions/ai-generated` · Question Extract `/team/question-extract` · PYQ Library `/team/pyq-library` · Import PYQ PDF `/team/pyq-library/import`

### Website & App CMS (10)
SEO Manager `/team/seo` ★ · Media Library `/team/website/media` · App & Web Banners `/team/website/banners` · Homepage Hero Image `/team/website/hero` ★ · Blog `/team/website/blog` ★ · Student Feedback/Reviews `/team/website/testimonials` ★ · FAQs `/team/website/faqs` ★ · Website Builder `/team/website` ★ · App Releases `/team/apps` · Account Deletions `/team/account-deletions` ★

### Content Studio (12)
AI Content Studio `/team/content-studio` · Content Authenticity Studio `/team/content-studio/authenticity` · Trend & Competitor Research `/team/content-studio/research` · YouTube Analytics AI `/team/content-studio/analytics` · Asset Library `/team/content-studio/assets` · Multi-AI Compare `/team/content-studio/compare` · AI Router & Budgets `/team/content-studio/providers` · AI Provider Health `/team/ai-health` · Module Redesign Studio `/team/modules/redesign` · Module Studio `/team/modules` · Question Modules (PYQ) `/team/pyq-modules` · Brand Profiles `/team/brand-profiles`

### Administration & People (11)
View As / Role Preview `/team/role-preview` ★ · Student Management `/team/students` · Student Attendance `/team/attendance` · Team & Staff Management `/team/users` · ID Cards `/team/id-cards` · Staff Invitations `/team/invitations` · Roles & Permissions `/team/roles` · Login Devices `/team/devices` · Departments & Positions `/team/departments` · Communication Center `/team/communication` · Creative Management `/team/creatives`

### People & HR (6)
Faculty `/team/faculty` · Payroll & Salaries `/team/hr/payroll` · Employee ID Verification `/team/employees` · Contracts & Agreements `/team/contracts` · Onboarding `/team/onboarding` · Leaderboard `/team/leaderboard`

### Gamification (1)
XP Management `/team/gamification/xp`

### Growth (4)
CRM / Leads `/team/leads` · WhatsApp Automation `/team/whatsapp` · Coupons `/team/coupons` · Notifications `/team/notifications`

### Finance & Operations (6)
Orders & Payments `/team/commerce/orders` · Finance & Ledger `/team/finance/overview` · Expense Management `/team/finance/expenses` · GST & Tax Settings `/team/finance/settings` · **Subscription Payments `/team/finance` (labelled "Legacy")** · Manual Subscriptions `/team/subscriptions`

### Insights & Security (6)
Social Media Studio `/team/social-media-studio` · Analytics `/team/analytics` · Performance Boards `/team/performance` ★ · Live Class Diagnostics `/team/live-diagnostics` ★ · Security Center `/team/security` · Rank/College Predictor `/team/predictor`

### My Account (3)
My ID Card `/team/id-card` · My Documents `/team/documents` · Compliance `/team/compliance`

### Live pages that exist but are NOT in the sidebar (orphans — reachable only by direct URL or from inside another page)
| Route | What it actually is | Note |
|---|---|---|
| `/team/academic` | "Academic Data & Program Mappings" — canonical NCERT / NEET-JEE curriculum mappings | Valuable, completely hidden |
| `/team/ai-center` | "Gemini AI Infrastructure & Quota Control Center" | 3rd AI-infra surface |
| `/team/question-bank-hierarchical` | "Question Bank Hierarchical & Revision System" | 2nd question-bank browser |
| `/team/test-reports` | "Academic Test Quality Reports" | overlaps Tests/Performance |
| `/team/atomic-selection-bank` | Atomic Selection Bank | folded into `/team/exercises` |
| `/team/website/seo` | "SEO — Homepage" (website-builder scoped) | overlaps `/team/seo` |
| `/team/lectures` | **dead stub — `redirect("/team")`** | obsolete, safe to delete |
| `/team/live-studio`, `/team/classroom/[id]`, `/team/academic`, website sub-pages (`founder`, `footer`, `versions`), content-studio sub-pages (`creative`, `voice`, `post-live`, `projects`, `create`, `youtube-settings`) | launched contextually from parent pages | expected — not sidebar items |

---

## REPORT 2 — Priority Classification (A / B / C)

Classification uses: permission breadth (how many roles can see it), whether it's a daily academic/ops surface, and whether a route is a dead/orphan/legacy stub. No invented usage stats — where real usage logs weren't available this is stated as a judgement call based on role-gating and route state.

### CATEGORY A — Primary / daily
Dashboard · Batches · Chapters · Students (Student Management) · Tests · Test Series · DPP · Question Bank · Question QC · My Assigned Questions · Live/My Schedule · Whiteboard · Doubt Desk · Notifications · Messages & Inbox · Orders & Payments · AI Content Studio · Study Material

### CATEGORY B — Secondary / periodic
NCERT Practice Hub + Smart Highlights · Board Exam Hub · PYQ Library + Import · Question Extract · AI Generated Questions · Question Reports · Collections · Question ID→PPT · Recorded Lectures · Class Strategy Engine · Content Authenticity · Trend Research · YouTube Analytics · Social Media Studio · Asset Library · Modules (Studio/Redesign/PYQ) · Brand Profiles · Faculty · Users · Onboarding · Invitations · Contracts · Departments · Leaderboard · CRM/Leads · WhatsApp · Coupons · Communication Center · Creatives · Finance & Ledger · Expenses · GST Settings · Subscriptions · Payroll · Analytics · Performance Boards · Predictor · Attendance · SEO Manager · Media Library · Banners · Website Builder · App Releases · Roles & Permissions · Security Center · Login Devices · Download Center

### CATEGORY C — Rarely used / redundant / obsolete (evidence-backed, keep until migrated)
| Item | Why Category C | Recommended action |
|---|---|---|
| `/team/lectures` | Dead stub, just redirects to `/team` | **Delete route** (not in nav anyway) |
| Atomic Exercise (2nd copy in Question Bank) | Exact duplicate `href` of Teaching entry | **Remove the duplicate nav row** (keep page) |
| Subscription Payments `/team/finance` | Self-labelled "Legacy" | Merge into Subscriptions, then retire |
| `/team/website/seo` | Overlaps SEO Manager; homepage-only slice | Link from inside Website Builder, drop as standalone concept |
| `/team/ai-center` | 3rd AI-infra console (Gemini quota) | Merge into one "AI Infrastructure" group |
| `/team/question-bank-hierarchical` | 2nd QB browser, orphaned | Fold into Question Bank as a view/tab |
| `/team/test-reports` (orphan) | Overlaps Tests + Performance | Surface as a tab under Tests |
| Homepage Hero Image, FAQs, Blog, Testimonials, Founder, Footer, Versions | Low-frequency CMS edits, each its own top row | Nest under Website Builder |
| Gamification (single item section) | A whole section for 1 item | Merge into System or Students |
| My ID Card / My Documents / Compliance | Personal, not admin ops | Move to profile menu / bottom "My Account" |

---

## REPORT 3 — Feature Centralization Matrix

Groups of features that belong under one parent (with evidence of current scatter).

**A. Question Management** — currently split across *Teaching*, *Question Bank*, and orphans.
Consolidate: Question Bank, Atomic Question Bank, Hierarchical & Revision (orphan), My Assigned Questions, QC, Reports, Collections, AI Generated, Question Extract (OCR/PDF), PYQ Library + Import, Question ID→PPT.
*Boundary:* Exercises/DPP/Tests author *using* questions but are **assessment**, so they belong in Tests & Practice, not here. This also resolves the duplicate "Atomic Exercise" row.

**B. Tests & Practice (Assessment)** — currently inside the overloaded *Teaching* bucket.
Consolidate: Tests, Test Series, DPP, Atomic Exercise (single home), NCERT Practice Hub + Smart Highlights, Board Exam Hub, Test Quality Reports (orphan), Rank/College Predictor.

**C. Content Studio + AI Infrastructure** — studio is coherent; AI consoles are scattered.
Content: AI Content Studio, Authenticity, Trend Research, YouTube Analytics, Social Media Studio (move in from Insights), Asset Library, Multi-AI Compare, Modules (Studio/Redesign/PYQ), Brand Profiles.
AI Infra sub-group: AI Router & Budgets (`providers`) + AI Provider Health (`ai-health`) + Gemini Quota Center (`ai-center`, orphan) — three consoles for the same concern, merge/co-locate.

**D. Academic & Live** — split between *Teaching* and *Insights*.
Consolidate: Batches, Chapters, Academic Data & Mappings (orphan — surface it), Study Material, My Schedule, Whiteboard, Recorded Lectures, Class Strategy Engine, Live Class Diagnostics, Attendance.

**E. Communication** — 4 comms surfaces in 3 different sections today.
Consolidate: Messages & Inbox, Communication Center, Notifications, WhatsApp Automation, Creative Management, Doubt Desk + Doubt Booking.

**F. Finance** — mostly together already; just absorb the strays.
Orders & Payments, Finance & Ledger, Expenses, GST Settings, Subscriptions (merge legacy + manual), Payroll, Coupons.

**G. Students & People / HR** — Student vs Staff are intermixed.
Students+CRM (Student Management, Attendance, Leads) separated from Staff/HR (Faculty, Users, Onboarding, Invitations, Employee Verification, ID Cards, Contracts, Departments, Leaderboard).

**H. Website & App CMS** — nest the per-page editors.
Website Builder (parent) with Hero/Blog/FAQs/Testimonials/Footer/Founder/Versions/SEO as its sub-nav; keep Media Library, Banners, App Releases, Account Deletions at group level.

**I. System & Security** — Roles, Security Center, Login Devices, View-As/Role Preview, Gamification.

---

## REPORT 4 — Duplicate / Overlapping Features

| Feature | Location today | Route | Overlaps with | Action | Risk |
|---|---|---|---|---|---|
| **Atomic Exercise** | Teaching **and** Question Bank | `/team/exercises` (same) | itself (literal dup row) | Remove one nav row | None (same page) |
| **SEO Manager** vs **SEO (Website)** | Website & App CMS / orphan | `/team/seo` vs `/team/website/seo` | Both edit SEO | Keep SEO Manager as hub; link homepage-SEO from Website Builder | Low — different scope, don't hard-merge |
| **Recorded Lectures** vs **old Lectures** | Teaching / orphan | `/team/recorded-lectures` vs `/team/lectures` | lectures = dead redirect | Delete `/team/lectures` | None |
| **Question Bank** vs **Hierarchical QB** | Question Bank / orphan | `/team/questions` vs `/team/question-bank-hierarchical` | Different browse model, same data | Make Hierarchical a *view* under Question Bank | Medium — confirm feature parity before hiding |
| **AI Router & Budgets** vs **AI Provider Health** vs **Gemini Quota Center** | Content Studio ×2 / orphan | `/content-studio/providers`, `/ai-health`, `/ai-center` | All manage AI keys/quota/health | Co-locate under one "AI Infrastructure" group | Medium — 3 distinct dashboards, keep pages, unify entry |
| **Subscription Payments (Legacy)** vs **Manual Subscriptions** vs **Orders & Payments** | Finance ×3 | `/team/finance`, `/team/subscriptions`, `/team/commerce/orders` | Payment/subscription overlap | Mark legacy, route new work to Orders + Manual Subs | Medium — legacy data/links may exist |
| **Communication Center** vs **Notifications** vs **Messages** vs **WhatsApp** | Admin / Growth / top | 4 routes | Outbound messaging | Group under Communication; keep pages separate (email vs push vs DM vs WhatsApp) | Low — genuinely different channels |
| **Creative Management** vs **Brand Profiles** vs **Media Library** vs **Banners** | Admin / Content / CMS | 4 routes | Creative assets | Don't hard-merge; group logically | Low |
| **Test Reports (orphan)** vs **Performance Boards** vs **Analytics** | orphan / Insights | 3 routes | Reporting | Surface Test Reports under Tests; keep others in Analytics | Low |
| **ID Cards** vs **My ID Card** | Admin / My Account | `/team/id-cards` vs `/team/id-card` | Staff issuance vs own badge | **Keep separate** — names are confusingly similar, rename "My ID Card" → "My Badge" | Low |
| **Faculty** vs **Employee ID Verification** vs **Users** | HR / HR / Admin | 3 routes | Staff records | Group under Staff & HR; they are distinct stages | Low |

> Rule honored: similar names ≠ merge. ID Cards/My ID Card, the 4 comms channels, and the 3 AI consoles are **co-located, not combined**, because their underlying purposes differ.

---

## REPORT 5 — Proposed New Sidebar Architecture

Collapsible parents, nested children. A FOUNDER sees ~10 collapsed groups instead of 91 flat rows. Role-gating is unchanged — each child keeps its existing `permission`.

```
1. Dashboard                         /team

2. Academic & Live          ▸
   Batches · Chapters · Academic Data & Mappings*(surface) · Study Material
   My Schedule · Whiteboard · Recorded Lectures · Class Strategy Engine
   Live Class Diagnostics · Attendance

3. Question Management      ▸
   Question Bank · Atomic Question Bank · Hierarchical & Revision*(surface)
   My Assigned · QC · Reports · Collections
   AI Generated · Question Extract (OCR/PDF) · PYQ Library · Import PYQ · ID→PPT

4. Tests & Practice         ▸
   Tests · Test Series · DPP · Atomic Exercise (single home)
   NCERT Hub · NCERT Smart Highlights · Board Exam Hub
   Test Quality Reports*(surface) · Rank/College Predictor

5. Content Studio           ▸
   AI Content Studio · Authenticity · Trend Research · YouTube Analytics
   Social Media Studio · Asset Library · Multi-AI Compare
   Modules: Studio · Redesign · PYQ Modules · Brand Profiles
   ── AI Infrastructure: Router & Budgets · Provider Health · Gemini Quota*

6. Students & CRM           ▸
   Student Management · Attendance · CRM / Leads · Coupons · Leaderboard

7. Communication            ▸
   Messages & Inbox · Communication Center · Notifications
   WhatsApp Automation · Creative Management · Doubt Desk · Doubt Booking

8. Finance                  ▸
   Orders & Payments · Finance & Ledger · Expenses · GST & Tax
   Subscriptions (Manual + legacy merged) · Payroll & Salaries

9. Website & App CMS        ▸
   Website Builder (Hero/Blog/FAQs/Testimonials/Footer/SEO as sub-nav)
   Media Library · Banners · SEO Manager · App Releases · Account Deletions

10. Staff & HR              ▸
    Faculty · Team & Staff · Onboarding · Invitations
    Employee Verification · ID Cards · Contracts · Departments

11. Analytics & Reports     ▸
    Analytics · Performance Boards · (shared Test/Finance reports)

12. System & Security       ▸
    Roles & Permissions · Security Center · Login Devices
    View As / Role Preview · Gamification (XP) · Download Center

[ pinned bottom, outside scroll ]  Download App · My Account (ID/Docs/Compliance) · Logout
```

*`*(surface)` = currently an orphan route; this proposal gives it a home without creating new code.*

---

## REPORT 6 — Sticky Sidebar Architecture

**Current reality (verified in `TeamShell.tsx` + `globals.css`):**
- Header: `sticky top-0 z-header`, height `--header-h: 4rem`.
- Sidebar `<aside>`: `sticky top-[var(--header-h)] h-below-header overflow-y-auto` where `.h-below-header = calc(100dvh - var(--header-h))`, width `--sidebar-w: 16rem`.
- Main: `flex-1 min-w-0 … py-6` — scrolls in the normal document flow.

So requirements #1–#6 (sticky sidebar, independent main scroll, independent sidebar scroll, full viewport height) are **already satisfied**. `position: fixed` is **not** needed and would regress the current clean flex layout. The real problems are length and the footer.

**Actual issues to fix:**
1. **Footer not pinned.** The nav uses `min-h-full justify-between`; when 91 items overflow, `justify-between` has no effect and **Download App / Logout sit below all 91 rows** — you must scroll the entire list to reach them (violates req #7). → Split the aside into a flex column: fixed logo/section-top, a single `overflow-y-auto` *middle* for items, and a **pinned footer** that never scrolls.
2. **No collapsing.** All 12 sections are always expanded → the scroll length is the root cause. → Accordion groups (one expanded at a time, or remember state in `localStorage`).
3. **Active item not auto-revealed.** Deep active links require manual scrolling. → On mount, `scrollIntoView({block:"center"})` the active link; auto-expand its parent group.
4. **Icon-only tablet rail is ambiguous.** Icons repeat (`school` ×3, `badge` ×3, `forum`/`analytics`/`security`/`payments`/`tune`/`verified`/`monitor_heart` ×2 each). → With grouping, the rail shows ~12 group icons (easy to disambiguate) instead of 91.
5. **No nav search/filter** despite a long list. → A small filter box at the top of the sidebar (separate from the existing global search).
6. **Layout-jump on submenu open** (req #10). → Animate height with CSS grid-rows trick; don't mount/unmount abruptly.

**Recommended structure (no `position:fixed`):**
```
aside  = sticky, h = 100dvh - header, display:flex flex-col
  ├─ [top]    brand/section label           (shrink-0)
  ├─ [filter] nav search                     (shrink-0)
  ├─ [list]   groups + items  overflow-y-auto flex-1   ← only this scrolls
  └─ [footer] Download App · My Account · Logout (shrink-0, border-top)
```

---

## REPORT 7 — Migration & Risk Assessment

**Must NOT change:**
- **Routes** — every `href` stays. Grouping is a *presentation* change in `team-nav.ts`; it does not rename URLs. Deep links, bookmarks, and in-app `router.push` calls keep working.
- **Permissions** — each item keeps its existing `permission` / `superAdminOnly`. The layout's filter logic (`layout.tsx` lines 15–25) is reused as-is.
- **The RBAC filter contract** — `TEAM_NAV_CONFIG` must stay shaped as `{title, items[]}`. If we add nesting (parent→children) the type changes, so `TeamShell`'s `SidebarNav` and the layout's `.map/.filter` must be updated **together** in the same change.

**Reusable as-is:** `TeamShell` shell, sticky CSS vars, `isActive()` logic, `usePathname`, mobile drawer, download-app modal, profile menu.

**Regression risks:**
| Risk | Severity | Mitigation |
|---|---|---|
| Nav config type change breaks the layout filter | High | Change `team-nav.ts` + `layout.tsx` + `TeamShell.tsx` in one PR; keep flat-filter fallback |
| A group with 0 permitted children renders an empty accordion | Medium | Filter empty groups (layout already does this for sections) |
| Hiding "Hierarchical QB" / "Test Reports" behind a tab loses a bookmark | Medium | Keep the routes live; only move the *entry point* |
| Accordion state lost on navigation (SSR) | Low | Persist expanded group in `localStorage`, hydrate client-side |
| Icon-rail collapse hides group names on tablet | Low | Tooltip + expand-on-hover (already partly present) |
| Deleting `/team/lectures` | Low | It only redirects; grep for inbound links first |

**DB / API dependencies:** none for the nav itself — it is a static TS array filtered by in-memory permissions from `requireTeamSession()`. No schema, no API, no query changes are implied by the re-grouping. (Merging "Legacy Subscription Payments" into Subscriptions is the *only* item that may touch data/links and is explicitly deferred to its own later phase.)

---

## REPORT 8 — Implementation Roadmap (safe, phased)

Each phase is independently shippable and reversible. **Nothing here is started yet — awaiting approval.**

**Phase 0 — Zero-risk cleanups (config only)**
- Remove the duplicate "Atomic Exercise" row from the Question Bank section.
- Delete the dead `/team/lectures` redirect stub (after grepping for links).
- Fix the one-item "Gamification" section (fold into System).
*No type change, no behavior change.*

**Phase 1 — Pin footer + sticky polish (CSS/TSX only, no re-grouping)**
- Restructure `aside` into flex-col with the item list as the only scroll region; pin Download/My Account/Logout.
- Auto-`scrollIntoView` the active link. Animate submenu open.
*Delivers the Phase-4 usability win on its own, even before re-grouping.*

**Phase 2 — Introduce collapsible groups (data-model change)**
- Extend `TeamNavItem`/`TeamNavGroup` to support `children` (nested). Update `TeamShell.SidebarNav` to render accordions and `layout.tsx` to filter nested items. Persist expanded state.
- Keep every existing route and permission.

**Phase 3 — Re-map to the Report-5 hierarchy**
- Reorder items into the 12 proposed groups. Surface the 4 orphan routes (`academic`, `question-bank-hierarchical`, `ai-center`, `test-reports`) into their group.
- Add the nav filter box.

**Phase 4 — Consolidation that touches pages/data (separate PRs, one each)**
- Merge "Legacy Subscription Payments" → Subscriptions (data/link check first).
- Co-locate the 3 AI consoles under "AI Infrastructure".
- Decide Hierarchical-QB-as-tab vs standalone (needs feature-parity check).

**Phase 5 — Verify**
- Role-matrix smoke test: log in as each role (or use `/team/role-preview`) and confirm the groups each role sees match today's visible items exactly (no permission drift).

---

### Appendix — Icon collisions (why the flat icon-rail doesn't scale)
`school` → Board Exam, Student Management, Faculty · `badge` → Users, Employee Verification, My Documents · `forum` → Messages, Communication Center · `analytics` → YouTube Analytics, Analytics · `security` → Roles, Security Center · `payments` → Payroll, Subscription Payments · `tune` → AI Router, GST Settings · `verified` → Atomic QB, Content Authenticity · `monitor_heart` → AI Provider Health, Live Diagnostics · `id_card` → ID Cards, My ID Card · `palette` → Creative Mgmt, Brand Profiles.
