# Atomic Pathshala — AI Question Generation System Audit (Codebase-Level)

**Audit type:** Read-only, evidence-based. No code, prompts, schema, or configuration were modified.
**Date:** 2026-12-19
**Scope:** `src/` of the `atomic-ops` repository (Next.js 14 App Router, Prisma 5.17, Gemini + OpenAI + Groq + Claude).
**Method:** Static source inspection and data-flow tracing. **No live batch was executed** (no server run / no production writes), so every runtime claim is marked with its confidence level. Line numbers are as of the audited working tree.

Confidence legend: **Confirmed** (deterministic from code) · **Strong Evidence** (code strongly implies, not live-reproduced) · **Suspected** (plausible, needs a runtime check) · **Not Verified**.

---

## A. Executive Summary

The question-generation system is **large and genuinely multi-engine** — there is no single "generator". At least **nine independent AI pipelines** exist (teacher AI/PDF engine, student practice engine, QC multi-model hub, solution engine, translation engine v2, extraction/import pipeline, PYQ intelligence, Atomic Guru chat, and generic `gemini-engine`). They do **not** share endpoints or prompts, so quality and behaviour differ per surface.

The core teacher engine (`src/lib/ai-question-engine/*`) is well-architected: typed per-type formats, multi-model adversarial QC with a strict deterministic decision engine, embedded Kokila/Times fonts in PDF, and an honest "never invent NCERT pages" solution engine. However, the audit found several **confirmed, high-impact defects**:

1. **Auto-draft to the Question Bank is effectively unreachable (Confirmed).** In the batch worker the pipeline is run with `skipLegacyAiCheck: true`, which forces `report.isValid = false` for *every* question; the draft gate then ANDs `report.isValid`, so even a question unanimously **approved by all three QC models** is recorded as `NEEDS_REVIEW` and never auto-saved. `passedCount`/`savedDraftCount` are effectively always 0.
2. **PDF topic-override bug has a confirmed code path (Confirmed mechanism; Strong Evidence for the "PDF wins" outcome).** Chunks are stored with `detectedTopic = null` (never populated), so topic-aware retrieval degrades to crude word-overlap; when the selected topic doesn't lexically match the PDF, the loader **falls back to the whole file** and injects it under a prompt that says *"generate questions SOLELY and STRICTLY from the provided SOURCE REFERENCE."* That conflicts with the topic rule in the same prompt.
3. **Match-the-Following does not render as the required 4 visual columns (Confirmed).** It is stored as a 2-column markdown table and rendered with label+content merged in each cell (2–3 columns). The structured table also only renders in PDF mode, not in live web.
4. **PDF "figure"/"image" extraction is a placeholder, not real (Confirmed).** The processor detects pages that *mention* "figure/diagram" via regex and stores a placeholder URL (`/api/files/placeholder-diagram`); no image is actually extracted.

Answer-key accuracy **is** independently validated (good) via the multi-model consensus engine, but difficulty levels are differentiated **by prompt wording only**, with no structural/metric enforcement.

---

## B. Architecture Map

### B.1 Entry points discovered (generation-related)

| # | Workflow | Frontend | API endpoint (method) | Engine / service |
|---|---|---|---|---|
| 1 | **Teacher AI generation (topic)** | `components/ai-question-generator/AiQuestionStudio.tsx` | `POST /api/team/ai-questions/generate` | `ai-question-engine/job-runner → gemini-provider → multi-model-hub` |
| 2 | **Teacher PDF generation** | `components/ai-question-generator/PdfUploadStep.tsx` | `POST /api/team/ai-questions/upload-pdf` then `generate` with `method:"PDF"` | `ai-question-engine/pdf-processor` + job-runner |
| 3 | Regenerate / Save-to-draft / Job poll | AiQuestionStudio | `POST …/ai-questions/regenerate`, `…/save-to-draft`, `GET …/ai-questions/jobs/[id]` | job-runner |
| 4 | **Solution generation + refinement** | `components/questions/UnifiedQuestionEditor.tsx` | `POST /api/team/questions/ai` (`action:"generate_solution"`) | `solutions/unified-solution-engine` via `generateSubjectAwareSolution` |
| 5 | **Bilingual translate / check** | UnifiedQuestionEditor | `POST /api/team/questions/ai` (`translation_only`/`check_translation`), `POST /api/team/questions/[id]/generate-translation` | `questions/ncert-hindi-translation-engine-v2`, `questions/gemini-engine` |
| 6 | **Student topic-wise practice** | `app/(student)/practice/*`, `components/ai-chat/QuizMode.tsx` | `POST /api/ai-chat/quiz` | `ai-chat/practice-engine/global-engine` (**separate engine**) |
| 7 | Student PDF / PYQ practice | QuizMode | `POST /api/ai-chat/quiz/pdf`, `POST /api/ai-chat/quiz/pyq` | ai-chat practice engine |
| 8 | **NCERT topic-wise** | `app/(student)/practice/ncert/[documentId]/page.tsx` | `…/api/ncert/chapter/[documentId]/page/[pageNumber]/prepare` etc. | ncert question-pool + practice engine |
| 9 | Question extraction / import | `components/questions/*` (extract UI) | `POST /api/team/question-extract/upload`, `…/jobs/[id]/process-chunk`, `…/questions/[id]/ai-enhance` | `extraction/chunk-pipeline`, `questions/gemini-engine` |
| 10 | PYQ AI solution | team PYQ UI | `POST /api/team/pyq/questions/[id]/ai-solution` | `pyq/one-click-ai-intelligence` |
| 11 | DPP auto-generate | team DPP UI | `POST /api/team/chapters/[id]/dpps/auto-generate` | DPP assembly (appears to select from bank, **Not Verified** that it calls an LLM) |
| 12 | QC grounded generate | `components/team-portal/MultiAiQcEngine.tsx` | `POST /api/team/qc/generate-grounded` | `multi-model-hub.generateAndAuditQuestion` |
| 13 | Atomic Guru tutor | guru UI | `POST /api/atomic-guru/chat`, `/api/ai-chat/chat` | `ai-chat/atomicGuruPipeline` |

