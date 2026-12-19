import { test } from "node:test";
import assert from "node:assert/strict";
import {
  verifyExcerpt,
  extractSourcePages,
  sanitizeCitation,
} from "@/lib/ai-question-engine/citation-verify";

const SOURCE =
  "[Page 12] Photosynthesis is the process by which green plants synthesize food using sunlight.\n\n" +
  "[Page 13] The light reactions occur in the thylakoid membranes of the chloroplast.";

test("extractSourcePages reads [Page N] markers", () => {
  const pages = extractSourcePages(SOURCE);
  assert.ok(pages.has(12) && pages.has(13));
  assert.equal(pages.has(99), false);
});

test("verifyExcerpt accepts a genuine verbatim excerpt", () => {
  assert.equal(
    verifyExcerpt("green plants synthesize food using sunlight", SOURCE),
    true
  );
});

test("verifyExcerpt rejects a hallucinated excerpt", () => {
  assert.equal(
    verifyExcerpt("Mitochondria produce ATP through oxidative phosphorylation", SOURCE),
    false
  );
});

test("verifyExcerpt rejects a too-short excerpt", () => {
  assert.equal(verifyExcerpt("plants", SOURCE), false);
});

test("sanitizeCitation keeps a verified excerpt and valid page", () => {
  const r = sanitizeCitation(
    { sourceExcerpt: "light reactions occur in the thylakoid membranes", sourcePageNumbers: [13] },
    SOURCE
  );
  assert.equal(r.sourceExcerpt !== null, true);
  assert.deepEqual(r.sourcePageNumbers, [13]);
  assert.equal(r.unverified, false);
});

test("sanitizeCitation drops a hallucinated excerpt and invalid page", () => {
  const r = sanitizeCitation(
    { sourceExcerpt: "Krebs cycle intermediates accumulate in the matrix", sourcePageNumbers: [99] },
    SOURCE
  );
  assert.equal(r.sourceExcerpt, null);
  assert.deepEqual(r.sourcePageNumbers, []);
  assert.equal(r.unverified, true);
  assert.ok(r.note);
});

test("sanitizeCitation clears citations when there is no source text", () => {
  const r = sanitizeCitation(
    { sourceExcerpt: "anything", sourcePageNumbers: [1] },
    ""
  );
  assert.equal(r.sourceExcerpt, null);
  assert.deepEqual(r.sourcePageNumbers, []);
  assert.equal(r.unverified, true);
});
