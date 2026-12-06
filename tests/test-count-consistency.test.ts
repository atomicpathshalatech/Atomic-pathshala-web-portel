import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Author Studio does not truncate section counts or collide on 0-based order", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "src/app/(team)/team/tests/[id]/author/page.tsx"),
    "utf8"
  );
  assert.doesNotMatch(src, /Math\.min\(sec\.questions\.length,\s*totalCount\)/);
  assert.doesNotMatch(src, /sec\.questions\.slice\(0,\s*secObj\.total\)/);
  assert.match(src, /usedOffsets/);
});

test("scheduled-publish blocks publication when a section overflows targetCount", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "src/lib/tests/scheduled-publish.ts"),
    "utf8"
  );
  assert.match(src, /s\.questions\.length > \(s\.targetCount \?\? 0\)/);
});

test("test questions POST API enforces section.targetCount inside withTestLock", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "src/app/api/team/tests/[id]/questions/route.ts"),
    "utf8"
  );
  assert.match(src, /currentSectionCount \+ toAdd\.length > section\.targetCount/);
});