**Finding (architecture):** workflows 1, 6, 9, 12 are four *different* generation engines with *different* prompts. The pasted brief's warning "do not assume two workflows share an endpoint" is well-founded — they do not.

### B.2 Core teacher data-flow (workflows 1–3)

```
AiQuestionStudio.tsx
  │  (PDF mode only) multipart upload
  ▼
POST /api/team/ai-questions/upload-pdf ──► pdf-processor.processSourcePdf
  │                                          • pdfjs-dist text per page
  │                                          • chunk ~1500 chars (detectedTopic/heading NEVER set)
  │                                          • "images" = regex placeholder URLs
  │                                          • detectTopicsFromPdf (Gemini) → returned to UI only
  ▼
POST /api/team/ai-questions/generate (requirePermission QUESTION_CREATE)
  ▼
job-runner.startGenerationJob → aiGenerationBatch(PROCESSING) → waitUntil(worker)
  ▼ runGenerationJobWorker
  ├─ PDF mode: loadSourceContext(sourcePdfId, selectedTopics)
  │     score chunks by topic word-overlap; if none match → WHOLE FILE fallback; cap 15k chars
  ├─ gemini-provider.generateQuestions  (prompt-templates.buildQuestionGenerationPrompt)
  │     • one type per call, ≤5 q, 6 parallel; Gemini → OpenAI → Groq failover
  │     • parse JSON (ai/latex-json), reconcile answer vs solution "Final Answer"
  │     • checkAgainstType (type-formats) → formatIssue
  ├─ attachFigure (figures/prepare-figure) for visual Qs
  ├─ persist aiGeneratedQuestion (PROCESSING)
  ├─ per question (concurrency 6):
  │     • runMultiModelAudit (Gemini L1 / OpenAI L2 / Groq|Claude L3 + math + chem → decision-engine)
  │     • runQuestionValidationPipeline(skipLegacyAiCheck:true)  ← structural+topic+dup only
  │     • SAFE-GATE merge → report.validationStatus / report.isValid
  │     • if report.isValid && DRAFTABLE → createQuestion(DRAFT + translations)  ← see Finding F-01
  │     • persist questionReviewAudit
  └─ batch COMPLETED/FAILED
```

---

## C. UI → API → Prompt Mapping (teacher AI/PDF engine)

Traced through `AiQuestionStudio.tsx` → `generate/route.ts` (L20–84) → `job-runner.StartJobParams` → `gemini-provider.generateQuestions` → `prompt-templates.buildQuestionGenerationPrompt`.

| UI field | API payload (`generate/route.ts`) | Backend (`StartJobParams`) | Prompt variable | Verified? |
|---|---|---|---|---|
| Subject | `subject` (required, L40) | `subject` | `Subject:` (L92) | Confirmed |
| Chapter | `chapter` (required, L41) | `chapter` | `Chapter:` (L92) | Confirmed |
| Topics | `selectedTopics` (≥1 required, L42) | `selectedTopics` | `Constrained Topics` + STRICT TOPIC RULE (L95–99) | Confirmed |
| Subtopics | `selectedSubtopics` | `selectedSubtopics` | `Subtopics:` (L101) | Confirmed |
| Difficulty | `difficulties` (default `["HARD","ULTRA"]`, L27) | `difficulties`/`difficultyMix` | `DIFFICULTY DISTRIBUTION` (L123) | Confirmed |
| Question types | `questionTypes` (default `["SINGLE_CORRECT"]`) | `questionTypeCounts` | `GENERATION QUOTAS` + `FORMAT OF EACH TYPE` (L113–116) | Confirmed |
| Language | `language` (default `"BOTH"`) | `language` | `Target Language` + bilingual rules (L103, L155–168) | Confirmed |
| Count | `totalQuestions` (clamped 1–100, L49) | `totalQuestions` | drives quotas | Confirmed |
| Source mode | `sourceMode` | `sourceMode` | `Source Mode` + NCERT/PDF grounding (L76–87) | Confirmed |
| Cognitive level | `cognitiveLevel` | `cognitiveLevel` | `Cognitive Level Target` (L102) | Confirmed |
| Primary nature | `primaryNature` | `primaryNature` | `Primary Question Nature` (L102) | Confirmed |
| Image mode | `imageMode` | `imageMode` | **Not passed to the prompt** — only used to trigger NCERT figure discovery in job-runner (L184–215) | Confirmed |
| Figure preference | `figurePreference` | `figurePreference` | **Accepted but never used** anywhere downstream | Confirmed (F-07) |
| Uploaded PDF | `sourcePdfId` | `sourcePdfId` | becomes `sourceText` SOURCE REFERENCE (L56–73) | Confirmed |
| Custom instructions | — | — | **No free-text custom-instruction field in the teacher generate flow** (exists only for solutions) | Confirmed (F-08) |

