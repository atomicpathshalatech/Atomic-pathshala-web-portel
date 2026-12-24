"use strict";

/**
 * Silent updates for the installed Teacher app.
 *
 * A new version is downloaded in the background and installed the next time
 * the teacher closes the app — never during a class, no dialog, no "update
 * now" button, and the app is never blocked waiting for an update. If there
 * is no internet or the update server cannot be reached, nothing happens and
 * the app keeps working on the version it has.
 *
 * Releases are read from the "publish" entry in package.json (a folder in
 * file storage holding latest.yml + the installer).
 */

const { app } = require("electron");
const { log } = require("./log");

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

function startSilentUpdates({ getWindow = () => null } = {}) {
  // Only an installed app updates itself (not `npm start`, not smoke tests).
  // The Microsoft Store updates its own copy; an app may not do it there.
  if (process.windowsStore) return;
  if (!app.isPackaged || process.env.ATOMIC_NO_UPDATES === "1") return;

  let autoUpdater;
  try {
    ({ autoUpdater } = require("electron-updater"));
  } catch (err) {
    console.warn("[updater] not available:", err && err.message);
    return;
  }

  autoUpdater.autoDownload = true;
  // Installed when the teacher closes the app; never forced while it runs.
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = {
    info: (m) => log(`[updater] ${m}`),
    warn: (m) => log(`[updater] ${m}`),
    error: (m) => log(`[updater] ${m}`),
    debug: () => {},
  };
  // Progress shows on the taskbar button only (no dialog over a class).
  const progress = (value) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.setProgressBar(value);
  };
  autoUpdater.on("download-progress", (p) => progress(Math.min(1, (p.percent || 0) / 100)));
  autoUpdater.on("error", (err) => {
    progress(-1);
    log(`[updater] check failed (will retry later): ${err && err.message}`);
  });
  autoUpdater.on("update-downloaded", (info) => {
    progress(-1);
    log(`[updater] version ${info && info.version} ready — installs when the app is closed`);
  });

  // Test hook (scripts/test-silent-update): read releases from another folder and check at once.
  const testFeed = process.env.ATOMIC_UPDATE_URL;
  if (testFeed) autoUpdater.setFeedURL({ provider: "generic", url: testFeed });

  const check = () => autoUpdater.checkForUpdates().catch(() => undefined) /* logged by "error" */;
  // A little after start, so it never competes with opening the classroom.
  setTimeout(check, testFeed ? 3000 : 60 * 1000);
  setInterval(check, CHECK_EVERY_MS).unref?.();
}

module.exports = { startSilentUpdates };
