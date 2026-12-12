import { test } from "node:test";
import assert from "node:assert/strict";
import { hasComplexMath, renderLatexToPng, renderRichTextToPng } from "@/lib/questions/latex-image";
import { renderQuestionsToPptx } from "@/lib/questions/ppt-render";
import { DEFAULT_PPT_SETTINGS } from "@/lib/questions/question-ppt-plan";
import type { PptQuestionItem } from "@/app/api/team/questions/export-ppt/lookup/route";

test("hasComplexMath flags only image-worthy LaTeX", () => {
  assert.equal(hasComplexMath("plain text, no maths"), false);
  assert.equal(hasComplexMath("simple $x^2 + y_1$"), false); // sub/sup handled as text
  assert.equal(hasComplexMath("$\\int_0^1 x\\,dx$"), true);
  assert.equal(hasComplexMath("$\\frac{a}{b}$"), true);
  assert.equal(hasComplexMath("$\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}$"), true);
  assert.equal(hasComplexMath("$\\vec{F}=m\\vec{a}$"), true);
});

test("renderLatexToPng returns a PNG for complex maths", async () => {
  const r = await renderLatexToPng("\\int_0^1 x^2\\,dx = \\frac{1}{3}");
  assert.ok(r, "expected a render result");
  assert.ok(r!.dataUrl.startsWith("data:image/png;base64,"));
  assert.ok(r!.widthPx > 0 && r!.heightPx > 0);
});

test("renderRichTextToPng composes text + inline maths into one image", async () => {
  const r = await renderRichTextToPng("The integral $\\int_0^1 x\\,dx$ is small.", {
    maxWidthPx: 600,
    fontSizePx: 24,
  });
  assert.ok(r, "expected a composite image");
  assert.ok(r!.heightPx > 0 && r!.widthPx > 0);
});

test("renderRichTextToPng handles Hindi text with inline maths", async () => {
  const r = await renderRichTextToPng("किसी कण का वेग $v = \\frac{dx}{dt}$ है।", {
    maxWidthPx: 600,
    fontSizePx: 24,
  });
  assert.ok(r, "expected a Hindi composite image");
  assert.ok(r!.heightPx > 0 && r!.widthPx > 0);
});

test("renderQuestionsToPptx embeds images for complex-maths questions", async () => {
  const question: PptQuestionItem = {
    id: "Q1",
    questionCode: "Q1",
    subject: "Physics",
    chapter: null,
    topic: null,
    type: "SINGLE_CORRECT",
    difficulty: "MEDIUM",
    sourceLabel: null,
    imageUrl: null,
    camDrawData: null,
    english: {
      statement: "What is the value of $\\int_0^1 x^2\\,dx$?",
      options: { A: "$\\frac{1}{3}$", B: "1", C: "$\\frac{1}{2}$", D: "2" },
      correctOptionIds: ["A"],
    },
    hindi: null,
    warnings: [],
  };

  const { buffer, slideCount } = await renderQuestionsToPptx([question], DEFAULT_PPT_SETTINGS);
  assert.equal(slideCount >= 1, true);
  assert.ok(buffer.length > 10000, "deck should be non-trivial in size");
  assert.ok(buffer.toString("latin1").includes("ppt/media/"), "deck should embed media images");
});
