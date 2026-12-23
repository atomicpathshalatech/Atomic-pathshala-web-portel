// Tests of the app's window shell against a small stand-in portal (no real
// site, account, camera or YouTube): first load, links, payment pop-ups,
// PDF/downloads, no-internet page, page crash, small screens, shortcuts,
// and "the app is closed while a class is being sent".
//
//   node scripts/test-shell.mjs            (Linux without a display: xvfb-run -a …)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { _electron } from "playwright-core";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3297;
const ORIGIN = `http://localhost:${PORT}`;
const only = process.argv[2];
let pass = 0, fail = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}: ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`); };
async function until(fn, ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) { try { const v = await fn(); if (v) return v; } catch { /* window going away */ } if (Date.now() > end) return null; await sleep(150); }
}

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF");
function portal() {
  const s = http.createServer((req, res) => {
    const p = new URL(req.url, ORIGIN).pathname;
    if (p === "/notes.pdf") return res.writeHead(200, { "Content-Type": "application/pdf" }).end(PDF);
    if (p === "/file.zip") return res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": "attachment; filename=file.zip" }).end("zip");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>Portal</title><h1 id=h>${p}</h1><p>हिन्दी में पढ़ाई</p><input id=i>`);
  });
  return new Promise((r) => s.listen(PORT, "127.0.0.1", () => r(s)));
}
const close = (s) => new Promise((r) => { s.closeAllConnections(); s.close(r); });

