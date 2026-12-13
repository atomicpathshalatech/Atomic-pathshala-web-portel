# Atomic Pathshala — Production Audit Executive Summary

**Date:** 2026-12-13 (IST) | **Production:** `https://ap.atomicpathshala.in` (`fd77c53`, PR #95) | **Local:** `feat/goals-grants-offline` (`04d29ae`)

## Summary Table

| Feature | Implementation | Local Tests | Production Deployment | Production Runtime | Status |
|---|---|---|---|---|---|
| Play Class / Watch Fix (§1) | Complete | Pass (5/5) | Deployed (`fd77c53`) | Healthy | **Category A** |
| Unified YouTube Player (§2) | Complete | Pass (3/3) | Deployed (`fd77c53`) | Healthy | **Category A** |
| Per-Question Dwell Timing (§3) | Complete | Pass | Deployed (`fd77c53`) | Healthy | **Category A** |
| Test Lock & Corrections (§4) | Complete | Pass (12/12) | Deployed (`fd77c53`) | Healthy | **Category A** |
| PPT Export Any Source (§5) | Complete | Pass (10/10) | Deployed (`fd77c53`) | Healthy | **Category A** |
| Solution Voice-Over (§6 + Admin UI) | Complete | Pass (7/7) | Deployed (`fd77c53`) | Healthy | **Category A** |
| Crash Hardening & Error Boundaries | Complete | Pass (15/15) | Deployed (`fd77c53`) | Healthy | **Category A** |
| RBAC Constants / Schedule Filter / React #310 | Complete | Pass (5/5) | Deployed (`fd77c53`) | Healthy | **Category A** |
| PPT Complex Math Images | Complete | Pass (4/4) | Deployed (`fd77c53`) | Healthy | **Category A** |
| NCERT Local PDF.js Assets | Complete | Not run | Deployed (`fd77c53`) | Unverified | **Category A** |
| AI Router & Live Budget Status | Complete | Not run | Deployed (`fd77c53`) | Unverified | **Category A** |
| Manual Access Grant Audit (Point 10) | Complete | None | Not deployed | N/A | **Category B** |
| Offline PDF Caching + Nav (Point 5) | Complete | None | Not deployed | N/A | **Category B** |
| RAG pgvector Foundation (Phase 1) | Foundation only (0 callers) | None | Deployed (`fd77c53`) | Unused | **Category C** |
| Goal → Batch → Feature Graph (Point 6) | Schema + resolver (0 callers) | None | DB migrated only | Unused | **Category C** |
| Desktop Teacher Store Packaging | Placeholder IDs | None | Not deployed | N/A | **Category C** |
| **Student Question Practice (AI Quiz + Answer)** | Broken key filter + Object→String bug | None | Deployed (`fd77c53`) | **Failing (502/500)** | **Category D** |
| **Gemini Key Quota Rotation (PR #88/91)** | Fixed `GeminiKeyManager`, missed `usableKeys()` | None | Deployed (`fd77c53`) | **Failing** | **Category D** |
| Board Exam Hub (`/practice/board-exam`) | Shares broken `usableKeys()` | None | Deployed (`fd77c53`) | Suspected failing | **Category E** |

## Why AI Question Generation Is Failing in Production
1. **`src/lib/ai/gemini-models.ts:139-162` (`usableKeys()`):** Hardcodes a stale blacklist (`isKnownZeroQuota`) against all 11 `GEMINI_API_KEY` entries and prioritizes only `...9XCwuA` / `...tZdgbw` (`GEMINI_API_KEYS`), which are failing.
2. **Production Gemini Keys Failing (`VERIFIED` via Vercel logs):** Live logs at `12:41:49` and `12:42:53 IST` confirm all 13 Gemini keys in production trigger `isDeadKeyError()` (`blocked/invalid — skipping it for 6 h`).
3. **Silent Swallowing & No Cross-Provider Fallback:** `withBudget()` (`src/app/api/ai-chat/quiz/route.ts:55`) converts errors to `null`, falling back to `QuestionBank` or returning HTTP `502`. Configured `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and `GROQ_API_KEY` in Vercel are never used.
4. **Secondary HTTP 500 on Answer Submit:** `recordQuizAnswer()` (`src/lib/ai-chat/atomicGuruPipeline.ts:356-357`) passes an Object to `QuizAttemptAnswer.solution` (`String?`), causing `PrismaClientValidationError` in production.

## Immediate Priority Actions
1. **Sync & verify healthy Gemini keys in Vercel Production** (`GEMINI_API_KEY` / `GEMINI_API_KEYS`).
2. **Remove hardcoded key lists from `usableKeys()`** in `src/lib/ai/gemini-models.ts`.
3. **Fix `QuizAttemptAnswer.solution` serialization** in `src/lib/ai-chat/atomicGuruPipeline.ts`.
4. **Remove `NODE_ENV=development`** from Vercel Environment Variables and address `P2024` DB pool timeouts.
5. **Add OpenAI/Anthropic/Groq fallback** to `generateQuizQuestions()` and error logging in `withBudget()`.
