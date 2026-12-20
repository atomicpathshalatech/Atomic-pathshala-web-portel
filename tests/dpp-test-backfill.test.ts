import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("F5a: ensureDppTest sets testId on all SectionQuestion create paths (source & structural check)", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "src/lib/dpp/dpp-test.ts"), "utf8");

  // Must not create SectionQuestion rows without testId
  assert.ok(src.includes("testId: created.id"), "Initial DPP test creation must set testId: created.id");
  const existingMatches = src.match(/testId:\s*existing\.id/g) || [];
  assert.ok(
    existingMatches.length >= 2,
    `Existing DPP test sync paths (update section + create missing section) must set testId: existing.id (found ${existingMatches.length})`
  );

  // Repeat generation / sync check: ensureDppTest checks `same` and deletes before re-creating
  assert.ok(
    src.includes("const same = current.length === wanted.length && current.every((id, i) => id === wanted[i])"),
    "ensureDppTest must short-circuit sectionQuestion rewrites when question list is unchanged"
  );
  assert.ok(
    src.includes("prisma.sectionQuestion.deleteMany({ where: { sectionId: section.id } })"),
    "ensureDppTest must clear prior sectionQuestions before re-inserting to prevent duplicates on repeat sync"
  );
});
