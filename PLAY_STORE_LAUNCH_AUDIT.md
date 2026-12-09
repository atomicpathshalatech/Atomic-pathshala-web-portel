# Atomic Pathshala — Pre-Launch Audit (Google Play + Website)

> Audited **2026-12-10** against the actual codebase. This is **not** a generic ed-tech checklist — every finding below is tied to a real file, config value, or dependency in this repo.

**Your actual stack (confirmed from code):**

| Thing | Reality (not assumed) |
|---|---|
| App type | **Capacitor 8** native shell → `appId: in.atomicpathshala.ap` |
| WebView mode | **Server mode** — WebView loads the **live site** `https://ap.atomicpathshala.in/dashboard`, *not* bundled assets (`capacitor.config.ts`) |
| Web app | Next.js 14.2 (App Router), NextAuth, Prisma |
| Live classes | YouTube embed (official iframe API) + LiveKit (two-way WebRTC) |
| Recorded lectures | Cloudflare R2 + HLS (`hls.js`) + YouTube, with watermark + screen protection |
| Payments | **Razorpay** on web; purchases **hidden inside the Android app** (reader model already implemented) |
| Target API | `targetSdkVersion = 35`, `minSdkVersion = 24` |
| Native services | FCM messaging, `LiveClassStreamingService` (mic/camera/specialUse FGS), `FloatingPollService` (specialUse FGS + overlay) |

The single most important architectural fact: **because Capacitor runs in server mode, your app is already ~90% OTA.** Any deploy to `ap.atomicpathshala.in` reaches every student on next load, with no Play Store update. Section 2 builds on this.

---

## 🚨 Must-fix before submission (read this first)

| # | Issue | Why it rejects / risks ban | File |
|---|---|---|---|
| 1 | **`FOREGROUND_SERVICE_SPECIAL_USE`** on `LiveClassStreamingService` and `FloatingPollService` | Play requires a **Console declaration + justification video** for `specialUse`, and **rejects it if a standard FGS type fits**. Your streaming service already declares `microphone\|camera` — so `specialUse` is redundant there and will be challenged. | `AndroidManifest.xml:15,115,125` |
| 2 | **`SYSTEM_ALERT_WINDOW`** (draw-over-other-apps) | A "sensitive/high-risk" permission. Student apps are scrutinized hard; overlay abuse is a common rejection/suspension reason. Must be justified or removed. | `AndroidManifest.xml:13` |
| 3 | **In-app purchase leakage risk** | Your reader model hides Store/Buy/checkout via `isNativeApp()`. If that detection ever returns `false` inside the app (or a Buy CTA isn't gated), the live WebView shows a **Razorpay checkout inside the app = Play Billing violation** (a suspendable offense). | `src/lib/platform/use-native-app.ts` + every purchase surface |
| 4 | **YouTube branding/chrome is CSS-cropped** in the recorded player | The player renders the iframe oversized and masks YouTube's title bar, logo and "More videos" into hidden bands. This can breach **YouTube API Services Terms (II.5 — don't obscure the player/branding)**, which can get your embeds disabled (error 150/101) and is an IP/impersonation flag for Play. | `src/components/video-player/LectureVideoPlayer.tsx:1191-1204` |
| 5 | **No offline fallback shell** | Server-mode WebView = if the server is unreachable, students get a blank screen. Also feeds Play's **Minimum Functionality / webview-spam** scrutiny. | `capacitor.config.ts` (`webDir: 'public'`) |

Everything else below is important but won't by itself block submission.

---

## Section 1: Play Store Policy & Rejection Risk Audit

### 1.1 YouTube embed in WebView — ⚠️ Mostly safe, one real risk
**Status: ⚠️ Risky (fixable)**

What you're doing **right** (verified):
- ✅ Official `https://www.youtube.com/embed/{id}` iframe + IFrame Player API — not scraping, not a custom player over the stream.
- ✅ **Referer is set**, not suppressed: `referrerPolicy="strict-origin-when-cross-origin"` + `origin=` param. This is exactly what YouTube's WebView guidance asks for (default empty Referer is the #1 cause of playback failures).
- ✅ `controls=1`, `fs=1` — YouTube's own controls and fullscreen kept.
- ✅ `rel=0`, `iv_load_policy=3` — allowed (limits related videos to same channel, hides annotations; both are supported embed params, not policy breaches).
- ✅ Share is restricted to the Atomic domain, never a `youtube.com` redirect — good for brand, and not a policy issue.
- ✅ No ad-blocking, no stream ripping.

