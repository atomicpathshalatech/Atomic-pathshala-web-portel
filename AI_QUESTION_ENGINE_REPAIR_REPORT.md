# Atomic Pathshala — AI Question Engine Repair Report (Phase 13)

Branch: `feat/academic-system-v2-repair`
Scope: findings F-01 … F-16 from `AI_QUESTION_GENERATION_SYSTEM_AUDIT.md`.
Rule compliance: no schema migration, no production writes, no env/secret changes, no destructive DB ops. Every test listed under "Test evidence" was actually executed.

---

## A. Executive summary

**What was broken.** QC-approved questions never auto-saved to the bank (F-01); a PDF on a different topic overrode the teacher's selected topic and the whole file was used as a fallback (F-02); Match-the-Following rendered as a merged two-column table (F-03/F-13); PDF "figures" were fabricated placeholder URLs (F-04); difficulty was taken on trust (F-05); English/Hindi answer keys could silently diverge (F-06); figure controls and a custom-instruction channel were missing or dead (F-07/F-08); a failed provider could be rewritten into an APPROVE vote (F-09); uploaded PDF text was fed to the LLM without injection framing (F-10); the generation endpoint had no rate limiting (F-11); unauthenticated guests could generate without any metering (F-12); source citations were stored unverified (F-14).

**What was fixed this session (P1/P2).** F-05, F-06, F-07, F-08, F-09, F-10, F-11, F-14 are fully implemented and unit-tested. F-04 no longer fabricates figures (real raster extraction documented as the next step). F-12 guest metering is wired to the pre-existing `guestUsage` store. F-15 was investigated and is **not** dead code (documented). F-16 shared components were extracted and the map is below. P0 (F-01, F-02, F-03/F-13 core) landed in the earlier commit `dd06199`.

**Production readiness.** Ready for **controlled staging validation**, not blind production. TypeScript compiles clean for all touched files; 52 new unit tests pass. The items that genuinely need a running app + real data (F-03 full render rollout, F-04 real extraction, F-12 live guest path, end-to-end PDF/preview parity) are called out under "Remaining risks" and must be exercised on staging before release.

---

## B. Finding-by-finding status

| ID | Original finding | Verified root cause | Fix implemented | Status |
|---|---|---|---|---|
| F-01 | QC-approved questions not saved | Draft gated on pre-demoted `report.isValid` | Independent `resolveDraftEligibility` (structural AND QC consensus) | **FIXED** (commit dd06199) |
| F-02 | PDF topic override + whole-file fallback | null `detectedTopic`, whole-file fallback, conflicting prompt | Chunk topic tagging, no whole-file fallback, NCERT-grounded insufficiency path, topic-authoritative prompt | **FIXED** (dd06199) |
| F-03/F-13 | Match not four columns; web≠PDF | merged-cell markdown table, isPdf-gated | Canonical `getMatchColumns` + shared `MatchColumnsTable` (label/content separate, screen+PDF), wired into QuizMode | **PARTIALLY FIXED** — core done; rollout to bilingual block / practice-pdf-render / test interface / editor pending app verification |
| F-04 | Fake placeholder figure URLs | text-only detection pushed a fake image row | Stopped fabricating image records; figure references logged, not invented | **PARTIALLY FIXED** — fabrication removed; real raster extraction (via confirmed `@napi-rs/canvas`+`pdfjs-dist`) is the documented follow-up |
| F-05 | Difficulty taken on trust | no post-generation check | `difficulty-estimator.ts` (subject-aware) + flag on ≥2-band mismatch; never relabels | **FIXED** |
| F-06 | EN/HI answer keys diverge | no cross-language validation | `validateBilingualAnswerKey` wired into createQuestion + both edit routes | **FIXED** |
| F-07 | figurePreference/imageMode not wired | only NCERT_FIGURE_ONLY had effect; figurePreference ignored | Threaded through to prompt builder with explicit FIGURE POLICY + conflict validation | **FIXED** |
| F-08 | No teacher custom-instruction channel | field absent in batch path | End-to-end field (UI textarea → route validation ≤1000 → job → prompt) with override guardrails | **FIXED** |
| F-09 | Abstention becomes fake APPROVE | failed reviewer rewritten `decision:"APPROVE"` | `ABSTAIN` decision + explicit quorum (≥2 genuine approvals) + completed/abstained/failed counts | **FIXED** |
| F-10 | PDF prompt-injection risk | source inlined without framing | Shared `wrapUntrustedSource` applied to generation + all 5 provider review prompts | **FIXED** (generation half in dd06199) |
| F-11 | No generation rate limiting | endpoint unthrottled | Postgres-backed per-user limits (3 concurrent / 6 per minute) using existing batch records | **FIXED** |
| F-12 | Guest generation unmetered | `studentId` undefined skips limit check | Wired existing `checkGuestUsage`/`recordGuestUsage` (hashed IP+UA) into the quiz route | **PARTIALLY FIXED** — logic complete + type-checked; NOT executed against a live guest request (no running server/DB this session) |
| F-14 | Citations stored unverified | model excerpt/pages trusted | `citation-verify.ts` verifies excerpt vs source + filters invalid pages before persist | **FIXED** |
| F-15 | Legacy validation prompt unused | only the BATCH path skips it | Confirmed LIVE via regenerate route; documented the flag so it is not deleted | **NOT REPRODUCED** (not dead code) |
| F-16 | Inconsistent engines | no shared QC components | Extracted shared, tested modules (see map); not every engine refactored | **PARTIALLY FIXED** |

