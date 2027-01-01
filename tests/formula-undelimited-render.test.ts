import { test } from "node:test";
import assert from "node:assert/strict";
import { renderFormulaContent, hasUnrenderedLatex } from "@/lib/test-portal/formula";

/** Visible text only: drop KaTeX's hidden TeX annotation and all tags. */
function rawLeftInVisible(html: string): boolean {
  return hasUnrenderedLatex(html);
}
function visibleText(html: string): string {
  return html
    .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, "")
    .replace(/<[^>]+>/g, "");
}

// Problem 1: every undelimited formula renders (no raw ^{ / _{ in visible output).
const MUST_RENDER = [
  "K=[A]^{3/2} [B]^{-1} [C]^{1/2}",
  "K=[A]^{0} [B]^{2}",
  "K=[A]^{1/2} [B]^{1/2} [C]^{-1}",
  "K=[A]^{2} [B]^{1}",
  "r=K[A]^{3/2}",
  "Rate = k[A]^{1/2}[B]^{1/2}[C]^{-1}",
  "t_{1/2}",
  "(x+1)^{2}",
  "[Fe(CN)_{6}]^{4-}",
  "$K=[A]^{0}[B]^{2}$",
  "10^{-3} s^{-1}",
  "Fe^{3+}",
  "v^{2}=u^{2}+2as",
];

for (const s of MUST_RENDER) {
  test(`renders undelimited formula: ${s}`, () => {
    const html = renderFormulaContent(s);
    assert.equal(rawLeftInVisible(html), false, `raw LaTeX left in visible output for: ${s}`);
  });
}

// Must NOT turn prose / Hindi / bare (A)/[A] into math or mangle it.
const MUST_NOT_CHANGE: [string, string][] = [
  ["english", "Which of the following rate law expression represent zero order reaction :-"],
  ["hindi", "निम्नलिखित में से कौन सा दर नियम व्यंजक शून्य कोटि अभिक्रिया को दर्शाता है :-"],
  ["prose (A)", "Choose option (A) if correct and (B) otherwise."],
  ["prose [A]", "The concentration of reactant A is written as [A] in rate laws."],
  ["plain", "This is a normal sentence with no math at all."],
];

for (const [label, s] of MUST_NOT_CHANGE) {
  test(`leaves prose unchanged: ${label}`, () => {
    const out = visibleText(renderFormulaContent(s)).replace(/\s+/g, " ").trim();
    assert.equal(out, s.replace(/\s+/g, " ").trim());
  });
}

// Badge logic: raw input -> "Check formula"; delimited/rendered -> "Rendered".
test("hasUnrenderedLatex flags raw, clears rendered", () => {
  assert.equal(hasUnrenderedLatex(renderFormulaContent("normal words only")), false);
  assert.equal(hasUnrenderedLatex(renderFormulaContent("K=[A]^{0} [B]^{2}")), false); // now renders
  // A genuinely broken command that KaTeX cannot render stays flagged:
  assert.equal(hasUnrenderedLatex("<span>\\nosuchcmd leftover</span>"), true);
});
