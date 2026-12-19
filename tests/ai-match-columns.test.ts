import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getMatchColumns, splitLabelledCell, stripMatchTableText } from "@/lib/questions/match-columns";

/**
 * Finding F-03 / F-13 — four-column Match-the-Following canonical structure.
 * Verifies label/content are kept as SEPARATE cells (so the renderer can show
 * four visual columns, not a merged two-column table) for both explicit
 * structured columns and a markdown table embedded in the stem.
 */
describe("F-03 match columns", () => {
  it("splits a merged '(A) Benzene' cell into label + text", () => {
    assert.deepEqual(splitLabelledCell("(A) Benzene"), { label: "A", text: "Benzene" });
    assert.deepEqual(splitLabelledCell("P - 4"), { label: "P", text: "4" });
    assert.deepEqual(splitLabelledCell("II. Something here"), { label: "II", text: "Something here" });
  });

  it("builds 2-column structure from explicit columnI/columnII", () => {
    const m = getMatchColumns({
      columnI: [{ label: "A", text: "Benzene" }, { label: "B", text: "Cyclohexane" }],
      columnII: [{ label: "P", text: "4" }, { label: "Q", text: "1" }],
    });
    assert.ok(m);
    assert.equal(m!.colI.length, 2);
    assert.deepEqual(m!.colI[0], { label: "A", text: "Benzene" });
    assert.deepEqual(m!.colII[1], { label: "Q", text: "1" });
    assert.equal(m!.titleIII, undefined);
  });

  it("parses a 2-column markdown table from the stem into separate label/content", () => {
    const stem =
      "Match Column-I with Column-II.\n\nColumn-I | Column-II\n---|---\n(A) Benzene | (P) 4\n(B) Cyclohexane | (Q) 1\n(C) Naphthalene | (R) 7";
    const m = getMatchColumns({ statement: stem });
    assert.ok(m, "should detect a match table");
    assert.equal(m!.colI.length, 3);
    assert.deepEqual(m!.colI[0], { label: "A", text: "Benzene" });
    assert.deepEqual(m!.colII[0], { label: "P", text: "4" });
    assert.deepEqual(m!.colI[2], { label: "C", text: "Naphthalene" });
  });

  it("parses a 3-column match table", () => {
    const stem =
      "Match the columns.\n\nColumn-I | Column-II | Column-III\n---|---|---\n(A) Hormone | (I) Gland | (P) Target\n(B) Insulin | (II) Pancreas | (Q) Glucose\n(C) Thyroxine | (III) Thyroid | (R) Metabolism";
    const m = getMatchColumns({ statement: stem });
    assert.ok(m);
    assert.ok(m!.colIII, "third column present");
    assert.equal(m!.colIII!.length, 3);
    assert.deepEqual(m!.colIII![0], { label: "P", text: "Target" });
  });

  it("returns null for a non-match question", () => {
    assert.equal(getMatchColumns({ statement: "What is the SI unit of force?" }), null);
  });

  it("strips the match table out of the stem so it is not shown twice", () => {
    const stem = "Match Column-I with Column-II.\n\nColumn-I | Column-II\n---|---\n(A) Benzene | (P) 4\n(B) Cyclohexane | (Q) 1";
    const stripped = stripMatchTableText(stem);
    assert.ok(!stripped.includes("|"), "no table pipes remain");
    assert.ok(stripped.includes("Match Column-I"), "intro line preserved");
  });

  it("leaves a stem with no table unchanged", () => {
    const stem = "Assertion (A): X.\nReason (R): Y.";
    assert.equal(stripMatchTableText(stem), stem);
  });
});
