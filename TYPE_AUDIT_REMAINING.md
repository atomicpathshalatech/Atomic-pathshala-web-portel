# Type-error audit — remaining items (need your decision)

This branch's commits fixed every **safe, behavior-preserving** strict-mode type
error in `src/` (null/undefined guards, implicit-any annotations, missing imports,
an additive enum member). See commits `f489ecd`, `14c8799`, `c37a23e`, `d1fc062`,
and the batch that follows this file.

The errors below were **deliberately NOT auto-fixed** because each is either a
genuine runtime bug whose correct fix is a product/security decision, a shape
mismatch that could be hiding a real bug, or blocked on the `qbank-centralization`
branch. Band-aiding them (casting, `as any`, `!`) would hide the real problem.

---

## A. Real bugs — code references things that don't exist (runtime failures)

These behave like the `TS2304` class already fixed: at runtime they throw or pass
`undefined` where a value is required.

> **Update:** All of group A (A1, A2, A3, A4) is now **FIXED**.
> A1 was resolved with the owner's decision: added `CONTRACT_UPDATE`, `SYSTEM_VIEW`,
> `SYSTEM_MANAGE` to the permissions registry; `CONTRACT_UPDATE` granted to HR (plus
> ADMIN/FOUNDER who already hold everything); `SYSTEM_VIEW`/`SYSTEM_MANAGE` left to
> ADMIN/FOUNDER only. The check reads the static `ROLE_PERMISSION_DEFAULTS` map at
> runtime, so no DB seed/migration is required.

### A1. Missing RBAC permission constants (7 API routes) — SECURITY-SENSITIVE
The code reads permission keys that are **not defined** in the permissions registry
(`src/lib/rbac/permissions` or equivalent). `PERMISSIONS.X` is therefore `undefined`,
so the permission check on these endpoints is comparing against `undefined`:

| Route | Missing constant |
|---|---|
| `src/app/api/team/ai-infrastructure/route.ts` (21, 65) | `SYSTEM_VIEW`, `SYSTEM_MANAGE` |
| `src/app/api/team/employees/[id]/route.ts` (78) | `CONTRACT_UPDATE` |
| `src/app/api/team/employees/[id]/reissue-qr/route.ts` (19) | `CONTRACT_UPDATE` |
| `src/app/api/team/employees/[id]/revoke/route.ts` (23) | `CONTRACT_UPDATE` |
| `src/app/api/team/policies/[id]/route.ts` (26) | `CONTRACT_UPDATE` |
| `src/app/api/team/policies/route.ts` (38) | `CONTRACT_UPDATE` |

**Decision needed:** should each of these map to an existing permission (TypeScript
suggests `CONTRACT_CREATE` / `SEO_MANAGE`, but those are likely semantically wrong),
or should new permission constants (`SYSTEM_VIEW`, `SYSTEM_MANAGE`, `CONTRACT_UPDATE`)
be **added to the registry** and granted to the right roles? This is an access-control
change — I did not guess it. Until resolved, these endpoints' authorization is broken.

### A2. Undefined variable / bad imports (import or ReferenceError crash)
- `src/components/team-portal/QuestionFullReviewWorkspace.tsx` (2368): uses
  `previewLang` which is never defined — TS suggests `cbtPreviewLang`. Likely a
  rename left behind; confirm the intended variable.
- `src/components/crm/SimCallingModal.tsx` (17): imports `SimCard` from `lucide-react`,
  which has no such export → the module fails to import. Needs a real icon name.
- `src/lib/dashboard/executive-analytics.ts` (3): imports type `ActiveNowOverviewData`
  from `@/lib/analytics/session-tracking`, which doesn't export it. Needs the correct
  type name (the function `getActiveNowOverview` exists — likely its return type).

