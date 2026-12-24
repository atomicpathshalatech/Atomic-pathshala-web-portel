"use strict";

/** Support log: userData/logs/app-YYYY-MM-DD.log (crashes, load errors, updates). Kept 14 days. Never holds page content or credentials. */
const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const dir = () => path.join(app.getPath("userData"), "logs");

function log(line) {
  try {
    fs.mkdirSync(dir(), { recursive: true });
    const now = new Date().toISOString();
    fs.appendFileSync(path.join(dir(), `app-${now.slice(0, 10)}.log`), `${now} ${line}\n`);
  } catch {
    // logging must never break the app
  }
}

function pruneLogs() {
  try {
    for (const f of fs.readdirSync(dir())) {
      const file = path.join(dir(), f);
      if (/\.log$/.test(f) && Date.now() - fs.statSync(file).mtimeMs > KEEP_MS) fs.rmSync(file, { force: true });
    }
  } catch {
    // no logs yet
  }
}

/** An address without its query (tokens can be in there). */
function safeUrl(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return "?";
  }
}

module.exports = { log, pruneLogs, safeUrl };
