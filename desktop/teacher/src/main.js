"use strict";

/**
 * Atomic Pathshala (Windows app) — Electron main process.
 *
 * The app is a thin, locked-down shell around the existing teacher portal
 * (the same whiteboard, schedule and class controls teachers already use),
 * plus desktop-only capabilities the web page can't have — above all, a
 * local encoder that sends the class to YouTube (step 9). The teacher never
 * sees OBS, RTMP URLs or stream keys.
 *
 * Security posture:
 *   - one trusted origin (config.js); every other navigation/popup goes to
 *     the system browser;
 *   - contextIsolation + sandbox, no Node in the page; the page only gets
 *     the small `window.atomicDesktop` bridge from preload.js, and only on
 *     the trusted origin;
 *   - camera/mic/fullscreen are granted to the trusted origin only;
 *   - every IPC call re-checks that it came from the trusted origin.
 */

const { app, BrowserWindow, dialog, ipcMain, session, screen, Menu, nativeImage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { appUrl, isTrustedUrl } = require("./config");
const { registerEncoderIpc } = require("./encoder-ipc");
const { registerStageIpc, closeStage } = require("./stage-window");
const { registerYoutubeChatIpc, stopChat } = require("./youtube-chat");
const { startSilentUpdates } = require("./updater");
const { secureWindow, closeBlankDownloadWindows } = require("./window-security");
const { addShortcuts, addEditMenu } = require("./window-input");
const { log, pruneLogs, safeUrl } = require("./log");

// Shown instead of Chromium's bare error page when the site cannot be
// reached (no internet, Wi-Fi still connecting at start-up). It retries by
// itself, so the app opens as soon as the connection is back.
function offlinePage(target, message = "Check the internet connection. The app opens by itself as soon as it is back.") {
  // In a script (not an onclick="…" attribute, where the quotes around the address ended the attribute and the button did nothing).
  const address = JSON.stringify(target).replace(/</g, "\\u003c");
  const html = `<!doctype html><meta charset="utf-8"><title>Atomic Pathshala</title>
<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0d14;color:#e5e7eb;font-family:Segoe UI,system-ui,sans-serif;text-align:center">
<div><h2 style="margin:0 0 8px">Connecting to Atomic Pathshala…</h2>
<p style="color:#9ca3af;margin:0 0 16px">${message}</p>
<button id="retry" style="padding:10px 18px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-size:14px;cursor:pointer">Try again</button></div>
<script>function go(){location.href=${address}}document.getElementById("retry").onclick=go;setTimeout(go,8000)</script></body>`;
  return "data:text/html;charset=utf-8," + encodeURIComponent(html);
}

const SMOKE = process.argv.includes("--smoke") || process.argv.includes("--smoke-untrusted");
// --smoke-untrusted: loads a page from another origin and passes only if the
// desktop bridge is NOT exposed there.
const SMOKE_UNTRUSTED = process.argv.includes("--smoke-untrusted");
// notifications: class / test / notice alerts as Windows notifications (only the trusted Atomic origin, like the rest).
const ALLOWED_PERMISSIONS = new Set(["media", "fullscreen", "clipboard-sanitized-write", "notifications"]);
// Test hooks (used by scripts/test-desktop-e2e.mjs, never set in normal use):
//   ATOMIC_START_PATH       page to open instead of /team
//   ATOMIC_DENY_MEDIA=1     refuse camera/mic (tests must not switch on the real webcam)
//   ATOMIC_SMOKE_WAIT_FOR   global the page sets when its self-test is done
//   ATOMIC_SMOKE_MINIMIZE=1|late  show the window, then minimise it at load (1) or 4 s into streaming (late)
const DENY_MEDIA = process.env.ATOMIC_DENY_MEDIA === "1";
const SMOKE_MINIMIZE = process.env.ATOMIC_SMOKE_MINIMIZE === "1" || process.env.ATOMIC_SMOKE_MINIMIZE === "late";

// A class must keep streaming while the teacher switches to another app or
// minimises this window. backgroundThrottling:false (below) only covers
// timers; Chromium also stops painting occluded/minimised windows — the
// stage canvas then yields NO frames and YouTube reports "No data" /
// 11-second keyframes (seen in the first real test class).
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion,IntensiveWakeUpThrottling");

// The app was called "Atomic Pathshala Teacher" before it became one app for
// everyone. Keep its old data folder so an updated install stays signed in.
app.setPath("userData", path.join(app.getPath("appData"), "Atomic Pathshala Teacher"));

// Windows shows an app's notifications under this id (the installer's shortcut carries the same appId).
if (process.platform === "win32") app.setAppUserModelId("in.atomicpathshala.teacher");

if (!SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;

// Something unexpected in the background must not put a code dialog in front of a class.
process.on("uncaughtException", (err) => log(`uncaught: ${err && err.stack ? err.stack : err}`));
process.on("unhandledRejection", (err) => log(`unhandled: ${err && err.stack ? err.stack : err}`));

function trustedSender(event) {
  const url = event.senderFrame?.url || "";
  return isTrustedUrl(url);
}

function hardenSession(ses) {
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details.requestingUrl || webContents.getURL();
    if (DENY_MEDIA && permission === "media") return callback(false);
    callback(ALLOWED_PERMISSIONS.has(permission) && isTrustedUrl(origin));
  });
  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if (DENY_MEDIA && permission === "media") return false;
    return ALLOWED_PERMISSIONS.has(permission) && isTrustedUrl(requestingOrigin);
  });
}

