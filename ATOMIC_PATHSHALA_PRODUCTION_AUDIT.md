# Atomic Pathshala — Production Feature Audit & AI Question Generation Failure Investigation

**Audit Date:** 2026-12-13 (IST)  
**Repository:** `atomicpathshalatech/Atomic-pathshala-web-portel` (`c:\Users\firoz\OneDrive\Desktop\atomic-ops`)  
**Production Target:** `https://ap.atomicpathshala.in` (Vercel Project `prj_GqD4cMG4GoNRC6KhdDPxRvUguFpS`)  
**Production Deployment:** `dpl_C5t8FCV4nv7YHjpMV1uHUUNhA9rq` (`n3z82bnkd`, `Ready`, created `2026-12-13 10:46:04 IST`, matching `origin/main` `fd77c53`)  
**Local Workspace Branch:** `feat/goals-grants-offline` at `04d29ae` (3 local commits ahead of `576640d`; missing PR #95 `fd77c53`; 1 uncommitted modification in `desktop/teacher/package.json`)  
**Database:** PostgreSQL at `db.nsubtmwavgzfyxuhlmjx.supabase.co:5432` — `74 migrations found in prisma/migrations`, `Database schema is up to date!`

---

## 1. Executive Summary

This investigation-only audit evaluated **17 recently developed features/fixes** across the latest development cycle (PRs #85–#95 on `origin/main`, local branch `feat/goals-grants-offline`, and uncommitted workspace changes) and performed an end-to-end root cause analysis of the **student Question Practice AI generation failure** on `https://ap.atomicpathshala.in`.

### Key Findings
1. **Production Deployment State (`VERIFIED`):** Production (`ap.atomicpathshala.in`) is running `origin/main` at commit `fd77c53` (PR #95, deployed `2026-12-13 10:46:04 IST`). All 74 Prisma migrations (including `20261213130000_goals_features` from the unmerged local branch) are already applied to the shared Supabase PostgreSQL database.
2. **Local vs. Production Drift (`VERIFIED`):** The local workspace is on `feat/goals-grants-offline` (`04d29ae`), which contains 3 unmerged/undeployed commits (Goal→Batch→Feature graph, Manual Access Grant reconciliation, and Offline PDF Caching) and lacks PR #95 (`feat/solution-voiceover-admin`).
3. **AI Question Practice Failure — Confirmed Root Causes (`VERIFIED`):**
   - **Code Defect (`src/lib/ai/gemini-models.ts:139-162`):** `usableKeys()` hardcodes `isKnownZeroQuota` to blacklist all 11 keys in `GEMINI_API_KEY` and hardcodes `isKnownHealthy` to whitelist only the 2 keys in `GEMINI_API_KEYS` (`...9XCwuA`, `...tZdgbw`), which are themselves failing. PR #88 removed this hardcoded list from `GeminiKeyManager` (`src/lib/ai/gemini-key-manager.ts`), but missed `usableKeys()` in `gemini-models.ts`, which is what `/api/ai-chat/quiz` uses.
   - **Production Key Failures (`VERIFIED` via Vercel logs):** Live production logs (`2026-12-13 12:41:49` & `12:42:53 IST`) show **all 13 Gemini keys** in production (`...CwuA`, `...dgbw`, and all 11 `GEMINI_API_KEY` entries `...1XGw` through `...dbcw`) triggering `isDeadKeyError()` (`[gemini] key AQ.A…XXXX is blocked/invalid — skipping it for 6 h`).
   - **Silent Error Swallowing & Bank Fallback (`src/app/api/ai-chat/quiz/route.ts:50-58, 284-296`):** `withBudget()` converts rejected AI promises into `null`, hiding the underlying Gemini failure. When `QuestionBank` has matching rows, the endpoint silently serves stale bank questions (`[quiz] 5/5 questions filled from the bank (AI short)`); when `QuestionBank` has 0 matches (e.g., specific chapter/language filters), it returns **HTTP 502**.
   - **No Cross-Provider Fallback (`src/lib/ai-chat/gemini.ts:377-448`):** `generateQuizQuestions()` is Gemini-only and ignores `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and `GROQ_API_KEY` despite all three being configured in Vercel Production.
   - **Broken Answer Persistence (`src/lib/ai-chat/atomicGuruPipeline.ts:356-357, 400, 419`):** Live production logs confirm `POST /api/ai-chat/quiz/answer` is crashing with **HTTP 500** (`PrismaClientValidationError`) because `formatStructuredSolution()` returns an **Object** that is passed to `QuizAttemptAnswer.solution` (`String?`).
   - **Database Pool Exhaustion & `NODE_ENV` Misconfiguration (`VERIFIED`):** Production logs show recurring `PrismaClientKnownRequestError P2024` (connection pool timeout, `connection_limit: 5, timeout: 10`) and `Warning: NODE_ENV was incorrectly set to "development", this value is being overridden to "production"`.

---

## 2. Repository and Environment Overview

| Attribute | Local Workspace | Production (`ap.atomicpathshala.in`) |
|---|---|---|
| **Git Branch / Commit** | `feat/goals-grants-offline` @ `04d29ae` | `origin/main` @ `fd77c53` (PR #95) |
| **Framework / Runtime** | Next.js 14.2.5, React 18.3.1, Prisma 5.17.0 | Next.js 14.2.5 on Vercel (`bom1` region, Node 24.x) |
| **Database** | `db.nsubtmwavgzfyxuhlmjx.supabase.co:5432` (74/74 migrations) | Same Supabase Postgres instance |
| **Vercel Deployment ID** | N/A | `dpl_C5t8FCV4nv7YHjpMV1uHUUNhA9rq` (`Ready`, `2026-12-13 10:46:04 IST`) |
| **Uncommitted Changes** | `desktop/teacher/package.json` (`dist:store` appx config) | None |
| **Vercel `NODE_ENV`** | `.env` | Set to `"development"` in Vercel Env (overridden at runtime with warning) |

---

## 3. Recently Developed Feature Inventory

| # | Feature Name | Purpose | Key Files / Modules | PR / Commit |
|---|---|---|---|---|
| 1 | **Play Class / Watch Redirect Fix (§1)** | Resolve class video by `classId`, remove silent redirect to `/schedule` | `src/app/(student)/watch/[lectureId]/page.tsx`, `src/lib/schedule/class-video.ts` | PR #85 (`dd941a3`) |
| 2 | **Unified YouTube Player Channels (§2)** | Broadcast go-live notice on both schedule and session Pusher channels | `src/lib/live-class/notify-students.ts`, `broadcast/route.ts`, `map-youtube/route.ts` | PR #85 (`dd941a3`) |
| 3 | **Real Per-Question Test Dwell Timing (§3)** | Track wall-clock per-question dwell time without background drift | `src/lib/test-engine/dwell.ts`, `ExamRunner.tsx`, `submit/route.ts`, `answers/route.ts` | PR #85 (`dd941a3`) |
| 4 | **Live Test Lock & Question Corrections (§4)** | Lock attempted tests (409), record corrections, retroactively re-score/bonus | `20261210120000_question_corrections`, `question-corrections.ts`, `correction/route.ts` | PR #85 (`dd941a3`) |
| 5 | **One-Slide-Per-Question PPT Export (§5)** | Generate PPTX from Test, DPP, Exercise, or Question Bank by ID | `src/app/api/team/ppt/generate/route.ts`, `ppt-source.ts`, `ppt-render.ts` | PR #85 (`dd941a3`) |
| 6 | **Teacher Solution Voice-Over Playback (§6)** | Play uploaded `.mp3/.wav/.flac` teacher audio instead of narrator | `20261211120000_solution_voice_over`, `SolutionSpeechPlayer.tsx`, `solution-audio/route.ts` | PR #85 (`dd941a3`) |
| 7 | **Admin Solution Voice-Over Upload UI (§6 UI)** | Admin/team UI for uploading and managing solution voice-overs | `SolutionVoiceOverManager.tsx`, `QuestionFullReviewWorkspace.tsx` | PR #95 (`fd77c53`) |
| 8 | **App-Wide Crash Hardening & Error Boundaries** | Wrap public Prisma queries in `safe()` + route-group `error.tsx` boundaries | `src/lib/safe-query.ts`, `SectionError.tsx`, 6 `error.tsx` files, 7 public pages | PR #86 (`61a6ef2`) |
| 9 | **Missing RBAC Constants, Non-Orphan Filter & React #310 Fix** | Add `SYSTEM_VIEW`/`SYSTEM_MANAGE`/`CONTRACT_UPDATE`, null-safe schedule filter, hoist hook | `src/lib/rbac/permissions.ts`, `orphan-cleanup.ts`, `StudentShell.tsx` | PR #87 (`0aacc9a`) |
| 10 | **Gemini Key Quota Rotation Fix** | Remove hardcoded key blacklist in `GeminiKeyManager` | `src/lib/ai/gemini-key-manager.ts` | PR #88 (`163dbf9`) |
| 11 | **PPT Complex Math Image Rendering** | Render complex LaTeX formulas as PNG images in PPTX exports | `src/lib/questions/latex-image.ts`, `ppt-render.ts`, `mathjax-full` | PR #89 (`ab9fc96`) |
| 12 | **NCERT Reader Local PDF.js Assets** | Serve pdf.js cmaps and fonts locally instead of CDN | `scripts/copy-pdf-worker.js`, `NcertOriginalPageViewer.tsx`, `NcertAdminClient.tsx` | PR #90 (`8c6dca9`) |
| 13 | **Gemini Free-First Generic Student Error** | Mask AI quota/balance details from students | `src/lib/ai/gemini-key-manager.ts`, `ncert/.../start/route.ts` | PR #91 (`e097b74`) |
| 14 | **AI Router & Live Budget Status (Content Studio)** | Live spend tracking and ROLE-scope budget fix for Content Studio | `src/lib/ai-studio/budget.ts`, `budgets/route.ts`, `providers/page.tsx` | PR #92 (`576640d`) |
| 15 | **RAG pgvector Foundation (Phase 1)** | `RagChunk` pgvector table + embedding & ANN retrieval helpers | `20261213120000_add_rag_chunk`, `src/lib/ai-rag/{embeddings,index-chunk,retrieve}.ts` | PR #93 (`02252e9`) |
| 16 | **Goal → Batch → Feature Entitlement Graph (Point 6)** | First-class `Goal`, `GoalBatch`, `Feature`, `BatchFeature`, `GoalFeature` models + resolver | `20261213130000_goals_features`, `prisma/seed-goals.ts`, `src/lib/goals/resolver.ts` | Local `b51d13f` |
| 17 | **Manual Access Grant Reconciliation & Audit (Point 10)** | Mint reconciled `MANUAL` `BatchOrder` on manual enrollment/grant | `src/lib/batch/manual-grant.ts`, `batches/[id]/students/route.ts`, `enroll/route.ts`, `students/route.ts` | Local `e374628` |
| 18 | **Offline PDF Caching & Downloads Nav (Point 5)** | IndexedDB PDF blob cache (30-day TTL) + `DownloadsList` + bottom nav tab | `src/lib/offline/pdf-cache.ts`, `DownloadsList.tsx`, `downloads/page.tsx`, `StudentShell.tsx` | Local `04d29ae` |
| 19 | **Desktop Teacher Microsoft Store Packaging** | Add `dist:store` (`appx`) target with placeholder Partner Center IDs | `desktop/teacher/package.json` | Uncommitted |

---

## 4. Category A: Fully Working and Production Deployed Features

| Feature | Supporting Evidence | Confidence |
|---|---|---|
| **Play Class / Watch Redirect Fix (§1)** | Merged in PR #85 (`dd941a3`); deployed in `n3z82bnkd`. 5/5 local tests pass (`tests/play-class-recorded-redirect.test.ts`). | `VERIFIED` |
| **Unified YouTube Player Channels (§2)** | Merged in PR #85 (`dd941a3`); deployed in `n3z82bnkd`. 3/3 local tests pass (`tests/unified-youtube-player-channels.test.ts`). | `VERIFIED` |
| **Real Per-Question Test Dwell Timing (§3)** | Merged in PR #85 (`dd941a3`); deployed in `n3z82bnkd`. Tests pass (`tests/series-timing-and-integrity.test.ts`). | `PARTIALLY VERIFIED` |
| **Live Test Lock & Question Corrections (§4)** | Merged in PR #85 (`dd941a3`); migration `20261210120000_question_corrections` applied; 12/12 local tests pass (`tests/question-corrections.test.ts`). | `VERIFIED` |
| **One-Slide-Per-Question PPT Export (§5)** | Merged in PR #85 (`dd941a3`); deployed in `n3z82bnkd`. 10/10 local tests pass (`tests/ppt-any-source.test.ts`). | `VERIFIED` |
| **Teacher Solution Voice-Over Playback (§6) + Admin UI** | Merged in PR #85 (`dd941a3`) & PR #95 (`fd77c53`); migration `20261211120000_solution_voice_over` applied; 7/7 local tests pass (`tests/solution-voice-over.test.ts`). | `VERIFIED` |
| **App-Wide Crash Hardening & Error Boundaries** | Merged in PR #86 (`61a6ef2`); deployed in `n3z82bnkd`. 15/15 local tests pass (`tests/app-crash-hardening.test.ts`). | `VERIFIED` |
| **RBAC Constants, Non-Orphan Filter & React #310 Fix** | Merged in PR #87 (`0aacc9a`); deployed in `n3z82bnkd`. 3/3 filter tests (`tests/non-orphan-notes-filter.test.ts`) + 2/2 hooks tests (`tests/account-menu-hooks-order.test.ts`) pass. | `VERIFIED` |
| **PPT Complex Math Image Rendering** | Merged in PR #89 (`ab9fc96`); deployed in `n3z82bnkd`. 4/4 local tests pass (`tests/ppt-math-image.test.ts`). | `VERIFIED` |
| **NCERT Reader Local PDF.js Assets** | Merged in PR #90 (`8c6dca9`); `postinstall` runs `scripts/copy-pdf-worker.js`; deployed in `n3z82bnkd`. | `PARTIALLY VERIFIED` |
| **AI Router & Live Budget Status (Content Studio)** | Merged in PR #92 (`576640d`); deployed in `n3z82bnkd`. Code complete; runtime UI requires authenticated team session to exercise. | `PARTIALLY VERIFIED` |

---

## 5. Category B: Fully Developed but Undeployed Features

| Feature | Local State | Why Not in Production | Confidence |
|---|---|---|---|
| **Manual Access Grant Reconciliation & Audit (Point 10)** | Complete in `e374628` (`src/lib/batch/manual-grant.ts` + 3 team API routes). | Committed only to local branch `feat/goals-grants-offline`; not merged to `origin/main`. | `VERIFIED` |
| **Offline PDF Caching & Downloads Nav (Point 5)** | Complete in `04d29ae` (`pdf-cache.ts`, `DownloadsList.tsx`, `downloads/page.tsx`, `StudentShell.tsx`, `study-material/[id]/file/route.ts`). | Committed only to local branch `feat/goals-grants-offline`; not merged to `origin/main`. | `VERIFIED` |

---

## 6. Category C: Partially Developed Features

| Feature | What Exists | Missing / Incomplete | Confidence |
|---|---|---|---|
| **RAG pgvector Foundation (Phase 1)** (PR #93, `02252e9`) | Deployed in `n3z82bnkd`; migration `20261213120000_add_rag_chunk` applied; `src/lib/ai-rag/{embeddings,index-chunk,retrieve}.ts` implemented. | **0 callers** anywhere in `src/`. No ingestion/backfill pipeline, no API routes, no UI. `embeddings.ts` uses `readGeminiKeys()[0]` directly without failover. | `VERIFIED` |
| **Goal → Batch → Feature Entitlement Graph (Point 6)** (`b51d13f`) | Schema + migration `20261213130000_goals_features` applied to DB; `prisma/seed-goals.ts` and `src/lib/goals/resolver.ts` created on `feat/goals-grants-offline`. | **0 callers** in `src/`. No API routes or UI consume `studentVisibleFeatureKeys` or `goalsForBatch`; not merged to `origin/main`. | `VERIFIED` |
| **Desktop Teacher Microsoft Store Packaging** | Uncommitted `dist:store` script and `appx` block in `desktop/teacher/package.json`. | Contains placeholder values (`REPLACE_WITH_PARTNER_CENTER_PACKAGE_IDENTITY_NAME`, `CN=REPLACE_WITH_PARTNER_CENTER_PUBLISHER_ID`). | `VERIFIED` |

---

## 7. Category D: Deployed but Broken Features

| Feature | Production Failure Evidence | Confidence |
|---|---|---|
| **Student Question Practice — AI Quiz Generation (`/practice`, `/api/ai-chat/quiz`)** | Live production logs (`2026-12-13 12:41:49`, `12:42:53 IST`) show all 13 Gemini keys failing `isDeadKeyError()`, `withBudget()` swallowing errors, and either silent fallback to `QuestionBank` (`[quiz] 5/5 questions filled from the bank (AI short)`) or HTTP 502 when bank has no match. | `VERIFIED` |
| **Student Question Practice — Answer Recording (`/api/ai-chat/quiz/answer`)** | Live production logs (`2026-12-13 12:42`, `12:45:09 IST`) show recurring HTTP 500 `PrismaClientValidationError` in `prisma.quizAttemptAnswer.upsert()`: `Argument solution: Invalid value provided. Expected String or Null, provided Object.` | `VERIFIED` |
| **Student Quiz Result XP/Profile Update (`/api/ai-chat/quiz-result`)** | Live production logs (`2026-12-13 12:23:38 IST`) show `prisma.userProfile.update()` failing with `Record to update not found` when a student lacks a `UserProfile` row. | `VERIFIED` |
| **Gemini Key Quota Rotation & Free-First Error Handling (PR #88 & PR #91)** | PR #88 fixed `GeminiKeyManager` (`src/lib/ai/gemini-key-manager.ts`), but **missed `usableKeys()` in `src/lib/ai/gemini-models.ts:139-162`**, leaving the hardcoded blacklist/whitelist active for `/api/ai-chat/*` routes. | `VERIFIED` |

---

## 8. Features with Unknown Status

| Feature | Reason Status Is Unknown / Unverified | Confidence |
|---|---|---|
| **Board Exam Hub (`/practice/board-exam`, `/api/ai-chat/board-exam`)** | Calls `generateBoardExamContent()` in `src/lib/ai-chat/gemini.ts`, which shares the same broken `usableKeys()` and dead production Gemini keys. No `/api/ai-chat/board-exam` POST logs appeared in the last 24h window, so runtime failure is strongly suspected/inferred rather than directly observed in logs. | `PARTIALLY VERIFIED` |

---

## 9. Production Deployment Verification

- **Vercel Project:** `atomicpathshalatech/atomic-pathshala-web-portel` (`prj_GqD4cMG4GoNRC6KhdDPxRvUguFpS`), region `bom1`.
- **Active Production Deployment:** `dpl_C5t8FCV4nv7YHjpMV1uHUUNhA9rq` (`Ready`, `2026-12-13 10:46:04 IST`), aliased to `https://ap.atomicpathshala.in`.
- **Commit Alignment:** `origin/main` head `fd77c53` was merged at `2026-12-13 10:46:01 +0530` — matching the production deployment timestamp to within 3 seconds.
- **Database Migration Alignment:** `npx prisma migrate status` against `db.nsubtmwavgzfyxuhlmjx.supabase.co:5432` reports `74 migrations found in prisma/migrations` and `Database schema is up to date!`. Note that `20261213130000_goals_features` (from unmerged branch `feat/goals-grants-offline`) is already applied to the live database.
- **Preview Deployments:** Latest preview `dpl_KTTXvbVXzScHc1N3m3kW9d34EjAK` (`2026-12-13 11:46:41 IST`) is ready on a feature branch.

---

## 10. Question Practice AI Failure — Root Cause Analysis

### End-to-End Request Flow Trace
1. **Student UI (`src/app/(student)/practice/page.tsx` → `src/components/ai-chat/QuizMode.tsx:844-1012`):** User selects Subject/Topic/NCERT mode and clicks Start. `runQuizRequest()` posts to `/api/ai-chat/quiz`.
2. **API Route (`src/app/api/ai-chat/quiz/route.ts:156-369`):** Validates subject/language/level, checks `hasActiveSubscription()` / `DAILY_FREE_LIMIT` (note: `hasActiveSubscription()` in `src/lib/ai-chat/access.ts:58` unconditionally returns `true` at the end), creates a `GenerationJob`, splits into batches of `5`, and calls `withBudget(runBatch(prompt), 55_000)`.
3. **AI Generation (`src/lib/ai-chat/gemini.ts:377-448`):** `generateQuizQuestions()` calls `getApiKeys()` → `readGeminiKeys()` → `usableKeys()` in `src/lib/ai/gemini-models.ts`.
4. **Failure Point #1 — Key Selection (`src/lib/ai/gemini-models.ts:139-162`):** `usableKeys()` blacklists all 11 keys in `GEMINI_API_KEY` and whitelists only `...9XCwuA` and `...tZdgbw` (`GEMINI_API_KEYS`).
5. **Failure Point #2 — Provider API Rejection (Production Logs `12:41:49` & `12:42:53`):** Both `...CwuA` and `...dgbw` fail `isDeadKeyError()`. On subsequent warm requests, `usableKeys()` falls back to the 11 `GEMINI_API_KEY` entries (`...1XGw`..`...dbcw`), and **all 11 also fail `isDeadKeyError()`** in production.
6. **Failure Point #3 — Stale Key Loop (`src/lib/ai-chat/gemini.ts:381, 384-445`):** `apiKeys` is fetched once before the model loop, so dead keys are retried across all 4 models in `GEMINI_FAST_MODELS` before throwing `mapGeminiError(lastError)`.
7. **Failure Point #4 — Silent Error Swallowing & Bank Fallback (`src/app/api/ai-chat/quiz/route.ts:55, 259-296`):** `withBudget()` catches the rejection and returns `null`. The route falls back to `bankQuestions()`. If `QuestionBank` has matching rows, it returns old questions (`[quiz] 5/5 questions filled from the bank (AI short)`); if `QuestionBank` has 0 matches, it returns **HTTP 502**.
8. **Failure Point #5 — Answer Persistence Crash (`src/lib/ai-chat/atomicGuruPipeline.ts:356-357, 400, 419`):** Even when a quiz starts from `QuestionBank`, clicking an option calls `/api/ai-chat/quiz/answer`, which passes an Object from `formatStructuredSolution()` into `QuizAttemptAnswer.solution` (`String?`), causing **HTTP 500** `PrismaClientValidationError`.

### Confirmed Root Causes vs. Suspected Causes

| ID | Root Cause | Location | Status | Severity |
|---|---|---|---|---|
| **RC-1** | `usableKeys()` hardcodes `isKnownZeroQuota` for all 11 `GEMINI_API_KEY` entries and `isKnownHealthy` for broken `9XCwuA`/`tZdgbw`. | `src/lib/ai/gemini-models.ts:139-162` | **CONFIRMED** | **Critical** |
| **RC-2** | All 13 Gemini keys in Vercel Production env (`GEMINI_API_KEYS` + `GEMINI_API_KEY`) fail `isDeadKeyError()` in live production logs. | Vercel Prod Env + `src/lib/ai/gemini-models.ts:56-77` | **CONFIRMED** | **Critical** |
| **RC-3** | `generateQuizQuestions()` is Gemini-only; configured `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY` are never used as fallback. | `src/lib/ai-chat/gemini.ts:377-448` | **CONFIRMED** | **High** |
| **RC-4** | `withBudget()` swallows `runBatch()` errors (`resolve(null)`), masking root cause and returning 502 or stale bank questions. | `src/app/api/ai-chat/quiz/route.ts:50-58` | **CONFIRMED** | **High** |
| **RC-5** | `generateQuizQuestions()` caches `apiKeys` once outside the model loop, retrying dead keys across all 4 models. | `src/lib/ai-chat/gemini.ts:381-445` | **CONFIRMED** | **Medium** |
| **RC-6** | `recordQuizAnswer()` passes an Object (`formatStructuredSolution()`) to `QuizAttemptAnswer.solution` (`String?`), crashing `/api/ai-chat/quiz/answer` with HTTP 500. | `src/lib/ai-chat/atomicGuruPipeline.ts:356-357` | **CONFIRMED** | **Critical** |
| **RC-7** | Exact Google-side reason (402 depleted vs. 403 project denied vs. 401 revoked) for each of the 13 production keys is masked by `markKeyDead()` logging. | Google Cloud / AI Studio billing & key console | **SUSPECTED (External Verification Needed)** | **Critical** |

---

## 11. API Provider and Key Configuration Audit

| Provider | Env Variable(s) | Local `.env` | Vercel Production | Runtime Status |
|---|---|---|---|---|
| **Google Gemini** | `GEMINI_API_KEY` | 11 keys (`...av1XGw`..`...Dpdbcw`; 9 healthy in `audit_keys_summary.json`, 2 zero-quota) | Present (created `99d ago`) | **FAILED** — All 11 logged `blocked/invalid` in prod (`12:42:53`) |
| **Google Gemini** | `GEMINI_API_KEYS` | 2 keys (`...9XCwuA`, `...tZdgbw`; `UNKNOWN_ERROR` in `audit_keys_summary.json`) | Present (created `99d ago`) | **FAILED** — Both logged `blocked/invalid` in prod (`12:41:49`) |
| **OpenAI** | `OPENAI_API_KEY` | Not in `.env` | Present (`Secret`, `48d ago`) | **UNUSED** by `/api/ai-chat/quiz` |
| **Anthropic** | `ANTHROPIC_API_KEY` | Not in `.env` | Present (`Secret`, `48d ago`) | **UNUSED** by `/api/ai-chat/quiz` |
| **Groq** | `GROQ_API_KEY` | Not in `.env` | Present (`Secret`, `48d ago`) | **UNUSED** by `/api/ai-chat/quiz` |

---

## 12. Local vs Production Comparison

| Feature / Area | Local Status (`feat/goals-grants-offline`) | Production Status (`origin/main` `fd77c53`) | Deployment Gap | Runtime Status |
|---|---|---|---|---|
| **PR #95 (Admin Voice-Over UI)** | Missing (not merged into local branch) | Deployed (`n3z82bnkd`) | Local behind `origin/main` | `VERIFIED` |
| **Point 6 (Goals → Batches → Features)** | Schema + `resolver.ts` + `seed-goals.ts` (0 callers) | DB migration applied; code absent | Unmerged branch | `PARTIALLY VERIFIED` |
| **Point 10 (Manual Grant Audit)** | Complete (`manual-grant.ts` + 3 routes) | Absent | Unmerged branch | `UNVERIFIED` |
| **Point 5 (Offline PDF Cache + Nav)** | Complete (`pdf-cache.ts`, `DownloadsList.tsx`) | Old `/downloads` page only | Unmerged branch | `UNVERIFIED` |
| **Gemini Key Pool (`GEMINI_API_KEY`)** | 9/11 keys healthy in `audit_keys_summary.json` | All 11 keys failing `isDeadKeyError()` | Vercel env stale or keys blocked | `FAILED` |
| **`NODE_ENV` Configuration** | Local `.env` | `NODE_ENV="development"` in Vercel Env | Misconfigured in Vercel | `FAILED` (overridden with warning) |

---

## 13. Severity-Based Issue List

1. **[CRITICAL]** All 13 Gemini API keys in production fail `isDeadKeyError()`, completely halting AI question generation (`ap.atomicpathshala.in`).
2. **[CRITICAL]** `usableKeys()` in `src/lib/ai/gemini-models.ts:139-162` hardcodes a stale blacklist/whitelist that blocks 11 keys and prioritizes 2 broken keys.
3. **[CRITICAL]** `recordQuizAnswer()` in `src/lib/ai-chat/atomicGuruPipeline.ts:356-357` passes an Object to `QuizAttemptAnswer.solution` (`String?`), causing HTTP 500 on `/api/ai-chat/quiz/answer`.
4. **[HIGH]** `withBudget()` in `src/app/api/ai-chat/quiz/route.ts:50-58` silently swallows AI errors; `generateQuizQuestions()` has no OpenAI/Anthropic/Groq fallback.
5. **[HIGH]** Recurring `P2024` database connection pool timeouts (`connection_limit: 5, timeout: 10`) in Vercel production logs.
6. **[MEDIUM]** `NODE_ENV` is set to `"development"` in Vercel Production environment variables.
7. **[MEDIUM]** `prisma.userProfile.update()` in `/api/ai-chat/quiz-result` throws when `UserProfile` row is missing.
8. **[LOW]** Uncommitted placeholder `appx` Store IDs in `desktop/teacher/package.json`.

---

## 14. Recommended Fixes

1. **Restore Working Gemini Keys in Vercel Production:** Audit the 13 keys in Vercel (`GEMINI_API_KEY`, `GEMINI_API_KEYS`), remove/replace depleted or denied keys, and sync healthy keys (verified via `scripts/audit_all_keys.ts`) to Vercel Production.
2. **Fix `usableKeys()` (`src/lib/ai/gemini-models.ts:139-162`):** Remove the hardcoded `isKnownHealthy` and `isKnownZeroQuota` lists (matching the fix already made in `GeminiKeyManager` in PR #88) and rely solely on runtime `isKeyDead()` / `isQuotaOut()`.
3. **Log Underlying Error in `markKeyDead()` & Add Multi-Provider Fallback:** Log the redacted HTTP status/reason on dead-key detection, and route `generateQuizQuestions()` through a multi-provider fallback (OpenAI / Anthropic / Groq) when all Gemini keys fail.
4. **Fix `recordQuizAnswer()` (`src/lib/ai-chat/atomicGuruPipeline.ts:356-357`):** Serialize `formatStructuredSolution(questionRecord)` with `JSON.stringify(structured)` (or extract `structured.solution`) before writing to `QuizAttemptAnswer.solution` (`String?`).
5. **Fix `withBudget()` Error Reporting (`src/app/api/ai-chat/quiz/route.ts`):** Log the actual error before returning `null` so production failures are observable.
6. **Fix Vercel `NODE_ENV` & DB Pool:** Remove `NODE_ENV=development` from Vercel Env (let Next.js/Vercel manage it) and increase `connection_limit` / use Supabase transaction pooler (`pgbouncer=true`) in `DATABASE_URL`.
7. **Reconcile Branches:** Merge `origin/main` (PR #95) into `feat/goals-grants-offline`, finish wiring Point 6 (`src/lib/goals/resolver.ts`), and open PRs for Points 5, 6, and 10.

---

## 15. Deployment Readiness Checklist

- [ ] Replace/verify `GEMINI_API_KEY` and `GEMINI_API_KEYS` in Vercel Production & Preview.
- [ ] Remove hardcoded key lists from `src/lib/ai/gemini-models.ts` (`usableKeys`).
- [ ] Fix `QuizAttemptAnswer.solution` serialization in `src/lib/ai-chat/atomicGuruPipeline.ts`.
- [ ] Fix `UserProfile` upsert in `src/lib/ai-chat/gamification.ts` (`quiz-result`).
- [ ] Remove `NODE_ENV=development` override from Vercel Environment Variables.
- [ ] Verify Supabase `DATABASE_URL` pooler settings (`connection_limit` > 5).
- [ ] Run full regression suite + `npm run typecheck` + `npm run build` after merging `origin/main`.

---

## 16. Test Cases Required Before Release

1. **Quiz Generation — Live AI Path:** `POST /api/ai-chat/quiz` with `{ subject: "Biology", topic: "Cell Cycle", questionCount: 5, language: "english" }` returns 5 AI-generated questions (none prefixed `bank-`) and HTTP 200.
2. **Quiz Generation — Key Failover:** Unit test mocking `usableKeys()` with 1 dead key (`403`/`402`) + 1 healthy key confirms automatic rotation without 6h lockout of healthy keys.
3. **Quiz Answer Persistence:** `POST /api/ai-chat/quiz/answer` for a persisted `PracticeQuizQuestion` with structured solution fields succeeds with HTTP 200 and stores `QuizAttemptAnswer.solution` as a string.
4. **Quiz Result Submission (No Profile):** `POST /api/ai-chat/quiz-result` for a user without a `UserProfile` row succeeds without `Record to update not found`.
5. **Manual Grant & Offline Downloads:** Integration tests for `ensureManualGrantOrder` and `pdf-cache.ts` before merging `feat/goals-grants-offline`.

---

## 17. Evidence and Confidence Level for Every Major Finding

| Finding | Evidence Source | Label |
|---|---|---|
| Production is running `origin/main` `fd77c53` (`dpl_C5t8FCV4nv7YHjpMV1uHUUNhA9rq`) | `vercel inspect`, `git log origin/main` timestamps | `VERIFIED` |
| All 74 Prisma migrations are applied to Supabase DB | `npx prisma migrate status` output | `VERIFIED` |
| `usableKeys()` hardcodes broken keys & blacklists 11 keys | Direct read of `src/lib/ai/gemini-models.ts:139-162` + `audit_keys_summary.json` | `VERIFIED` |
| All 13 Gemini keys fail `isDeadKeyError()` in production | `vercel logs --environment production --query "/api/ai-chat"` (`12:41:49`, `12:42:53`) | `VERIFIED` |
| `/api/ai-chat/quiz/answer` crashes with `PrismaClientValidationError` | `vercel logs` (`12:45:09`) + `atomicGuruPipeline.ts:356-357` + `schema.prisma:6590` | `VERIFIED` |
| DB pool timeouts (`P2024`) & `NODE_ENV=development` warning in prod | `vercel logs --level error` + `vercel env ls` | `VERIFIED` |
| 61 local regression tests for PRs #85–#89 pass | `node --import tsx --test ...` (40/40 + 21/21 pass) | `VERIFIED` |
| Exact Google Cloud billing/key status for prod keys | `markKeyDead()` masks HTTP status; no Google Cloud Console access | `UNVERIFIED` |