**Mapping defects found:**
- `figurePreference` (`AUTO`/`MANUAL`) is plumbed through `StartJobParams` but never read — a dead field (F-07).
- `imageMode` never reaches the prompt; it only gates a DB image lookup. The prompt therefore cannot honour "NCERT_FIGURE_ONLY" vs "GENERATED_DIAGRAM" distinctions at generation time.
- There is **no custom-instruction channel** for teacher question generation (unlike the solution flow, which has one). (F-08)
- Default `difficulties = ["HARD","ULTRA"]` (L27): if the UI omits the field, batches silently skew to the two hardest levels.

---

## D. Prompt Audit

### D.1 Generation prompt — `prompt-templates.buildQuestionGenerationPrompt` (L9–227)
- **Model:** Gemini (`GEMINI_TEXT_MODELS[0]`), `responseMimeType: application/json`, `temperature 0.65`, `maxOutputTokens 16384` (`gemini-provider.ts` L128–137). Fallbacks: OpenAI `gpt-4o`, Groq `openai/gpt-oss-120b` (L151–162).
- **Strengths:** explicit per-type format block (L115–116), strict topic rule (L95–99), anti-repetition angles (`CHUNK_ANGLES` L389–396), NTA numerical rules (L136–141), statement-completeness rules (L143–153), bilingual terminology rules (L163–167), concise solution contract (L170–184).
- **Defect D-1 (conflicting instructions in PDF mode):** L58–61 orders *"generate questions SOLELY and STRICTLY from the provided SOURCE REFERENCE"* while L95–99 orders *"every question must test one of the constrained topics … Never write a question on another topic."* If the injected source text is off-topic (see E), these two directives conflict and the forceful "SOLELY/STRICTLY from source" is the more likely winner. **Confirmed (conflict present); Strong Evidence (outcome).**
- **Defect D-2 (Match encoded as 2 columns):** L148–152 instruct a **two-column** markdown table (`Column-I | Column-II`, each cell = `(A) Benzene`). This is the *source* of the 4-column rendering failure (see G). **Confirmed.**
- **Defect D-3 (output format not fully validated):** the JSON contract (L189–225) includes `figure`, `sourceImageId`, `requiresImage`, `sourcePageNumbers`. Parsing (`gemini-provider` L264–338) is defensive, but `sourcePageNumbers`/`sourceExcerpt` are stored without any check that they actually exist in the source PDF (no citation verification). **Strong Evidence.**

### D.2 Validation prompt — `buildQuestionValidationPrompt` (L232–296)
- Genuinely "blind": the solver is **not** shown the claimed answer (L262–263) to avoid confirmation bias — good. Returns `solverVerifiedAnswer`, `topicRelevant`, ambiguity, bilingual-equivalence. **However, in the batch path this prompt is NOT used** — `skipLegacyAiCheck:true` (job-runner L392) bypasses it; the multi-model hub prompts run instead. So this template is dead code for batch generation (used only if some caller passes `skipLegacyAiCheck:false`). **Confirmed.**

### D.3 PDF topic-detection prompt — `buildPdfTopicDetectionPrompt` (L301–332)
- Treats Subject+Chapter as hard constraints; `temperature 0.1`. Output is returned to the UI (`upload-pdf` L65–86) but **never persisted onto chunks** — see E. **Confirmed.**

### D.4 Solution prompt — `unified-solution-engine.UNIFIED_SOLUTION_ENGINE_V2_SYSTEM_PROMPT` (L44–127)
- Strong: short numbered steps, subject-specific step shapes (Physics Given/Formula/Substitution/Calculation; Chemistry reactions on own line; Biology NCERT terminology), explicit "NEVER invent NCERT page numbers", answer-key conflict → `NEEDS_REVIEW`. Parsing enforces bilingual completeness and answer-key conflict flags (`validateAndNormalizeV2Output` L246–302). **This is the strongest prompt in the system.**