What's **risky** (fix before launch):
- ❌→⚠️ **Cropping YouTube's branding** (`LectureVideoPlayer.tsx:1191-1204`). You oversize the iframe and push YouTube's title/logo/"More videos" into masked bands. **YouTube API Services Terms require the player and its branding to remain visible and unobstructed.** Fix: stop the edge-mask crop; let the native YouTube logo/title show. If you want a cleaner look, use `modestbranding`-era alternatives are gone — the compliant path is simply to not obscure. Keep your custom controls **outside** the video rect (which the live player `YouTubeLivePlayer.tsx` already does correctly).
- ⚠️ `unloadModule("captions")` disables CC programmatically. Minor, but captions are an accessibility + user-choice feature; prefer leaving CC available and defaulting off rather than removing the module.

**Fix summary:** remove the branding crop; keep controls outside the frame (you already do this in the live player — mirror that pattern in the recorded player).

### 1.2 OTA update mechanism — ✅ Safe (this is your strength)
**Status: ✅ Safe**

- ✅ Your OTA is **JavaScript/HTML served to a WebView** — explicitly **exempt** from the Device & Network Abuse policy ("an app may not modify itself except via Play… **except** JS run in a sandboxed WebView/interpreter"). You are firmly inside the exemption.
- ✅ You download **no dex/JAR/.so** from your server. You load **web content**. That's the allowed model.
- ⚠️ The one thing to *not* do: never add a mechanism that pulls native executable code (a plugin's `.so`, a dynamically-loaded dex) from your server. Everything native must ship in the AAB.

### 1.3 Data safety form ↔ privacy policy alignment — ⚠️ Needs work
**Status: ⚠️ Risky until the form is completed truthfully**

Your app collects/transmits (confirmed from code) — all of this **must** be declared and must match your posted privacy policy:

| Data | Where | Declare as |
|---|---|---|
| Email, name, phone | NextAuth + watermark (`LectureVideoPlayer.tsx:276-284`) | Personal info — collected |
| Phone/email **burned into video as watermark** | same | Call out in privacy policy (anti-piracy) |
| FCM push token | `@capacitor/push-notifications`, Firebase | Device/other IDs |
| Camera + microphone | LiveKit live classes | Audio/video — only when student joins a call; declare "collected, not shared, for app functionality" |
| Watch progress / heartbeat | `use-watch-heartbeat` | App activity |
| Analytics | `@vercel/analytics`, `@vercel/speed-insights` | App activity / diagnostics |
| CRM/lead tracking | `src/app/api/crm/track` | App activity — and disclose |
| Payments | Razorpay (web) | Financial info — handled by Razorpay; link their policy |

- ⚠️ **Camera/mic** will trigger a sensitive-permissions review. Because cam/mic are declared `required="false"` (good), make sure the Data safety form says they're used only for the optional live-class feature.
- Action: fill the **Data safety form**, publish a privacy policy URL that itemizes the above, and ensure the watermark (PII on video) is disclosed.

### 1.4 Target API, permissions, background execution — ⚠️ Permissions are the issue
**Status: ⚠️ Risky (permissions), ✅ on API level**

- ✅ **targetSdk 35 (Android 15)** meets Play's current requirement for new apps/updates. minSdk 24 is fine.
  - 🔭 Forward note: Play raises the bar yearly — expect **API 36 (Android 16)** to be required for updates around **Aug 2026**. Budget a native update for that (see Section 2 — this is exactly the kind of change that *does* need an AAB).
- 🚨 **`FOREGROUND_SERVICE_SPECIAL_USE`** (Must-fix #1). For `LiveClassStreamingService`, you already have `microphone|camera` — drop `specialUse` there unless you can prove neither type fits. For `FloatingPollService`, `specialUse` needs a Play Console declaration explaining *exactly* why no standard type applies, plus (often) a demo video.
- 🚨 **`SYSTEM_ALERT_WINDOW`** (Must-fix #2). Decide: is the floating poll overlay essential for students, or can it be an in-app overlay (a React portal inside your own WebView) instead of a system overlay? **An in-app overlay needs no permission and dodges the entire review risk.** Strongly recommend moving the poll inside the WebView unless the poll genuinely must float over the *external* YouTube app.
- ✅ `POST_NOTIFICATIONS`, `WAKE_LOCK`, `VIBRATE`, scoped `READ/WRITE_EXTERNAL_STORAGE` with `maxSdkVersion` — all fine.
- ✅ `uses-feature required="false"` for camera/mic/telephony — good; keeps install base wide and avoids Play filtering.

### 1.5 Ed-tech-specific policy — ⚠️ Payments is the one that matters
**Status: ⚠️ Risky (payments model must hold)**

- 🚨 **Play Billing (Must-fix #3).** Selling access to digital courses/subscriptions **inside** an Android app must use Google Play Billing. You've chosen the **reader-app model** — hide all purchasing in the app, let students buy on the website — which is a **legitimate, allowed** approach. The risks:
  1. **Detection reliability.** `isNativeApp()` must be 100% correct inside the WebView. A false negative = Razorpay checkout renders in-app = violation. Harden detection (Capacitor `Capacitor.isNativePlatform()` + a custom UA/injected flag — don't rely on UA alone).
  2. **No steering CTAs.** Google's anti-steering has loosened, but the safe reader-app posture is: **no "Buy on our website" buttons, no pricing-with-a-link, no nudges** inside the app. Verify every purchase/pricing/upgrade surface (`pricing/page.tsx`, `StickyPurchaseBar`, `CheckoutView`, `SubscriptionManager`, `StudentShell`) is gated.
  3. India note: Play Billing / alternative-billing rules in India have shifted repeatedly (CCI actions, user-choice billing). **Verify the current India policy at submission time** — don't assume last year's rules.
- ✅ **Families policy**: Likely **not** a "Designed for Families" app (your audience is exam-prep students, generally teens/adults, not under-13-targeted). Don't opt into the Families program unless you deliberately target children — it adds heavy requirements. Set a correct content rating (IARC) and target age.
- ✅ **UGC**: If you add community/doubt forums later (Section 3), you'll then need UGC moderation + report/block tooling. Not needed for launch.

---

## Section 2: OTA / Remote-Update Architecture

**Your reality:** Capacitor server mode means **the web app *is* the OTA channel.** You don't need CodePush/Shorebird — those are for React Native/Flutter bundles, and you're neither. Your job is to (a) lean into the web OTA you already have, (b) add Play In-App Updates for the *rare* native change, and (c) add an offline shell so server-mode doesn't bite you.

### 2.1 What's already OTA (no Play review, instant)
Everything served from `ap.atomicpathshala.in`:
- New pages, UI, navigation, screens, flows
- Business logic, tests, PYQ, courses, pricing-page content
- API/backend changes (Vercel/server deploy)
- Bug fixes in React/TS
- Feature flags / remote config (add a `/api/config` the app reads on boot)

This is compliant **because it's sandboxed-WebView JavaScript** (§1.2). Keep it that way.

### 2.2 What still needs an AAB + Play review
Native shell only:
- Capacitor plugin **native** code, new native permissions, `AndroidManifest` changes
- The Java services (`LiveClassStreamingService`, `FloatingPollService`, `AtomicFirebaseMessagingService`)
- `targetSdk`/`minSdk` bumps, app icon, splash, deep-link/app-link config
- Anything touching `android/` or `capacitor.config.ts`

### 2.3 Add Play In-App Updates API (for the rare native update)
Use the **Play App Update** library (via a Capacitor wrapper such as `@capawesome/capacitor-app-update`, or a thin native binding):
- **Flexible update** → use for normal native releases (new targetSdk, a new plugin). Downloads in background, user keeps using the app, prompts to restart. Use this as the default.
- **Immediate update** → use **only** for critical/forced native releases (security fix, a breaking API change, "all clients must be ≥ vX"). Full-screen blocking flow.
- Pair it with a server-driven **minimum-version gate**: your boot `/api/config` returns `minNativeVersion`; if the installed native version is below it, trigger *immediate*; otherwise *flexible*.

### 2.4 Add an offline fallback shell (Must-fix #5)
Server mode's weakness is a blank screen when offline/unreachable. Options:
- Put a minimal **offline.html** + cached brand/splash in `webDir` (`public/`), and have the WebView fall back to it on network failure (Capacitor error handling / a tiny native check).
- Or register a **service worker** (you already have a PWA) so the shell + last-known content load offline. This also strengthens your Minimum-Functionality posture.

### 2.5 Dynamic Feature Modules — ❌ Not for you
DFM delivers **native** modules/resources on demand. Your features are **web**, delivered over the web already. DFM would only matter if you shipped a large native asset (an on-device ML model, big native lib). **Skip it.** (If you ever bundle an offline-download engine with native DRM, revisit.)

### 2.6 CodePush / Shorebird — ❌ Not applicable
Those patch RN/Flutter bundles. You're Capacitor + remote web, so your "CodePush" is literally your Vercel deploy. Don't add them.

### 2.7 Decision matrix

| Change type | Best delivery | Play review? | Reaches users |
|---|---|---|---|
| Content: courses, tests, PYQ, notes | Web deploy | ❌ No | Instantly on reload |
| New screen / UI / navigation | Web deploy | ❌ No | Instantly |
| Business logic, pricing text, flows | Web deploy | ❌ No | Instantly |
| API / backend / DB logic | Server deploy | ❌ No | Instantly |
| Feature flag / kill-switch | Remote config (`/api/config`) | ❌ No | Next boot |
| Pure-JS Capacitor usage (Share, Haptics calls) | Web deploy | ❌ No | Instantly |
| **New native plugin / native code** | New AAB | ✅ Yes | After user updates |
| **New Android permission / FGS / manifest** | New AAB | ✅ Yes | After update |
| **targetSdk / minSdk bump** | New AAB | ✅ Yes | After update |
| **Critical native security fix** | New AAB + **Immediate In-App Update** | ✅ Yes | Forced on next launch |
| App icon / splash / deep links | New AAB | ✅ Yes | After update |

**Rule of thumb for you and Claude:** if the change touches `android/` or `capacitor.config.ts` → AAB. Otherwise → web deploy, instant, no review.

---

## Section 3: Competitive Feature-Gap Analysis (vs Unacademy, PW, Allen)

"My App" columns below are from the codebase, not guesses.

| Feature Category | Atomic Pathshala (actual) | Unacademy | PW (Physics Wallah) | Allen | Gap / Priority |
|---|---|---|---|---|---|
| Live classes | ✅ YouTube embed + LiveKit two-way, floating polls, teacher Windows app | ✅ Native live + chat | ✅ Native live + chat | ✅ Live + chat | **Low** — you're competitive |
| Recorded lectures | ✅ R2 + HLS, watermark, screen protection, speed/quality, resume | ✅ | ✅ | ✅ | **Low** |
| **Offline downloads** | ❌ Streaming only, no offline (checked — no download engine) | ✅ Encrypted downloads | ✅ Encrypted downloads (core selling point) | ✅ | **HIGH** |
| Doubt solving (AI/expert/peer) | ⚠️ AI chat scaffolding (`ai-chat`), no student-facing doubt flow / expert queue | ✅ Doubt + live mentors | ✅ "Doubt engine" + AI | ✅ Doubt app | **HIGH** |
| Test series / PYQ / analytics | ✅ Exams (`ExamRunner`), PYQ bank, interactive quizzes; ⚠️ shallow analytics | ✅ Deep analytics, rank, percentile | ✅ Rank + percentile + comparison | ✅ Strong analytics | **HIGH** (analytics depth) |
| Study material / notes / assignments | ✅ PDF reader, class notes, selection bank | ✅ | ✅ | ✅ | **Medium** |
| AI-powered learning | ⚠️ AI used **teacher-side** (content/question gen: Anthropic+Gemini+OpenAI). Little **student-side** adaptivity | ⚠️ growing | ✅ AI Guru | ⚠️ growing | **HIGH** (student-facing AI) |
| Community / peer / leaderboards | ❌ Not present | ✅ Groups, leaderboards | ✅ Community, battles | ✅ | **Medium** |
| Gamification (streaks/achievements) | ❌ Not present | ✅ | ✅ Streaks, rewards | ⚠️ | **Medium** (retention) |
| Offline access & download quality | ❌ (see above) | ✅ multi-quality | ✅ multi-quality | ✅ | **HIGH** |
| UI/UX smoothness & navigation | ⚠️ WebView-rendered; good player, nav needs Material polish | ✅ native-smooth | ✅ native-smooth | ✅ | **Medium** |
| Pricing / subscription flexibility | ✅ Razorpay, coupons, subscriptions, batch orders | ✅ | ✅ (aggressive low price) | ✅ | **Low** |
| Teacher discovery / batch selection | ✅ Batches, chapter assignment | ✅ Educator-led discovery | ✅ Batch-centric | ✅ Batch-centric | **Low** |

### Top 5 to add (before or soon after launch)
1. **Offline encrypted downloads (HIGH).** This is *the* table-stakes feature for Indian exam-prep; students on metered/patchy data expect it. Non-trivial in a WebView app — needs a **native download + encrypted storage layer** (and this is a legit native feature that justifies an AAB and even a DFM later). Rationale: #1 reason students pick PW/Allen; its absence will show in reviews immediately.
2. **Student-facing AI doubt-solving / study companion (HIGH).** You already pay for Anthropic + Gemini + OpenAI for *teacher* tooling — extend it to students: photo-a-question → step solution, "explain this slide," concept Q&A. Rationale: cheap differentiation on infra you already own; directly attacks PW's "AI Guru."
3. **Real test analytics: rank, percentile, accuracy, time-per-question, weak-topic map (HIGH).** You have exams and a question bank; the gap is the post-test *insight* layer. Rationale: analytics is the stickiest part of test series and is pure web (instant OTA, no Play review).
4. **Gamification + streaks + leaderboards (MEDIUM).** Daily streak, XP for watch/test completion, batch leaderboards. Rationale: retention/DAU; all web-layer, ships OTA.
5. **Doubt/discussion community with moderation (MEDIUM).** Batch-scoped Q&A threads. Rationale: peer retention + reduces support load. Note: adds UGC-moderation policy obligations (report/block) — plan that in.

---

## Section 4: UI/UX Redesign Recommendations (Material + ed-tech)

### Navigation
- **Bottom navigation, max 4–5 destinations** (Material 3): Home · Courses · Live/Schedule · Tests · Profile. You currently route across many `(student)` pages — consolidate into a bottom-nav IA so there's no drawer-digging. Reduces decision fatigue.
- Use a persistent **"Resume / Continue"** entry on Home as the primary CTA.
- Keep the **FloatingMiniPlayer** (you have it) — it's a strong pattern; make sure it survives tab switches.

### Learning-flow UX
- **Continue where you left off:** you store resume in `localStorage` (`atomic_progress_*`). Problem: it's **per-device only.** Move resume + watch progress **server-side** (you already have a watch heartbeat) so a student resumes across phone/web. High impact, web-only change.
- **Progress markers:** chapter/subject completion rings, "3/12 lectures," test-readiness meter.
- **Test-feedback loop:** immediately after a test → score, correct/incorrect with solutions (you have `StandardSolutionView`), and a "revise these 3 weak topics → watch these lectures" bridge back into content.

### Gamification (integrated, not bolted on)
- Streak tied to **actual learning** (a lecture watched ≥X% or a test attempted), not just app-open.
- Leaderboards **scoped to the batch** (peers they know) beat global boards for motivation.
- Achievements that unlock *content value* (e.g., a bonus PYQ set), not just badges.

### Accessibility & performance
- **Touch targets ≥ 48dp**; your player's control buttons (`w-7 h-7` ≈ 28px) are below Material's minimum — bump to 44–48px for the primary controls.
- **Low-end devices:** server-mode WebView + large pages can jank. Add route-level code-splitting, lazy-load the heavy editors (KaTeX, pdf.js, tesseract, openchemlib are big) off the student critical path.
- **Replay buffering:** you already expose quality; add an **auto "Data saver" default** on mobile data and a visible buffering state (you have `isBuffering`).
- **Captions:** re-enable CC availability (you currently `unloadModule`) for accessibility.
- Honor `prefers-reduced-motion`; ensure color contrast on the dark `#090D16` theme meets WCAG AA.

### 3 screens to redesign first (max impact)
1. **Home / Dashboard** — it's the first screen (`appStartUrl = /dashboard`). Make it a single-glance "what do I do now": Continue, Today's live, Pending tests, Streak. Highest leverage on retention + review scores.
2. **Video watch screen** — your best asset; finish it: fix touch-target sizes, remove the YouTube crop (§1.1), server-side resume, add Data-saver.
3. **Test + Results** — close the loop (score → solutions → weak-topic → back to content). This converts "test taken" into "studied again."

---

## Section 5: Phased Implementation Roadmap

Effort: **S** ≈ ≤2 days · **M** ≈ ~1 week · **L** ≈ multi-week. "Claude" = I can code/config it with you.

### Phase 0 — Pre-launch compliance (do before you hit Submit)
| Task | Effort | Claude can help |
|---|---|---|
| Drop redundant `specialUse` on `LiveClassStreamingService`; keep `microphone\|camera` (Must-fix #1) | S | ✅ edit manifest |
| Move the floating poll **inside the WebView** (React overlay) to remove `SYSTEM_ALERT_WINDOW` + `FloatingPollService` specialUse — or write the Console justification if it must stay (Must-fix #2) | M | ✅ both paths |
| Harden `isNativeApp()` (use `Capacitor.isNativePlatform()` + injected flag) and audit **every** purchase/pricing surface is gated (Must-fix #3) | M | ✅ audit + fix |
| Remove the YouTube branding crop in the recorded player (Must-fix #4) | S | ✅ |
| Offline fallback shell / service worker (Must-fix #5) | M | ✅ |
| Data safety form + privacy policy itemizing all collection incl. watermark PII | S | ✅ draft policy + form map |
| Content rating (IARC), confirm **not** Families-targeted | S | ✅ guidance |
| Re-enable captions availability | S | ✅ |

### Phase 1 — Launch-ready OTA hardening
| Task | Effort | Claude |
|---|---|---|
| Add Play **In-App Updates** (flexible default, immediate for critical) | M | ✅ |
| Server **remote config** `/api/config` with `minNativeVersion` kill-switch + feature flags | S | ✅ |
| Move **watch progress / resume to server-side** (cross-device) | M | ✅ |
| Bigger player touch targets + Data-saver default | S | ✅ |

### Phase 2 — Competitive parity
| Task | Effort | Claude |
|---|---|---|
| **Offline encrypted downloads** (native download + encrypted store; this *is* a legit AAB/native feature) | L | ✅ design + native glue |
| **Test analytics**: rank, percentile, accuracy, time/question, weak-topic map (web, instant OTA) | L | ✅ |
| **Student AI doubt-solver** on your existing Anthropic/Gemini/OpenAI infra | M | ✅ |
| Home/Dashboard redesign (bottom nav, Continue, Today) | M | ✅ |

### Phase 3 — Differentiation
| Task | Effort | Claude |
|---|---|---|
| Adaptive AI study companion (personalized next-step, spaced revision) | L | ✅ |
| Gamification: streaks, XP, batch leaderboards | M | ✅ |
| Batch-scoped doubt/discussion community + moderation/report-block (UGC policy) | L | ✅ |
| API 36 (Android 16) targetSdk bump when Play requires it (~Aug 2026) | S | ✅ |

---

### Bottom line
You are **closer to launch-ready than most WebView ed-tech apps** — Referer is correct, targetSdk is current, and you've already built the reader-app payment model that sinks most Indian ed-tech submissions. The **five Must-fixes** (two foreground-service/overlay permissions, purchase-gating reliability, the YouTube branding crop, and an offline shell) are what stand between you and a clean review. Your OTA story is genuinely a strength: server-mode Capacitor means almost everything ships instantly without Play review — lean into it, and reserve the AAB for the handful of native changes in the decision matrix.
