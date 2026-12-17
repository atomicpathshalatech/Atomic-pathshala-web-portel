import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

let cachedFontFaceCss: string | null = null;
let cachedFontReport: {
  timesRegular: boolean;
  timesBold: boolean;
  kokilaRegular: boolean;
  kokilaBold: boolean;
} | null = null;

function loadFontBase64(filename: string): string | null {
  try {
    const filePath = join(process.cwd(), "public", "fonts", filename);
    if (!existsSync(filePath)) return null;
    return readFileSync(filePath).toString("base64");
  } catch {
    return null;
  }
}

/**
 * Loads Atomic Pathshala's canonical print fonts from public/fonts/:
 * - English: Times New Roman (times.ttf, timesbd.ttf)
 * - Hindi: Kokila (kokila.ttf, kokilab.ttf)
 *
 * Returns @font-face CSS with embedded base64 TrueType data URIs so headless
 * Chromium embeds the actual font subsets into generated A4 PDFs without
 * relying on external network fonts.
 */
export function getEmbeddedPdfFontsCss(): string {
  if (cachedFontFaceCss !== null) return cachedFontFaceCss;

  const timesReg = loadFontBase64("times.ttf");
  const timesBold = loadFontBase64("timesbd.ttf");
  const kokilaReg = loadFontBase64("kokila.ttf");
  const kokilaBold = loadFontBase64("kokilab.ttf");

  cachedFontReport = {
    timesRegular: Boolean(timesReg),
    timesBold: Boolean(timesBold),
    kokilaRegular: Boolean(kokilaReg),
    kokilaBold: Boolean(kokilaBold),
  };

  const rules: string[] = [];
  if (timesReg) {
    rules.push(
      `@font-face { font-family: 'Times New Roman'; src: url('data:font/ttf;base64,${timesReg}') format('truetype'); font-weight: 400; font-style: normal; font-display: swap; }`
    );
  }
  if (timesBold) {
    rules.push(
      `@font-face { font-family: 'Times New Roman'; src: url('data:font/ttf;base64,${timesBold}') format('truetype'); font-weight: 700; font-style: normal; font-display: swap; }`
    );
  }
  if (kokilaReg) {
    rules.push(
      `@font-face { font-family: 'Kokila'; src: url('data:font/ttf;base64,${kokilaReg}') format('truetype'); font-weight: 400; font-style: normal; font-display: swap; }`
    );
  }
  if (kokilaBold) {
    rules.push(
      `@font-face { font-family: 'Kokila'; src: url('data:font/ttf;base64,${kokilaBold}') format('truetype'); font-weight: 700; font-style: normal; font-display: swap; }`
    );
  }

  cachedFontFaceCss = rules.join("\n    ");
  return cachedFontFaceCss;
}

export function getEmbeddedFontAvailability() {
  if (!cachedFontReport) getEmbeddedPdfFontsCss();
  return cachedFontReport!;
}
