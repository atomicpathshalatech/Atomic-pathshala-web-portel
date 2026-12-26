# Atomic Question Bank (NEET 2027) — Audit, Root-Cause & Architecture

**Type:** Read-only audit + root-cause analysis + architecture proposal. **No application code, schema, or prompts were modified.**
**Date:** 2026-12-25
**Scope:** `atomic-ops` (Next.js 14 App Router, Prisma, PostgreSQL/Neon, multi-provider AI). Response to the pasted "ATOMIC QUESTION BANK" brief, Phases 1–3 only. Implementation (Phase 4) is **not** started — awaiting your go-ahead.

Confidence legend: **Confirmed** (read directly in code) · **Strong** (code strongly implies) · **Partial** (exists but not to the brief's bar) · **Gap** (not found in audited scope).

---

## 0. Headline finding — read this first

**The system the brief asks us to "build" largely already exists.** This repo already has multi-PDF extraction, 9+ AI generation pipelines, a multi-model QC/validation engine, bilingual authoring with a stable answer-key model, source-traceability fields, and test/DPP delivery. A detailed, evidence-based audit of the generation stack was completed **6 days ago** (`AI_QUESTION_GENERATION_SYSTEM_AUDIT.md`, 2026-12-19), and the codebase has **already fixed several of that audit's findings** since then (difficulty estimator, citation verification, draft-eligibility gate).

So the real work is **not** a greenfield build. It is:

1. **Module 5 (critical production bug): make answer-key ↔ solution consistency a single enforced invariant** across all question types, both question stores, and every write + serve path. Today it is enforced only *partially* and *in places*. This is the highest-value, lowest-risk fix.
2. **A single orchestrated "Atomic Question Bank" workflow** (the brief's Module 8 15-step flow + Module 2 coverage matrix) that stitches the existing pieces into one admin surface — rather than re-implementing the pieces.

Everything below is evidence for those two conclusions.

---

## 1. Phase 1 — Repository Audit (what actually exists)

### 1.1 There are TWO distinct question stores

| | **`Question`** (`questions` table) | **`QuestionBank`** (`ai_chat_question_bank` table) |
|---|---|---|
| Purpose | Teacher/admin authored bank → Tests, DPPs, Exercises, PYQ | AI-chat student practice quiz bank |
| Options | `QuestionTranslation.options` — JSON **object keyed by letter** `{A,B,C,D}` (per language) | `options` — JSON **array** (index 0–3) |
| Correct answer | `QuestionTranslation.correctOptionIds` — **stable letter array** `["A"]`, `["B","C"]` | `correctIndex` — **single int** (0=A…3=D) |
| Solution | `Question.solution` + per-language `QuestionTranslation.solution` | `explanation` + structured `explanationSteps` |
| Workflow | DRAFT→REVIEW_1→REVIEW_2→PUBLISHED, QC pipeline, AI audit, corrections | upsert-on-generate, dedup by `contentHash` |
| schema.prisma | `model Question` L2961; `QuestionTranslation` L3119 | `model QuestionBank` L5726 |

**Implication for the brief's Module 5.2 ("single source of truth / stable option IDs"):** the main `Question` bank *already* uses the brief's recommended design — letters are the stable option IDs, options are a keyed object (so there is **no index-shuffle drift**), and `correctOptionIds` is the canonical key. The `ai_chat` `QuestionBank` uses the fragile `correctIndex` the brief warns about, but it is a separate, regenerate-on-demand student cache, not the authored bank.

### 1.2 Answer evaluation is already robust (main bank)

- `src/lib/test-engine/answer-evaluator.ts` — `normalizeOptionKey` / `parseOptionIds` / `isAnswerCorrect` / `extractCorrectOptionKeys` tolerate every historical encoding (letters, 0-based, 1-based, `(A)`, JSON arrays, EN→HI fallback, numeric INTEGER compare). **Confirmed strong.**
- `src/lib/questions/question-integrity.ts` — `validateBilingualAnswerKey` enforces two invariants **before persistence**: (1) every correct id exists in that language's options; (2) EN and HI agree on which option is correct. **Confirmed.**
  - Enforced on: manual update (`api/team/questions/[id]/route.ts:138`), bilingual update (`api/team/questions/bilingual/[id]/route.ts:74`), create (`lib/questions/question-management-service.ts:140`).

### 1.3 AI generation (teacher engine) — `src/lib/ai-question-engine/*`

- Entry: `POST /api/team/ai-questions/generate` → `job-runner` → `gemini-provider` (Gemini→OpenAI→Groq failover) → multi-model QC hub → `decision-engine`.
- **Answer↔solution reconciliation already present for single-correct:** `gemini-provider.ts:282–295` re-reads the solution's `Final Answer : Option (X)` and overrides `correctAnswer` to match. Empty keys are **not** defaulted to "A".
- **Both languages persisted with the SAME key:** `job-runner.ts:516–527` writes EN and HI `QuestionTranslation` rows with the *same* `correctOptionIds: q.correctAnswer` → AI-generated questions do not diverge EN/HI at birth.
- **Findings from the 2026-12-19 audit that are now FIXED in code:** difficulty enforcement (`difficulty-estimator.ts` + `reconcileDifficulty`, job-runner L488–500), citation verification (`citation-verify.ts` `sanitizeCitation`), draft-eligibility gate (`draft-eligibility.ts` `resolveDraftEligibility`). The old F-01/F-05/F-14 should be re-tested, not assumed broken.

### 1.4 Multi-PDF upload / extraction (Module 1 & 7)

- `model ExtractionJob` (L6125), `AiSourcePdf` (L6409), `AiSourcePdfChunk` (L6433), `AiSourcePdfImage` (L6451), `AiGenerationBatch` (L6471), `AiGeneratedQuestion` (L6515).
- Routes: `question-extract/upload`, `jobs/[id]/process-chunk`, `resume`, `retry-failed`, `report`, `approval-summary` → background/chunked processing, retry, resume, per-file status **already exist**. OCR engine in `src/lib/ocr/*`.
- **Known gaps (from prior audit, worth re-verifying):** `AiSourcePdfChunk.detectedTopic` never populated → topic-aware retrieval degrades (F-02); PDF "figures" are regex placeholders, not real image crops (F-04); raw PDF text concatenated into prompt without sanitisation (F-10, prompt-injection vector).

### 1.5 Traceability (Module 4) — **mostly present**

`Question` carries `ncertBook/ncertClass/ncertChapter/ncertPage/ncertSection/ncertLine`, `pyqSource/pyqExam/pyqYear`, `examLevel`, `category`, `microConcept`; generated questions store `sourcePageNumbers`/`sourceExcerpt`. **Gap:** no single admin "source reference view" that shows, per question, which PDF+page supports it (the data exists; the consolidated view does not).

### 1.6 Coverage matrix (Module 2) — **Partial**

`src/lib/questions/chapter-audit-engine.ts` computes a basic `topicCoverage` (question counts per topic) and an `ncertCoveragePct` (partly hardcoded, e.g. `85`). This is **not** the brief's content-point matrix (definitions, exceptions, tables, figure labels, footnotes each with Not Covered/Partial/Covered/Verified). Genuinely new work.

### 1.7 Two-hour experience / solve-time (Module 6) — **Partial/Gap**

`Question.solveTime` enum (QUICK/MODERATE/LENGTHY) exists; no per-question **seconds** estimator or total-workload calculator found. Genuinely new (small).

### 1.8 Security / perf (Module 9)

Auth + RBAC permissions enforced on team routes (`requirePermission`), file validation (type/size/`%PDF` header). **Gaps:** no per-request rate limiting on generation (F-11); prompt-injection via raw PDF text (F-10); guest quiz metering unclear (F-12).

---

## 2. Phase 2 — Root-Cause Analysis: Answer-Key ↔ Solution Mismatch (Module 5, CRITICAL)

**Symptom (from brief):** displayed correct option = A, but the solution concludes B.

### 2.1 This bug was real and is *partially* fixed — here is exactly where

**Student `ai_chat` path — fix exists but is generation-time-only:**
- `src/lib/ai-chat/quiz.ts:396–419` `reconcileCorrectIndex()`. Its own comment: *"students saw a solution proving B with A marked correct. The worked-out answer wins: correctIndex is set from finalAnswer, or from the end of the solution."* It overrides `correctIndex` from the solution's stated option. **Confirmed fix — at parse/generation time only.**
- **Hole:** `recordQuizAnswer()` (`atomicGuruPipeline.ts:354–408`) scores `isCorrect = selectedIndex === correctIndex` using the **stored** `correctIndex` — or `fallbackCorrectIndex` **sent by the client** (`api/ai-chat/quiz/answer/route.ts:63`). It does **not** re-derive from the solution at evaluation time. So (a) rows saved *before* the reconcile fix keep a stale index, and (b) a client-supplied `fallbackCorrectIndex` is trusted. Either can make evaluation disagree with the displayed solution.

**Teacher `Question` path — reconciliation covers only single-correct generation:**
- `gemini-provider.ts:282–295` reconciles key↔solution **only for `SINGLE_CORRECT`** and **only when** the solution contains a parseable `Final Answer : Option (X)`.
- For `MULTIPLE_CORRECT`, `ASSERTION_REASON`, `STATEMENT_BASED`, `MATCH_COLUMN`, etc., the stored `correctOptionIds` is **not** deterministically checked against the solution's conclusion — only the model's self-reported `solutionConsistentWithAnswer` flag (`prompt-templates.ts:308`, `types.ts:292`), which in the batch path defaults to `true` (`job-runner.ts:413`).
- **Manual edit path:** `validateBilingualAnswerKey` guarantees answer∈options and EN/HI agreement, but does **not** read the **solution prose**. A teacher who edits the key (or the solution) can create answer≠solution and nothing blocks it.

### 2.2 The single root cause

> The **correct answer and the solution are produced and stored as independent fields**, and the invariant *"the option the solution concludes == the stored correct key"* is enforced only **partially and only at specific moments** — single-correct generation reconcile; cross-language validation at manual write; student-path generation-time reconcile. There is **no one canonical check, applied across all question types, both stores, at every write and every serve**, that blocks a mismatch.

This is precisely what the brief's Module 5.2 (single source of truth) and 5.3/5.F (Validation F consistency invariant `Canonical = Solution = Evaluated`) ask for.

### 2.3 What is NOT the cause (ruled out)

- **Option shuffling / index drift in the main bank** — ruled out: options are a letter-keyed object, not a reordered array; evaluation uses the letter, not a position.
- **Frontend-only display bug** — ruled out: the mismatch originates in data (key vs solution), not rendering.
- **EN/HI key divergence from AI** — ruled out for AI-generated rows (one shared key written to both languages); possible only via manual edit, which `validateBilingualAnswerKey` already blocks.

---

## 3. Phase 3 — Proposed Architecture

### 3.1 Module 5 fix — one canonical consistency gate (do this first)

A single pure module `src/lib/questions/answer-consistency.ts`:

```
deriveConcludedOption(solutionText, options, type) -> Set<optionId> | null   // reuse answerIndexFromText logic, generalise to letters + multi
assertAnswerConsistency({ type, options, correctOptionIds, solution }) -> { ok, concluded, reason }
```

Wire it as a **gate**, not a display patch, at four points:
1. **Teacher generation persist** (`job-runner.ts` before `createQuestion`): if `assertAnswerConsistency` fails → mark `aiAuditStatus = NEEDS_REVIEW` + store reason; never silently publish (brief 5.3 F).
2. **Manual create/update** (`question-management-service.ts`, `[id]/route.ts`, `bilingual/[id]/route.ts`): run alongside `validateBilingualAnswerKey`; block the write with a clear error when the solution names a different option (confidence-gated — only block when derivation is confident, else warn, to avoid false positives on prose-only solutions).
3. **Student quiz** (`atomicGuruPipeline.recordQuizAnswer`): re-derive from the stored solution at **evaluation** time; the solution's concluded option wins over a stale `correctIndex`; stop trusting client `fallbackCorrectIndex`.
4. **One-off migration script** (read-only report first) to flag existing mismatched rows in both stores for human review — never auto-rewrite answers.

Plus the brief's Module 5.4 regression suite (extend the existing `tests/ai-bilingual-answer-key.test.ts`): correct-option A/B/C/D, each MCQ type, test creation, DPP creation, reattempt, review, EN + HI.

**Why this is safe:** additive module + gates; no schema change required for the invariant itself; the migration only *flags*. This is the highest value / lowest blast-radius change.

### 3.2 Atomic Question Bank — thin orchestration layer (not a rewrite)

A new admin section `src/app/(team)/team/atomic-question-bank/*` + a job model that **references existing engines**:

- `model AtomicQbJob` (new): subject/class/chapter, linked `AiSourcePdf[]`, status, coverage snapshot, counts (uploaded/pages/extracted/generated/rejected/duplicate/validated/approved). Reuses `ExtractionJob`/`AiSourcePdf`/`AiGenerationBatch` underneath.
- **Module 2 coverage matrix** `src/lib/questions/coverage-matrix.ts`: extract content-points from extracted source + NCERT, assign Not/Partial/Covered/Verified, drive a "suggested count" (the brief's 40–100 dynamic range). Builds on `chapter-audit-engine.ts`.
- **Module 6** per-question solve-time estimator + total workload (small pure fn over type/difficulty).
- **Module 8** the 15-step admin wizard wired to existing upload→extract→generate→validate→dedup→approve routes, with the dashboard counters.
- **Module 4** a source-reference view (data already in schema).

### 3.3 Sequencing (recommended)

1. **PR-1 — Module 5 consistency gate + regression tests** (small, critical, safe). ← start here.
2. **PR-2 — re-verify the 2026-12-19 audit's "fixed?" items** (F-01/F-02/F-04/F-05/F-14) on a live batch; close or reopen each honestly.
3. **PR-3+ — Atomic Question Bank orchestration** (coverage matrix → admin wizard → dashboard), incrementally.

---

## 4. Honest limits of this audit

- No live batch was run; no production data read or written. Runtime claims are marked Strong/Partial.
- I verified the generation, answer-storage, both-bank evaluation, and manual-edit paths directly. Test/DPP *delivery* rendering and the 9 engines' individual prompts were not each line-audited (the 2026-12-19 report covers generation in more depth).
- "Already fixed" items (§1.3) are inferred from new files; they need a live regression run to confirm (PR-2).
- Nothing here is "done". No code is changed. Figures/percentages in `chapter-audit-engine.ts` include hardcoded placeholders.

---

*End of Phase 1–3 report. Phase 4 (implementation) not started. Recommend starting with the Module 5 consistency gate (§3.1).*