### A3. Call-signature mismatches (TS2554 — "expected 1 argument, got 2")
A function is being called with more args than it accepts — either the call or the
signature is stale. Confirm which is correct per call site:
- `src/app/api/team/qc/multi-model/audit/route.ts` (60, 86)
- `src/app/api/team/qc/multi-model/override/route.ts` (38)
- `src/components/live-class/StudentLiveClassRoom.tsx` (1510)
- `src/components/live-class/TeacherLiveClassRoom.tsx` (855)

### A4. Assign to read-only ref
- `src/components/live-class/TeacherLiveClassRoom.tsx` (509): assigns to `.current`
  on a value typed read-only. Either the ref is declared wrong or the assignment is
  illegitimate — needs a look at the ref's declaration.

---

## B. Shape / type mismatches — may be hiding real bugs (domain judgment)

Reading a property/field the type says doesn't exist, or passing the wrong shape.
These often mean the data really is missing at runtime (e.g. a `undefined` rendered
in the UI):

- `src/app/(student)/orders/[orderId]/receipt/page.tsx` (135, 166, 195): reads
  `state` and `totalTax` that aren't on the GST-config / `GstBreakdown` types — the
  receipt may be rendering `undefined` for tax. **Verify the invoice maths.**
- `src/lib/id-card/individual-sender.ts` (507, 509): reads `formattedNational` from a
  phone util that only returns `{ isValid, cleanPhone, formattedE164 }` → the ID-card
  WhatsApp message likely shows `undefined` for the phone.
- `src/app/(team)/team/ai-center/page.tsx`: reads `inputTokens`/`outputTokens` not on
  the telemetry entry type.
- `src/app/api/team/pyq/assignments/reviewers/route.ts` (21, 67, 68): `.role` property
  missing on the User shape (should go through the `roleId` relation), plus a
  `string[]` → `GlobalRole[]` enum cast.
- `src/lib/pyq/ai-orchestrator.ts` (105): `suggestedAnswer` is `string[]` but the
  target field is `string | null` — decide whether to join or change the field type.
- `src/components/pyq/PyqLibraryWorkspace.tsx` (278): `ExamNode` (no `slug`) used where
  `Exam` (requires `slug`) is expected; (566): indexing an empty-object type.
- AI providers `grok.ts` (4), `groq.ts`, `claude.ts`: return/param shape mismatches in
  the provider adapters — worth a careful pass since they affect AI calls.
- Long tail (1 each): `whatsapp/provider.ts`, `auth.ts`, `agreements/agreement-service.ts`,
  `test-reports/route.ts`, several modals and forms. Full list: run `npx tsc --noEmit`.

---

## C. Blocked on the `qbank-centralization` branch (~72 errors)

All errors in the extraction / question-verification pipeline reference Prisma models
and fields that **only exist on the unmerged `qbank-centralization` branch**
(`questionVerificationJob`, `aiModelRun`, `aiFieldSuggestion`, `reviewDecisionRecord`,
`assignedQuestionCode`, `publishedQuestionId`, `sourceSequenceNumber`, …). Files include
`src/lib/extraction/*`, `src/lib/questions/verification-service.ts`,
`metadata-service.ts`, `ai-audit-engine.ts`, `src/lib/ai-question-engine/*`.

Per your standing note (do **not** merge `qbank-centralization`), these cannot be fixed
without first deciding that branch's fate (merge its schema, or delete the dependent
feature code). **Not touched.**

---

## D. Not application code (ignored)

The root-level one-off scripts (`import-*.ts`, `compile-ch*.ts`, `crop-*.ts`,
`parse-*.ts`, `dump-*.ts`, `inspect-*.ts`, `test-*.ts`) and some `tests/*.test.ts`
files also have strict-mode errors, but they are scratch/CI code, not shipped `src/`,
so they were left alone.

---

## Recommendation
Turn `typecheck` back **on in CI** (currently the build ignores TS errors) so new
errors can't accumulate. Fix group A (real bugs) first — A1 is an access-control
correctness issue. Group B as time allows. Group C after the qbank decision.