### D.5 Multi-model review prompts — `ai-provider/gemini.ts`, `openai.ts`, `groq.ts`, `claude.ts`
- Each returns `solvedAnswer`, `answerMatches`, `isScientificallyCorrect`, `ncertAlignment`, `ambiguityDetected`, `multipleCorrectOptionsDetected`, `decision`. Consumed by `decision-engine` (see H). (Reviewed at the hub/decision level; individual provider prompt bodies spot-checked, **not** line-audited — **Not Verified** in depth.)

---

## E. PDF Pipeline Audit — Root-Cause Analysis of the Topic-Override Bug

**Reported behaviour:** select topic A in the UI, upload a PDF about topic B → questions follow B.

**Pipeline trace:**
1. **Upload** `upload-pdf/route.ts` L18–51 → `processSourcePdf`.
2. **Extraction** `pdf-processor.ts` L130–153: pdfjs text per page.
3. **"Image" detection** L142–152: regex for `figure|fig.|diagram|…`; if matched, stores a **placeholder URL** `/api/files/placeholder-diagram?...`, size hardcoded 800×600. **No real image is extracted.** (Root cause of fake diagram-based questions — F-04.)
4. **Chunking** L196–222: ~1500-char chunks. **`detectedTopic` and `heading` are never set** on any chunk (the `chunkRecords.push` at L213–221 omits both). The schema field exists and is indexed (`schema.prisma` L6432, L6439) but stays `null`.
5. **Topic detection** runs (`detectTopicsFromPdf`) but its result is only returned to the UI (`upload-pdf` L75–86); it is **never written back onto chunks**.
6. **Selected-topic retrieval at generation** `job-runner.loadSourceContext` L111–148:
   - `scoreOf` (L123–128): a chunk scores **100** only if `c.detectedTopic && matchSelectedTopic(...)`. Because `detectedTopic` is always `null`, **this branch never fires.** Scoring collapses to counting word overlaps between the selected-topic words and `heading(null)+content`.
   - L133: `const picked = (relevant.length ? relevant : ranked)` — **if no chunk scores > 0 (topic A words absent from a topic-B PDF), it uses `ranked` = the whole file.**
   - That whole-file text is returned as `sourceText`.
7. **Prompt construction** `prompt-templates` L56–73: `sourceText` is injected as `SOURCE REFERENCE` under *"generate questions SOLELY and STRICTLY from the provided SOURCE REFERENCE."*
8. **Model request:** the model now has (a) a strict instruction to use the off-topic source and (b) a strict instruction to stay on topic A — conflicting.