---

## C. Changed files (this session, P1/P2)

New modules (pure, unit-tested):
- `src/lib/ai-question-engine/difficulty-estimator.ts` — subject-aware difficulty estimate + reconcile (F-05).
- `src/lib/ai-question-engine/citation-verify.ts` — excerpt/page verification (F-14).
- `src/lib/ai-provider/source-safety.ts` — untrusted-source wrapper (F-10).

Changed:
- `src/lib/questions/question-integrity.ts` — `validateBilingualAnswerKey`, `normalizeCorrectOptionIds` (F-06).
- `src/lib/questions/question-management-service.ts` — bilingual key guard in `createQuestion` (F-06).
- `src/app/api/team/questions/[id]/route.ts`, `src/app/api/team/questions/bilingual/[id]/route.ts` — bilingual key guard on edit (F-06).
- `src/lib/question-qc/decision-engine.ts`, `src/lib/ai-provider/types.ts` — ABSTAIN decision + `ReviewQuorum` + genuine-approval quorum (F-09).
- `src/lib/ai-provider/{gemini,openai,claude,groq,grok}.ts` — untrusted-source framing in review prompts (F-10).
- `src/lib/ai-question-engine/job-runner.ts` — difficulty flag (F-05), citation sanitize (F-14), figure/custom params passthrough (F-07/F-08).
- `src/lib/ai-question-engine/prompt-templates.ts`, `provider-interface.ts`, `gemini-provider.ts` — imageMode/figurePreference/customInstruction plumbing + prompt clauses (F-07/F-08).
- `src/app/api/team/ai-questions/generate/route.ts` — custom-instruction validation, figure-combo validation, rate limiting (F-07/F-08/F-11).
- `src/components/ai-question-generator/{AiQuestionStudio,TaxonomyConfigStep}.tsx` — custom-instruction UI (F-08).
- `src/lib/ai-question-engine/pdf-processor.ts` — stop fabricating figures (F-04).
- `src/lib/ai-question-engine/validator-pipeline.ts` — document live legacy path (F-15).
- `src/app/api/ai-chat/quiz/route.ts` — guest metering (F-12).

New tests: `tests/ai-difficulty-estimator.test.ts`, `ai-bilingual-answer-key.test.ts`, `ai-citation-verify.test.ts`, `ai-qc-quorum.test.ts`, `ai-generation-prompt.test.ts`.

## D. Database changes

**None.** No Prisma schema or migration changes. `ReviewQuorum` and the difficulty assessment are stored inside existing JSON columns (`validationReport`, QC payload). F-11/F-12 reuse existing tables (`AiGenerationBatch`, `guestUsage`, `usageEvent`). Nothing was migrated or written in production.

## E. Test evidence (executed)

- `npx tsx --test` over the 8 AI-engine suites → **52 passed / 0 failed**.
- `tsc --noEmit` (full project) → **0 type errors in any touched file** (see Remaining risks for the full-build caveat).
- Not executed (no running server/DB): live batch generation, live guest quiz request, PDF upload + render, browser render parity.

## F. Remaining risks

- **F-03 full rollout & F-04 real extraction & F-12 live path** need staging + real data; not runtime-verified here.
- Difficulty estimator (F-05) is a transparent heuristic, not calibrated — it only flags, never relabels.
- Guest metering (F-12) keys on hashed IP+UA; shared NAT (one school) shares the 5/day guest cap. Authenticated classroom use is unaffected.
- Rate limits (F-11) are conservative defaults (3 concurrent / 6 per min per user); tune if real teacher workflows need more.
- Provider prompt changes (F-07/F-08/F-10) are verified by prompt-string unit tests, not by live model output.

## G. Deployment checklist

1. Merge branch; run `npm run build` in CI (project ignores TS/ESLint errors at build — rely on the `tsc` gate above).
2. No migration required. No new env vars.
3. Staging smoke: (a) generate a batch, confirm drafts save and counters are non-zero (F-01); (b) topic-A + PDF-B upload → no topic-B questions (F-02); (c) a Match question renders four columns in web and PDF (F-03); (d) hit the generate endpoint rapidly → 429 (F-11); (e) guest quiz past the daily cap → 429 (F-12).
4. Rollback: revert the branch; no data migration to undo.

## H. Final verdict

**Ready for controlled staging testing.** Not production-ready until the staging smoke tests above (especially F-03 render parity, F-04, and the live F-12 guest path) pass. Build success alone is not sufficient evidence.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
