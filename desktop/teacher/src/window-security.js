"use strict";

/**
 * Where the app's visible windows may go. The same rules apply to the main
 * window and to every window a portal page opens:
 *   - the portal's own pages open in the app;
 *   - a payment pop-up (Razorpay netbanking / card OTP) opens in the app and
 *     may move on to the bank's https pages — the payment page must stay
 *     connected to it to learn the result, so it can't be sent to the browser.
 *     Its title shows the address it is on. It never gets the app bridge or
 *     any permission (both are checked against the portal's origin);
 *   - every other web, mail or phone link opens outside the app;
 *   - anything else (file:, ms-settings:, …) is refused.
 */
const { BrowserWindow, shell, screen } = require("electron");
const { isTrustedUrl } = require("./config");
const { log, safeUrl } = require("./log");

const EXTERNAL = new Set(["https:", "http:", "mailto:", "tel:"]);

function openOutside(url) {
  let protocol;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return;
  }
  if (EXTERNAL.has(protocol)) Promise.resolve(shell.openExternal(url)).catch((err) => log(`link not opened: ${err && err.message}`));
}

function isHttps(url) {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Razorpay opens its pop-up empty (about:blank) and then sends it to the bank. */
function isPaymentPopup(url) {
  if (!url || url === "about:blank") return true;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "razorpay.com" || u.hostname.endsWith(".razorpay.com"));
  } catch {
    return false;
  }
}

function secureWindow(win, { popup = false, icon } = {}) {
  const wc = win.webContents;

  wc.setWindowOpenHandler(({ url }) => {
    if (!isTrustedUrl(url) && !isPaymentPopup(url)) {
      openOutside(url);
      return { action: "deny" };
    }
    const area = screen.getPrimaryDisplay().workAreaSize;
    return {
      action: "allow",
      overrideBrowserWindowOptions: { icon, autoHideMenuBar: true, maxWidth: area.width, maxHeight: area.height },
    };
  });
  wc.on("did-create-window", (child, { url }) => secureWindow(child, { popup: !isTrustedUrl(url), icon }));

  wc.on("will-navigate", (event, url) => {
    if (isTrustedUrl(url) || (popup && isHttps(url))) return;
    event.preventDefault();
    openOutside(url);
  });

  if (popup) {
    const showAddress = () => {
      const url = wc.getURL();
      if (isHttps(url)) win.setTitle(`${new URL(url).host} — Atomic Pathshala`);
    };
    win.on("page-title-updated", (event) => {
      event.preventDefault();
      showAddress();
    });
    wc.on("did-navigate", showAddress);
  }
}

/** A window opened only to start a download stays blank: close it once the file is saved. */
function closeBlankDownloadWindows(ses, getMainWindow) {
  ses.on("will-download", (_event, item, wc) => {
    const win = wc && !wc.isDestroyed() ? BrowserWindow.fromWebContents(wc) : null;
    if (!win || win === getMainWindow() || wc.getURL()) return;
    item.once("done", (_e, state) => {
      if (state !== "completed") log(`download ${state}: ${safeUrl(item.getURL())}`);
      if (!win.isDestroyed()) win.close();
    });
  });
}

module.exports = { secureWindow, closeBlankDownloadWindows };
