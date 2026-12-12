// Copies pdfjs-dist's worker file into public/ so it's served as a plain
// static asset instead of being resolved through webpack's
// `new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url)` pattern.
//
// Why this exists: that `new URL(...)` pattern makes Next's production
// webpack build treat the worker as a bundled JS asset and run Terser over
// it — but pdf.worker.min.mjs is a real ES module (top-level import/export),
// which Terser can't parse outside module context, so the Vercel build
// fails with "'import', and 'export' cannot be used outside of module
// code". Serving it from public/ instead means the browser just fetches it
// as-is; webpack/Terser never touch it.
//
// Runs on every `npm install` (see the "postinstall" script in
// package.json, right after `prisma generate`) so the copied file always
// matches whatever pdfjs-dist version is actually installed — it is NOT
// committed to git (see .gitignore) for exactly that reason.
const fs = require("fs");
const path = require("path");

const src = require.resolve("pdfjs-dist/build/pdf.worker.min.mjs");
const publicDir = path.join(__dirname, "..", "public");
const dest = path.join(publicDir, "pdf.worker.min.mjs");

fs.mkdirSync(publicDir, { recursive: true });
fs.copyFileSync(src, dest);

console.log(`[copy-pdf-worker] copied ${src} -> ${dest}`);

// Also copy pdf.js's cMaps (CJK/encoding maps) and the 14 standard PDF fonts
// into public/pdfjs so the NCERT reader loads them from our own origin instead
// of a public CDN (unpkg). The CDN fetch per page made the reader slow on weak
// networks and left Hindi / non-embedded fonts blank when the CDN was slow or
// blocked. Like the worker above, these are regenerated on every install (so
// they always match the installed pdfjs-dist) and are NOT committed to git.
const pdfjsRoot = path.dirname(path.dirname(require.resolve("pdfjs-dist/package.json")));
for (const name of ["cmaps", "standard_fonts"]) {
  const from = path.join(pdfjsRoot, "pdfjs-dist", name);
  const to = path.join(publicDir, "pdfjs", name);
  if (fs.existsSync(from)) {
    fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
    const n = fs.readdirSync(to).length;
    console.log(`[copy-pdf-worker] copied ${name} (${n} files) -> ${to}`);
  } else {
    console.warn(`[copy-pdf-worker] WARNING: ${from} not found; NCERT reader fonts/cmaps missing`);
  }
}