function createWindow() {
  const start = SMOKE_UNTRUSTED ? "data:text/html,<h1>untrusted</h1>" : new URL(process.env.ATOMIC_START_PATH || "/team", appUrl()).toString();
  const outsideIco = path.join(process.resourcesPath || "", "../icon.ico");
  const localIco = path.join(__dirname, "icon.ico");
  const iconPath = process.platform === "win32"
    ? (fs.existsSync(outsideIco) ? outsideIco : localIco)
    : path.join(__dirname, "icon.png");
  const winIcon = nativeImage.createFromPath(iconPath);

  // Never larger than the screen: a 1366×768 laptop at 125% scaling has only 1093×614 to give.
  const area = screen.getPrimaryDisplay().workAreaSize;
  const small = area.width < 1440 || area.height < 900;

  mainWindow = new BrowserWindow({
    width: Math.min(1440, area.width),
    height: Math.min(900, area.height),
    minWidth: Math.min(800, area.width),
    minHeight: Math.min(500, area.height),
    show: !SMOKE || SMOKE_MINIMIZE,
    title: "Atomic Pathshala",
    icon: !winIcon.isEmpty() ? winIcon : path.join(__dirname, "icon.png"),
    backgroundColor: "#0b0d14",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      // The class keeps streaming when the window is covered or minimised:
      // the stage compositor's timers must not be throttled.
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  if (process.platform === "win32" && !winIcon.isEmpty()) {
    try {
      mainWindow.setIcon(winIcon);
    } catch {}
  }

  const wc = mainWindow.webContents;
  if (small && !SMOKE) mainWindow.maximize();
  secureWindow(mainWindow, { icon: winIcon.isEmpty() ? undefined : winIcon });
  addShortcuts(mainWindow);
  addEditMenu(mainWindow);
  wc.on("will-attach-webview", (event) => event.preventDefault());
  // No connection: a friendly page that retries, not a blank error screen.
  wc.on("did-fail-load", (_event, code, desc, url, isMainFrame) => {
    if (SMOKE || !isMainFrame || code === -3 /* aborted by a new navigation */) return;
    if (!isTrustedUrl(url)) return;
    log(`page not loaded (${code} ${desc}): ${safeUrl(url)}`);
    wc.loadURL(offlinePage(url)).catch(() => undefined);
  });
  if (!SMOKE) recoverFromCrashes(mainWindow);

  // A failed load is handled by did-fail-load above.
  mainWindow.loadURL(start).catch(() => undefined);
  mainWindow.on("closed", () => {
    mainWindow = null;
    closeStage(); // the offscreen stage never outlives the teacher's window
    stopChat();
  });
  return mainWindow;
}

/** The page process died or hangs: bring the portal back instead of leaving a white window. */
function recoverFromCrashes(win) {
  const wc = win.webContents;
  let crashes = [];
  wc.on("render-process-gone", (_event, details) => {
    log(`page process gone: ${details.reason} (${details.exitCode})`);
    if (details.reason === "clean-exit" || win.isDestroyed()) return;
    const url = isTrustedUrl(wc.getURL()) ? wc.getURL() : appUrl().toString();
    crashes = crashes.filter((t) => Date.now() - t < 60_000);
    crashes.push(Date.now());
    // Crashing over and over: wait on a plain page rather than spin.
    const next = crashes.length > 3 ? offlinePage(url, "Something went wrong on this page. It reopens by itself in a few seconds.") : url;
    setTimeout(() => {
      if (!win.isDestroyed()) wc.loadURL(next).catch(() => undefined);
    }, 500);
  });
  let asking = false;
  win.on("unresponsive", async () => {
    if (asking) return;
    asking = true;
    log("page not responding");
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      title: "Atomic Pathshala",
      message: "This page is not responding.",
      detail: "You can wait, or reload the page.",
      buttons: ["Wait", "Reload"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    asking = false;
    if (response === 1 && !win.isDestroyed()) wc.forcefullyCrashRenderer(); // reopened by render-process-gone
  });
}

function registerIpc() {
  ipcMain.handle("desktop:info", (event) => {
    if (!trustedSender(event)) throw new Error("untrusted sender");
    return {
      appVersion: app.getVersion(),
      electron: process.versions.electron,
      platform: process.platform,
      arch: process.arch,
    };
  });
  ipcMain.on("desktop:trusted-origin", (event) => {
    // Answered synchronously to the preload, which exposes the bridge only
    // when the page it runs in is the trusted origin.
    event.returnValue = appUrl().origin;
  });
  registerEncoderIpc({ ipcMain, trustedSender });
  registerStageIpc({ ipcMain, trustedSender, preloadPath: path.join(__dirname, "preload.js") });
  registerYoutubeChatIpc({ ipcMain, trustedSender });
}

async function runSmoke() {
  const win = createWindow();
  const wc = win.webContents;
  const result = { url: null, loaded: false, bridge: null, error: null };
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("load timeout")), 45_000);
      wc.once("did-finish-load", () => {
        clearTimeout(timer);
        resolve();
      });
      wc.once("did-fail-load", (_e, code, desc) => {
        clearTimeout(timer);
        reject(new Error(`did-fail-load ${code} ${desc}`));
      });
    });
    result.loaded = true;
    result.url = wc.getURL();
    if (SMOKE_MINIMIZE) setTimeout(() => win.minimize(), process.env.ATOMIC_SMOKE_MINIMIZE === "late" ? 4000 : 0);
    const waitFor = process.env.ATOMIC_SMOKE_WAIT_FOR;
    if (waitFor && /^[A-Za-z_$][\w$]*$/.test(waitFor)) {
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline) {
        const done = await wc.executeJavaScript(`typeof window[${JSON.stringify(waitFor)}] !== "undefined"`);
        if (done) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      result.selftest = await wc.executeJavaScript(`window[${JSON.stringify(waitFor)}] ?? null`);
    }
    result.bridge = await wc.executeJavaScript(
      "(async () => window.atomicDesktop ? { isDesktop: window.atomicDesktop.isDesktop, info: await window.atomicDesktop.info(), encoder: await window.atomicDesktop.encoder.probe() } : null)()"
    );
  } catch (err) {
    result.error = String(err && err.message ? err.message : err);
  }
  process.stdout.write(`ATOMIC_SMOKE ${JSON.stringify(result)}\n`);
  const ok = SMOKE_UNTRUSTED ? result.loaded && result.bridge === null : result.loaded && Boolean(result.bridge);
  app.exit(ok ? 0 : 1);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  pruneLogs();
  log(`start ${app.getVersion()} electron ${process.versions.electron} ${process.platform} ${process.getSystemVersion()}`);
  closeBlankDownloadWindows(session.defaultSession, () => mainWindow);
  hardenSession(session.defaultSession);
  registerIpc();
  if (SMOKE) {
    runSmoke();
    return;
  }
  createWindow();
  startSilentUpdates({ getWindow: () => mainWindow });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
});
