import test from "node:test";
import assert from "node:assert/strict";
import {
  renderFormulaContent,
  formatChemicalAndScientificText,
} from "../src/lib/test-portal/formula";
import {
  parseCamDrawDocument,
  exportCamDrawToSvgString,
} from "../src/lib/camdraw/renderer";

test("formats chemical formulas, ions, and powers of 10 with semantic sub/sup tags", () => {
  assert.equal(formatChemicalAndScientificText("H2O"), "H<sub>2</sub>O");
  assert.equal(formatChemicalAndScientificText("CO2"), "CO<sub>2</sub>");
  assert.equal(formatChemicalAndScientificText("H2SO4"), "H<sub>2</sub>SO<sub>4</sub>");
  assert.equal(formatChemicalAndScientificText("CH2FCOOH"), "CH<sub>2</sub>FCOOH");
  assert.equal(formatChemicalAndScientificText("C6H6"), "C<sub>6</sub>H<sub>6</sub>");
  assert.equal(formatChemicalAndScientificText("NH4+"), "NH<sub>4</sub><sup>+</sup>");
  assert.equal(formatChemicalAndScientificText("SO4^2-"), "SO<sub>4</sub><sup>2-</sup>");
  assert.equal(formatChemicalAndScientificText("Fe^3+"), "Fe<sup>3+</sup>");
  assert.equal(formatChemicalAndScientificText("Na^+ and Cl^-"), "Na<sup>+</sup> and Cl<sup>-</sup>");
  assert.equal(formatChemicalAndScientificText("K = 1.8 x 10^-5"), "K = 1.8 x 10<sup>-5</sup>");
  assert.equal(
    formatChemicalAndScientificText("p-NO2-C6H4-CH2+"),
    "p-NO<sub>2</sub>-C<sub>6</sub>H<sub>4</sub>-CH<sub>2</sub><sup>+</sup>"
  );
});

test("formatChemicalAndScientificText is idempotent and preserves URLs and question codes", () => {
  const sample = "In H2SO4 and SO4^2- (see Q51, C260003487, https://example.com/H2O/v2)";
  const once = formatChemicalAndScientificText(sample);
  const twice = formatChemicalAndScientificText(once);
  assert.equal(once, twice);
  assert.match(once, /https:\/\/example\.com\/H2O\/v2/);
  assert.match(once, /Q51/);
  assert.match(once, /C260003487/);
});

test("renderFormulaContent renders semantic sub/sup tags while escaping unsafe HTML", () => {
  const html = renderFormulaContent("H<sub>2</sub>SO<sub>4</sub> + <script>alert(1)</script>");
  assert.match(html, /H<sub>2<\/sub>SO<sub>4<\/sub>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("renderFormulaContent preserves Physics notation, vectors, variables, and KaTeX", () => {
  const physics = renderFormulaContent(
    "A particle moves with $\\vec{v} = 5\\hat{i}$ at $\\theta = 30^\\circ$, Δx = 10^-2 m, v1 = 4 m/s, m2 = 2 kg."
  );
  assert.match(physics, /katex/);
  assert.match(physics, /Δx/);
  assert.match(physics, /10<sup>-2<\/sup> m/);
  assert.match(physics, /v1 = 4 m\/s/);
  assert.match(physics, /m2 = 2 kg/);
});

test("CamDraw parser and SVG exporter preserve benzene ring and bond structures", () => {
  const doc = parseCamDrawDocument({
    version: 2,
    type: "chemical",
    canvas: { width: 800, height: 500, background: "transparent" },
    elements: [
      {
        id: "r1",
        type: "ring",
        ringType: "benzene",
        cx: 200,
        cy: 200,
        radius: 60,
        rotation: 0,
        aromaticCircle: true,
      },
      {
        id: "a1",
        type: "atom",
        symbol: "NH2",
        x: 200,
        y: 110,
      },
    ],
  });
  assert.ok(doc);
  assert.equal(doc.elements.length, 2);
  const svg = exportCamDrawToSvgString(doc);
  assert.match(svg, /<svg/);
  assert.match(svg, /<circle/);
  assert.match(svg, /NH2/);
});