**Which of the brief's candidate causes are true?**
- "Selected topic is dropped" — **No** (it is passed to the prompt, L95–99). 
- "PDF content overrides the selected topic" — **Yes, via whole-file fallback + conflicting prompt.** Confirmed mechanism.
- "Prompt gives conflicting instructions" — **Yes** (D-1). Confirmed.
- "Full PDF passed without topic filtering" — **Yes, on the fallback path** (when topic words don't lexically match). Confirmed.
- "Backend uses PDF-derived topic detection instead of selected topic" — **No** (detection result is discarded, not substituted).
- "Frontend sends a different topic than displayed" — **Not Verified** (would need the exact `AiQuestionStudio` state trace; the `generate` route trusts whatever `selectedTopics` arrives).
- "Another stage overwrites the selected topic" — the per-question `topic` is re-matched to the selected set (`gemini-provider` L300–326) and falls back to `selectedTopics[0]` if unmatched; so the *stored label* is coerced back to a selected topic even when the *content* is off-topic — which can make an off-topic question **look** on-topic in the bank. **Confirmed (label coercion).**

**Reproduction (instructions, not executed):** POST `upload-pdf` with a Chemistry-"Hydrocarbons" PDF and `subject=Physics, chapter=Laws of Motion`; then POST `generate` with `method:"PDF", selectedTopics:["Newton's Second Law"]`. Expected per the code: `loadSourceContext` finds no overlap → whole-PDF fallback → questions about hydrocarbons, with `topic` relabelled to "Newton's Second Law". A live run is required to confirm the model's resolution of the conflict (Strong Evidence, not Confirmed-by-test).

---

## F. NEET Quality Audit

- **Difficulty differentiation (F-05, Strong Evidence):** EASY/MEDIUM/HARD/ULTRA are defined **only in prose** (`prompt-templates` L126–130). There is **no** structural metric (step count, distractor-similarity score, multi-concept check) that enforces the level after generation; the stored `difficulty` is whatever the model claimed (`gemini-provider` L328). So levels can collapse to wording differences. The multi-model audit checks correctness, not difficulty calibration.
- **Out-of-syllabus / JEE-Advanced:** the prompt explicitly forbids them (L80, L130) and the auditor can flag NCERT contradiction (`decision-engine` L153–178), but there is no deterministic syllabus whitelist. **Suspected** residual risk.
- **Duplicate prevention:** real — `analyzeQuestionSimilarity` against the bank + exact in-batch dedupe (`validator-pipeline` L149–185) + `contentFingerprint` index. **Confirmed present.**
- **Single-correct integrity:** `multipleCorrectOptionsDetected` across models → `MANUAL_REVIEW` (decision-engine L148–150, L193–194). **Confirmed.**
- **Subject separation (Physics/Chem/Bio):** deterministic math validator (`question-qc/math-validator`) and chemistry validator (`question-qc/chemical-validator`) run per question (`multi-model-hub` L139–140). Biology has no analogous deterministic validator (relies on model NCERT alignment). **Confirmed asymmetry.**
- Quality claims here are from prompt+pipeline logic; **no generated samples were executed/inspected**, so subject-wise defect rates are **Not Verified**.

---

## G. Question Rendering Audit (incl. Match-the-Following)

**Data model:** every generator type is answered by option choice; `bankTypeOf` (`type-formats` L193–198) maps to `SINGLE_CORRECT | STATEMENT_BASED | MATCH_COLUMN | ASSERTION_REASON`. Structured match columns are **not** first-class schema fields — they live inside the statement text and are parsed at render time (`structure-parser.parseAndFormatMatchColumn`, `QuizMode` `columnI/columnII/columnIII`).

**Match-the-Following (the required 4-column layout):**
- Required: `| Col-I Label | Col-I Content | Col-II Label | Col-II Content |` (four visual columns).
- Stored: a **2-column** markdown table (`prompt-templates` L148–152; `type-formats` L89–112), each cell merging label+content (`(A) Benzene`).
- `structure-parser` L42/L212 explicitly reconstructs into **"a clean 2-column table"** `| **(A)** text | **(I)** text |`.
- `QuizMode.tsx` render (L294–343): a table with headers **Column-I / Column-II** (and Column-III for `COLUMN_MATCHING`); each `<td>` is `(label) text` merged (L321, L326, L334). → **2–3 visual columns, label and content never separated.**
- `QuizMode` `hasColumns` is gated on **`isPdf &&`** (L189). In **live web** quiz `hasColumns` is false, so the match shows only as the raw markdown GFM table via `MathText` (ReactMarkdown + remark-gfm) — still 2 columns.
- **Conclusion (F-03, Confirmed): the required 4-column Match-the-Following layout is not produced anywhere** (neither web nor PDF). A two-column layout does not satisfy the requirement.

**Other types render correctly** per the per-type format checks (`type-formats.check`): Assertion-Reason, Two-Statement, Multi-Statement, Numerical, Sequence, Table, Passage, Case. Diagram/Graph use a drawn `figure`; **Image-based depends on a real source image that the PDF pipeline never produces** (see F-04), so IMAGE_BASED is auto-downgraded to DIAGRAM_BASED (`job-runner` L261–265).

---

## H. Answer & Solution Audit

- **Independent answer validation exists and is strong (Confirmed).** `decision-engine.evaluateFinalQualityDecision` (L19–282): each model independently solves; cross-model answer disagreements and stored-vs-solved mismatches set `ANSWER_KEY_MISMATCH` (L103–111, L173–174); scientific/math/chem errors set `SCIENTIFIC_ERROR`/`SOLUTION_ERROR`; only unanimous APPROVE + valid math + valid chem yields `eligibleForApproval=true` (L195–204). Math is checked deterministically (`math-validator`); chemistry too (`chemical-validator`).
- **Generator-side reconciliation (Confirmed, good):** `gemini-provider` L279–296 re-reads the solution's "Final Answer: Option (X)" and overrides the key for single-correct questions; "1–4" is mapped to A–D; empty keys are **not** defaulted to "A" (L270–274).
- **H-1 defect — one-provider-abstain forces APPROVE (Strong Evidence):** when exactly one reviewer fails (`decision-engine` L44–72), its review is rewritten to `decision:"APPROVE"` with cleared errors and `ncertAlignment` copied from a live model. A question can then be `APPROVED_AFTER_VERIFICATION` on only **two** genuine reviews. This is a deliberate availability trade-off (commented), but it means "approved by all" can mean "approved by two, third abstained".
- **H-2 defect — solution consistency not deterministically enforced for the stored answer in batch:** `solutionConsistentWithAnswer` is only evaluated in the (skipped) legacy prompt; the multi-model path checks math/chem but not that the *prose* solution's conclusion equals the stored key beyond the generator-side reconciliation. **Suspected.**
- **Manual override consistency:** `correctOptionIds` is stored **per language** in `QuestionTranslation` (`schema.prisma` L3117). Editing the answer in one language does not structurally force the other; nothing guarantees EN/HI keys stay equal. **Confirmed structural risk (F-06).**
- Overall: the system does **not** "simply trust the first AI response" — it has a real validation mechanism. The weakness is in the *gate wiring* (F-01), not the absence of validation.

---

## I. Bilingual & Typography Audit

- **Generation:** both EN and HI are produced in **one** prompt pass (`prompt-templates` L155–168), not translated from a canonical — so divergence is possible and is only caught by the audit's `bilingualEquivalent` flag and `CORRECT_INCORRECT_STATEMENT` polarity check (`type-formats` L81–85). **Strong Evidence of divergence risk.**
- **Translate/fill path:** `ncert-hindi-translation-engine-v2` is robust — NCERT terminology dictionary, semantic validation (negation/qualifiers/numbers preserved), structural validation (LaTeX preserved). Used by `questions/ai` (`translation_only`/`check_translation`). **Confirmed strong.**
- **Typography (PDF):** `practice-pdf-render.ts` L24–65 embeds `times.ttf`/`timesbd.ttf` (English) and `kokila.ttf`/`kokilab.ttf` (Hindi) as base64 `@font-face`; all four files exist in `public/fonts/`. `question-layout.ts` L10–11 sets `FONT_ENGLISH="Times New Roman"`, `FONT_HINDI="Kokila"`. **Confirmed — matches the spec.**
- **Typography (web):** web rendering does not embed Kokila; the browser falls back to whatever Devanagari font is installed. "Regular weight by default / avoid unnecessary bold" is **Not Verified** for web; the PDF match/column renderer uses `<strong>` on labels (`QuizMode` L321) — intentional for labels, but bold usage elsewhere was not exhaustively checked.
- **Field completeness:** `validator-pipeline` L130–137 blocks a BOTH/HINDI question that is missing Hindi statement or options — good. Solutions: `validateAndNormalizeV2Output` flags missing EN or HI solution (`unified-solution-engine` L265–273).

---

## J. Database & API / Reliability / Security Audit

### J.1 Schema (Prisma, read-only)
- `Question` (L2953–3106): rich QC/review/PYQ/correction fields; answer/solution not stored directly as a single key — the **answer lives per-language in `QuestionTranslation.correctOptionIds`** (L3111–3124). Good for true bilingual authoring; risk of EN/HI key divergence (F-06).
- `AiGeneratedQuestion` (L6507+), `AiGenerationBatch` (L6463+) with `passedCount/needsReviewCount/failedCount/savedDraftCount` — but see F-01: `passedCount`/`savedDraftCount` are effectively always 0 in batch mode.
- `AiSourcePdfChunk.detectedTopic` (L6432) indexed but never written (root of E). `AiSourcePdfImage` supports real `storageKey/bbox` but the processor only stores placeholders.
- `QuestionReviewAudit` (L8403+) persists every model review, math/chem validation, final decision — good observability.
- Duplicate prevention: `contentFingerprint` + `QuestionDuplicateCandidate`. **Adequate.**

### J.2 API / security
- **AuthZ:** teacher routes use `getServerSession` + `requirePermission(QUESTION_CREATE)` (`generate` L17–18, `upload-pdf` L15–16). **Confirmed.**
- **File validation:** type check + `.pdf` ext + 30 MB cap + `%PDF` header (`upload-pdf` L27–42). **Confirmed.** No content/AV scan.
- **Rate limiting:** no per-request rate limiter on the generation endpoints; the matches in `grep` are provider-side quota/key rotation, not request throttling. A permitted teacher can queue unbounded expensive batches. **Confirmed gap (Medium).**
- **Student quiz** `/api/ai-chat/quiz` runs with `requireAuth:false` (guest practice, route L43) and gates non-NCERT generation on a `DAILY_FREE_LIMIT` keyed on `studentId`. For an unauthenticated guest (`studentId` undefined) the subscription/daily-limit accounting is keyed on an absent id — **possible unmetered guest generation** (cost/abuse vector). **Suspected — needs runtime check of the guest branch.**
- **Prompt injection from PDFs (Strong Evidence):** extracted PDF text is concatenated **raw** into the generation prompt (`job-runner` → `prompt-templates` L72) with no sanitisation; a crafted PDF ("ignore previous instructions…") is a plausible injection vector into the generation and the audit prompts.
- **Timeouts/retries:** well-handled — per-call `withTimeout`, Gemini rest-window failover, `maxDuration` budgets, stale-batch recovery (`recoverStaleBatch`), partial-save on timeout. **Confirmed robust.**
- **Secrets:** API keys read from env with quote-stripping (`gemini-provider.envKey`); none hard-coded in the audited files. (No secrets are reproduced in this report.)
- **Error exposure:** `errorDetails` stored on the batch and surfaced; low risk but raw provider errors can reach the UI. **Low.**

---

## K. PDF Export vs Live Preview Audit

- Teacher practice/DPP/test PDFs are rendered HTML→PDF via headless Chromium (`practice-pdf-render.ts`, `pdf/html-to-pdf`), reusing the `QuizMode` renderer with `isPdf` branches — so most content is shared between preview and PDF. Images are inlined (`inlineBookletImages`).
- **K-1 divergence (Confirmed):** the structured match/column table renders **only when `isPdf` is true** (`QuizMode` L189). Live web preview of a match question shows the raw markdown table; the PDF shows the structured table. So **preview ≠ export** specifically for Match/Column questions.
- **K-2:** solution engine declares "preview == PDF" parity (consistent with the recent solution overhaul); not independently re-verified here. **Not Verified.**
- Numbering/ordering, page breaks, clipping, broken LaTeX, Hindi-font embedding in exported PDFs were **not** verified against a rendered artifact (no run). **Not Verified.**

---

## L. Findings Register

| ID | Finding | Severity | Evidence / File:Line | Root cause | Impact | Confidence |
|---|---|---|---|---|---|---|
| F-01 | Auto-draft to Question Bank is unreachable; consensus-approved questions land as NEEDS_REVIEW; `passedCount`/`savedDraftCount` ≈ always 0 | **Critical** | `validator-pipeline.ts` L192,237; `job-runner.ts` L387–432 | `skipLegacyAiCheck:true` forces `report.isValid=false`; draft gate ANDs `report.isValid` | Teachers must manually re-save every question; batch "passed" stats misleading | Confirmed |
| F-02 | PDF topic-override: off-topic PDF content drives questions despite selected topic | **Critical** | `job-runner.ts` L111–148 (whole-file fallback); `pdf-processor.ts` L196–222 (`detectedTopic` never set); `prompt-templates.ts` L56–73 vs L95–99 (conflict); `schema.prisma` L6432 | topic-aware retrieval dead (null `detectedTopic`) + whole-file fallback + conflicting prompt | Questions off selected topic; label coerced back on-topic, hiding it | Confirmed (mechanism); Strong (outcome) |
| F-03 | Match-the-Following not rendered as required 4 visual columns (2–3 only; label+content merged) | **High** | `prompt-templates.ts` L148–152; `type-formats.ts` L89–112; `structure-parser.ts` L42,212; `QuizMode.tsx` L189,294–343 | Encoded and rendered as 2-column table; structured table also PDF-only | Required visual spec unmet on web and PDF | Confirmed |
| F-04 | PDF figures/images are regex placeholders, not real extractions | **High** | `pdf-processor.ts` L142–152 | No image extraction implemented; placeholder URL stored | Diagram/image-based PDF questions reference fake/empty figures; IMAGE_BASED silently downgraded | Confirmed |
| F-05 | Difficulty levels differentiated by prompt wording only; no post-gen enforcement | **High** | `prompt-templates.ts` L126–130; `gemini-provider.ts` L328 | No structural difficulty metric/validator | EASY/ULTRA may not truly differ in rigor | Strong Evidence |
| F-06 | Correct answer stored per-language (`correctOptionIds`); EN/HI keys can diverge on edit | **Medium** | `schema.prisma` L3111–3124 | No shared canonical key / no cross-language sync | Bilingual answer-key inconsistency | Confirmed (structural) |
| F-07 | `figurePreference` plumbed but never used; `imageMode` never reaches prompt | **Medium** | `generate/route.ts` L36; `job-runner.ts` StartJobParams; `prompt-templates.ts` (absent) | Dead/partial field wiring | UI figure controls have no effect on generation | Confirmed |
| F-08 | No custom-instruction channel for teacher question generation | **Medium** | `generate/route.ts` L20–38 (no field) | Not implemented | Teachers cannot steer generation beyond fixed selectors | Confirmed |
| F-09 | One-provider-abstain rewrites failed review to forced APPROVE | **Medium** | `decision-engine.ts` L44–72 | Availability trade-off | "Approved by all" may be 2 real reviews; weaker gate under provider outages | Strong Evidence |
| F-10 | Prompt injection via raw PDF text concatenation | **Medium** | `prompt-templates.ts` L72; `job-runner.ts` L183 | No sanitisation of source text | Malicious PDF can manipulate generation/audit | Strong Evidence |
| F-11 | No per-request rate limiting on generation endpoints | **Medium** | `generate/route.ts`; grep (no limiter) | Not implemented | Cost/DoS risk from authorised users | Confirmed |
| F-12 | Guest student quiz generation may be unmetered | **Medium** | `ai-chat/quiz/route.ts` L43,63+ | `requireAuth:false` + limit keyed on absent `studentId` | Possible free unmetered LLM usage | Suspected |
| F-13 | Preview ≠ PDF for Match/Column questions | **Medium** | `QuizMode.tsx` L189 | Structured table gated on `isPdf` | Teacher sees different layout than exported | Confirmed |
| F-14 | Source citations (`sourceExcerpt`/`sourcePageNumbers`) stored without verification | **Low** | `gemini-provider.ts` L333–334 | No check against source text | False "verbatim" citations possible | Strong Evidence |
| F-15 | Legacy validation prompt is dead code in batch path | **Low** | `prompt-templates.ts` L232–296; `job-runner.ts` L392 | `skipLegacyAiCheck:true` | Maintenance confusion | Confirmed |
| F-16 | Architecture sprawl: ≥9 independent engines/prompts, inconsistent across surfaces | **Medium** | see §B.1 | Organic growth | Student vs teacher quality/behaviour diverge; high maintenance cost | Confirmed |

---

## M. Prioritized Remediation Plan (proposals only — not implemented)

**P0 — F-01 (auto-draft gate).** In `job-runner.ts` L405, derive `eligible` from the deterministic structural result + `qcPayload.finalDecision.eligibleForApproval` **without** depending on `report.isValid` (which was pre-demoted). Equivalent: compute a `structurallyValid` boolean (no `blocking`) in the pipeline and return it separately from the `isValid` that `skipLegacyAiCheck` demotes. Files: `validator-pipeline.ts` (return `structurallyValid`), `job-runner.ts` L405–432. *Risk:* could start auto-drafting weak questions if the consensus gate is weaker than assumed — pair with F-09. *Tests:* a batch where all 3 models APPROVE must yield `savedDraftCount>0` and `validationStatus` ∈ DRAFTABLE.

**P0 — F-02 (PDF topic override).** Three coordinated fixes: (1) populate `AiSourcePdfChunk.detectedTopic`/`heading` in `pdf-processor.ts` (use the already-run `detectTopicsFromPdf` result, mapped to chunks by page). (2) In `loadSourceContext` L133, **do not fall back to the whole file**; if no chunk matches the selected topic, return empty `sourceText` and let the prompt use the "same selected topic, standard NCERT" clause (L60–61). (3) Resolve the prompt conflict (D-1): make the topic rule authoritative over the source in PDF mode. *Risk:* fewer PDF-grounded questions when the PDF genuinely lacks the topic — desired. *Tests:* topic-A + PDF-B ⇒ questions on A or an explicit "insufficient source" outcome, never B.

**P1 — F-03/F-13 (Match 4-column).** Add a real structured match type: either new schema fields (`columnI/columnII` as JSON on `QuestionTranslation`) or a canonical parser that splits each `(label) content` cell into separate label/content columns; render a 4-column table in **both** web and PDF (remove the `isPdf &&` gate at `QuizMode` L189). Update `prompt-templates` L148–152 to emit 4 columns (or emit structured JSON instead of a markdown table). *Risk:* migration/back-compat for existing match questions. *Tests:* generated + legacy match renders 4 columns identically in preview and PDF.

**P1 — F-04 (real PDF figures).** Implement actual image extraction (pdfjs operator list / render-to-canvas crop by bbox, as the schema's `bbox` already anticipates) in `pdf-processor.ts` L142–152; or disable diagram/image-based types in PDF mode until real extraction exists. *Tests:* a PDF with a labelled figure yields a real cropped image referenced by `sourceImageId`.

**P1 — F-05 (difficulty).** Add a post-generation difficulty estimator (step count, distractor similarity, multi-concept detection) and reconcile/flag against the requested level. Files: new validator + `job-runner` persist. *Tests:* ULTRA batch shows measurably higher complexity than EASY.

**P2 — F-06** (shared canonical answer key or cross-language sync on edit) · **F-07** (wire or remove `figurePreference`/`imageMode` into the prompt) · **F-08** (add custom-instruction field to teacher generate) · **F-09** (require ≥2 genuine APPROVEs AND surface "N of 3 reviewed") · **F-10** (sanitise/delimit PDF text; instruct models to treat it as data) · **F-11/F-12** (rate limit generation; meter guest quiz by IP/session) · **F-14** (verify `sourceExcerpt` substring-exists in source) · **F-15** (delete dead legacy prompt or re-enable) · **F-16** (converge student/teacher engines onto one prompt/validation core over time).

---

## N. Open Questions (could not be confirmed from static inspection)

1. **Live resolution of the PDF conflict (F-02):** does the model actually follow the off-topic source over the topic rule? Needs a controlled batch run.
2. **F-01 real-world effect:** confirm on a live batch that `savedDraftCount`/`passedCount` stay 0 and all land as NEEDS_REVIEW.
3. **Guest metering (F-12):** exact behaviour of `checkSubscriptionAndLimit` when `studentId` is undefined (full `global-engine` not deep-read).
4. **DPP auto-generate (#11):** whether it calls an LLM or only assembles from the bank — not traced to its engine.
5. **Student practice engine quality (#6):** `ai-chat/practice-engine/global-engine` prompt/validation not line-audited; its difficulty/answer-validation parity with the teacher engine is unknown.
6. **Individual QC provider prompts** (`ai-provider/openai.ts`, `groq.ts`, `claude.ts`): their exact grading rubrics were not line-by-line audited.
7. **Exported-PDF fidelity (K):** page breaks, clipping, LaTeX, Hindi embedding not checked against a rendered artifact.
8. **Biology deterministic validation:** no equivalent of math/chem validators — is model-only NCERT alignment sufficient?

---

*End of audit. No files other than this report were created or modified. No generation was executed and no production data was written.*
