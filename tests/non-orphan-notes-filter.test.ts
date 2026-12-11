import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Regression guard for the bug where every conducted class whose
 * `notes` column IS NULL vanished from the student schedule, batch-home and
 * every team listing — and then surfaced as "Class not found" when a student
 * tapped Play Class on a synthesized fallback item.
 *
 * Root cause: `NON_ORPHAN_SCHEDULE_WHERE` used `NOT: { notes: "Chapter deleted" }`.
 * In SQL that compiles to `NOT(notes = 'Chapter deleted')`, which evaluates to
 * NULL (not TRUE) for every `notes IS NULL` row, so Postgres filtered them out.
 * On one batch this hid 63 of 95 classes.
 *
 * The filter must only drop rows explicitly tombstoned `notes = "Chapter deleted"`
 * and must keep `notes IS NULL` rows.
 */
const src = readFileSync(
  join(process.cwd(), "src/lib/schedule/orphan-cleanup.ts"),
  "utf8"
);

function nonOrphanBlock(): string {
  const start = src.indexOf("NON_ORPHAN_SCHEDULE_WHERE");
  assert.ok(start >= 0, "NON_ORPHAN_SCHEDULE_WHERE must be exported");
  // Grab a generous window covering the whole object literal, then strip
  // // line comments so prose explaining the old bug isn't matched as code.
  return src
    .slice(start, start + 1200)
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
}

test("filter does NOT use the null-excluding NOT: { notes } form", () => {
  const block = nonOrphanBlock();
  assert.doesNotMatch(
    block,
    /NOT:\s*\{\s*notes:\s*["']Chapter deleted["']\s*\}/,
    "a bare NOT: { notes: 'Chapter deleted' } silently drops every notes IS NULL row"
  );
});

test("filter keeps notes IS NULL rows via an explicit null branch", () => {
  const block = nonOrphanBlock();
  assert.match(
    block,
    /notes:\s*null/,
    "must explicitly allow notes: null so normally-conducted classes survive"
  );
  assert.match(
    block,
    /notes:\s*\{\s*not:\s*["']Chapter deleted["']\s*\}/,
    "must still exclude the explicitly tombstoned notes = 'Chapter deleted' rows"
  );
  // The null branch and the tombstone-exclusion must sit in the same OR.
  assert.match(
    block,
    /OR:\s*\[\s*\{\s*notes:\s*null\s*\}\s*,\s*\{\s*notes:\s*\{\s*not:\s*["']Chapter deleted["']\s*\}\s*\}\s*\]/,
    "the null allowance and the tombstone exclusion must be OR-combined"
  );
});

test("chapter/lecture active-state branches are preserved", () => {
  const block = nonOrphanBlock();
  assert.match(block, /chapterId:\s*null/, "chapter-null branch must remain");
  assert.match(block, /lectureId:\s*null/, "lecture-null branch must remain");
  assert.match(block, /ACTIVE_CHAPTER_WHERE/, "active-chapter gate must remain");
});