async function launch(env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "atomic-shell-"));
  const app = await _electron.launch({
    executablePath: require("electron"),
    args: [...(process.platform === "linux" ? ["--no-sandbox"] : []), root],
    env: { ...process.env, XDG_CONFIG_HOME: home, APPDATA: home, ATOMIC_APP_URL: ORIGIN, ATOMIC_DENY_MEDIA: "1", ATOMIC_NO_UPDATES: "1", ...env },
  });
  await app.evaluate(({ shell, dialog }) => {
    globalThis.__ext = [];
    shell.openExternal = async (u) => { globalThis.__ext.push(u); };
    dialog.showMessageBox = async () => ({ response: 0 });
  });
  const page = await app.firstWindow();
  return { app, page, home };
}
const external = (app) => app.evaluate(() => globalThis.__ext);
const windows = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ id: w.id, url: w.webContents.getURL(), title: w.getTitle(), b: w.getBounds(), z: w.webContents.getZoomLevel(), fs: w.isFullScreen(), max: w.isMaximized() })));
const tests = {
  async links() {
    const s = await portal();
    const { app, page } = await launch();
    await page.waitForSelector("#h");
    check((await page.textContent("#h")) === "/team", "first load opens the portal");
    check(await page.evaluate(() => window.atomicDesktop?.isDesktop === true), "bridge present on the portal");
    check(await page.evaluate(() => typeof require === "undefined" && typeof process === "undefined"), "no Node in the page");
    for (const u of ["https://example.com/a", "http://example.com/b", "mailto:help@example.com", "tel:+910000000000"]) {
      await page.evaluate((x) => { window.open(x, "_blank"); }, u);
      check(await until(async () => (await external(app)).some((e) => e.startsWith(u)), 3000), `link opens outside the app: ${u.split(":")[0]}`);
    }
    await page.evaluate(() => { window.open("file:///etc/passwd"); window.open("ms-settings:x"); });
    await sleep(500);
    check(!(await external(app)).some((e) => /^(file|ms-settings)/.test(e)), "file: and unknown schemes are never handed to Windows");
    // a second app window is as locked down as the first
    await page.evaluate(() => { window.__w = window.open("/child", "_blank"); });
    const child = await until(() => app.windows().find((w) => w.url().endsWith("/child")));
    check(Boolean(child), "portal pages may open a second app window");
    if (child) {
      await child.waitForSelector("#h");
      await child.evaluate(() => { location.href = "https://evil.example/x"; });
      check(await until(async () => (await external(app)).some((e) => e.includes("evil.example")), 3000), "second window can't navigate away from the portal", child.url());
    }
    await app.close(); await close(s);
  },
  async payment() {
    const s = await portal();
    const { app, page } = await launch();
    await page.waitForSelector("#h");
    const r = await page.evaluate(() => { const w = window.open("", "_blank", "width=500,height=600"); if (!w) return "blocked"; w.document.write("<h1>bank</h1>"); window.__p = w; return w.opener === window ? "ok" : "no opener"; });
    check(r === "ok", "payment pop-up (netbanking / card OTP) opens and can report back", r);
    if (r === "ok") {
      await page.evaluate(() => { window.__p.location.href = "https://bank.example/otp"; });
      await sleep(1500);
      check(!(await external(app)).some((e) => e.includes("bank.example")), "bank page stays in the payment pop-up");
      await page.evaluate(() => window.__p.close());
      check(await until(async () => (await windows(app)).length === 1), "payment pop-up closes");
    }
    await app.close(); await close(s);
  },
  async files() {
    const s = await portal();
    const { app, page, home } = await launch();
    await page.waitForSelector("#h");
    await app.evaluate(({ session }, dir) => { session.defaultSession.on("will-download", (_e, i) => { i.setSavePath(dir + "/file.zip"); globalThis.__dl = 1; }); }, home);
    await page.evaluate(() => { window.open("/file.zip", "_blank"); });
    check(await until(() => fs.existsSync(path.join(home, "file.zip"))), "download saved");
    check(await until(async () => (await windows(app)).length === 1, 4000), "no blank window left behind after a download", await windows(app));
    await page.evaluate(() => { window.open("/notes.pdf", "_blank"); });
    await sleep(2500);
    check((await windows(app)).some((w) => w.url.endsWith("/notes.pdf")) && (await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().startsWith("chrome-extension://") || w.mainFrame.framesInSubtree.some((f) => f.url.startsWith("chrome-extension://"))))), "PDF opens in the app's viewer", await windows(app));
    await app.close(); await close(s);
  },
  async offline() {
    const { app, page } = await launch();
    await until(async () => (await page.title()) === "Atomic Pathshala" && (await page.$("button")));
    check(Boolean(await page.$("button")), "no internet at start: friendly page");
    const s = await portal();
    const t = Date.now();
    await page.click("button", { timeout: 3000 }).catch(() => undefined);
    const ok = await until(async () => (await page.$("#h")), 3000);
    check(Boolean(ok), "\"Try again\" button works at once", Date.now() - t);
    if (!ok) check(Boolean(await until(async () => (await page.$("#h")), 15000)), "page retries by itself");
    await close(s);
    await page.reload().catch(() => undefined);
    await until(() => page.$("button"));
    const s2 = await portal();
    check(Boolean(await until(() => page.$("#h"), 12_000)), "connection lost and back: portal reopens by itself");
    await app.close(); await close(s2);
  },
  async crash() {
    const s = await portal();
    const { app, page } = await launch();
    await page.waitForSelector("#h");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
    await sleep(3000);
    const alive = await app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return !w.webContents.isCrashed() && Promise.race([w.webContents.executeJavaScript("document.querySelector('#h')?.textContent"), new Promise((r) => setTimeout(() => r(null), 2000))]); });
    check(alive === "/team", "page crash: the portal reopens by itself", alive);
    await app.close().catch(() => undefined); await close(s);
  },
  async window() {
    const s = await portal();
    const { app, page } = await launch();
    await page.waitForSelector("#h");
    const wa = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
    const w = (await windows(app))[0];
    // A maximised window's frame lies up to 8 px outside the screen on each side; Windows does that for every app.
    const frame = w.max && process.platform === "win32" ? 16 : 0;
    check(w.b.width <= wa.width + frame && w.b.height <= wa.height + frame, `window fits the screen (${wa.width}×${wa.height})`, w.b);
    const mod = "Control";
    const key = (keyCode, modifiers = []) => app.evaluate(({ BrowserWindow }, k) => { const c = BrowserWindow.getAllWindows()[0].webContents; c.sendInputEvent({ type: "keyDown", ...k }); c.sendInputEvent({ type: "keyUp", ...k }); }, { keyCode, modifiers });
    await page.evaluate(() => { window.__mark = 1; });
    await key("F5");
    check(await until(async () => (await page.evaluate(() => window.__mark)) === undefined, 4000), "F5 refreshes");
    await page.waitForSelector("#h");
    await key("=", ["control"]);
    check(await until(async () => (await windows(app))[0].z > 0, 3000), `${mod} + zooms in`);
    await key("0", ["control"]);
    check(await until(async () => (await windows(app))[0].z === 0, 3000), `${mod} 0 resets the zoom`);
    await app.close(); await close(s);
  },
  // The app is closed in the middle of a class: its recording must be queued for upload.
  async quit() {
    if (process.platform === "win32") return console.log("SKIP: quit (uses a shell-script FFmpeg stand-in)");
    const s = await portal();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atomic-ff-"));
    const ff = path.join(dir, "ffmpeg");
    fs.writeFileSync(ff, '#!/bin/sh\ncase "$*" in *pipe:0*) cat >/dev/null; sleep 1;; esac\nexit 0\n', { mode: 0o755 });
    const { app, page, home } = await launch({ ATOMIC_FFMPEG_PATH: ff });
    await page.waitForSelector("#h");
    const started = await page.evaluate(async () => { try { return await window.atomicDesktop.encoder.start({ serverUrl: "rtmp://127.0.0.1/live", streamKey: "k", fps: 30, profile: "720p", scheduleId: "class12345" }); } catch (e) { return String(e); } });
    check(Boolean(started.runId), "class encoder started", started);
    await sleep(500);
    const gone = new Promise((r) => app.process().once("exit", r));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => undefined);
    const quit = await Promise.race([gone.then(() => true), sleep(12_000)]);
    check(Boolean(quit), "app closes after the class is wrapped up");
    const pending = path.join(home, "Atomic Pathshala Teacher", "recordings", "pending.json");
    check(fs.existsSync(pending) && JSON.parse(fs.readFileSync(pending, "utf8")).some((j) => j.scheduleId === "class12345"), "class recording is queued for upload when the app is closed mid-class");
    if (!quit) app.process().kill();
    await close(s);
  },
};
for (const [name, fn] of Object.entries(tests)) {
  if (only && only !== name) continue;
  console.log(`— ${name}`);
  try { await fn(); } catch (e) { check(false, `${name} ran`, String(e).slice(0, 300)); }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
