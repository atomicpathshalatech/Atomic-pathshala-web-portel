"use strict";

/**
 * IPC surface of the built-in encoder (see encoder.js). One encoder run at a
 * time. Every call re-checks that it came from the trusted Atomic origin.
 *
 *   encoder:probe   → { available, hardwareEncoders, chosen, reason? }
 *   encoder:start   → { runId }            (serverUrl + streamKey from the class's own lease)
 *   encoder:chunk   (runId, generation, ArrayBuffer)   fire-and-forget
 *   encoder:stop    → { stopped }
 *   encoder:status  → current status
 *   push "encoder:status-changed" to the page on every change
 *
 * While a run is active the machine is kept from suspending (the lid may
 * close on a laptop teaching from a second screen).
 */

const { app, BrowserWindow, powerSaveBlocker } = require("electron");
const { isTrustedUrl } = require("./config");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { EncoderRun, probeEncoders } = require("./encoder");
const { newRecordingDir, queueRecording, initRecordingUploads, stopRecordingWork } = require("./recording-upload");
const { currentStageScheduleId } = require("./stage-window");

function ffmpegPath() {
  if (process.env.ATOMIC_FFMPEG_PATH) return process.env.ATOMIC_FFMPEG_PATH;
  return app.isPackaged
    ? path.join(process.resourcesPath, "ffmpeg", "ffmpeg.exe")
    : path.join(__dirname, "..", "vendor", "ffmpeg", "ffmpeg.exe");
}

let probeCache = null;

// Encoder log (support): userData/logs/encoder-YYYY-MM-DD.log — every 10 s the
// encoder's real fps / speed (1x = real time) / dup+drop frames / bitrate,
// plus every state change and FFmpeg's last lines on exit. Stream keys never
// appear (statuses are already redacted). Needed to diagnose YouTube's
// "not enough video" / "keyframe every N s" reports from real classes.
const fs = require("node:fs");
function encoderLog(line) {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(dir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    fs.appendFileSync(path.join(dir, `encoder-${day}.log`), `${new Date().toISOString()} ${line}
`);
  } catch {
    // logging must never break streaming
  }
}
// ATOMIC_STAGE_LOG=1: once a second, how many chunk bytes reached the encoder (tests/support).
let chunkBytes = 0;
if (process.env.ATOMIC_STAGE_LOG === "1") setInterval(() => { console.log(`[stage] ipc ${chunkBytes} B/s`); chunkBytes = 0; }, 1000).unref?.();
let current = null; // { run, sender, blockerId }

function probe() {
  if (probeCache) return probeCache;
  const bin = ffmpegPath();
  if (!existsSync(bin)) {
    probeCache = { available: false, reason: "The encoder component is missing from this installation. Reinstall the app." };
    return probeCache;
  }
  const usable = probeEncoders(bin);
  probeCache = usable.length
    ? { available: true, hardwareEncoders: usable.filter((e) => e !== "libopenh264"), encoders: usable, chosen: usable[0] }
    : { available: false, reason: "No working H.264 encoder was found on this computer." };
  return probeCache;
}

function registerEncoderIpc({ ipcMain, trustedSender }) {
  const guard = (event) => {
    if (!trustedSender(event)) throw new Error("untrusted sender");
  };

  // Unfinished recording uploads carry on (e.g. the app was closed mid-upload).
  initRecordingUploads({ ffmpegPath: ffmpegPath() });

  ipcMain.handle("encoder:probe", (event) => {
    guard(event);
    return probe();
  });

  ipcMain.handle("encoder:start", async (event, opts) => {
    guard(event);
    const p = probe();
    if (!p.available) throw new Error(p.reason);
    if (!opts || typeof opts.serverUrl !== "string" || typeof opts.streamKey !== "string") {
      throw new Error("serverUrl and streamKey are required.");
    }
    if (!/^rtmps?:\/\//i.test(opts.serverUrl)) throw new Error("serverUrl must be rtmp(s)://");
    if (current) await stopCurrent();

    // The class recording: a local copy of what is streamed, uploaded to the
    // class after it (recording-upload.js). Which class: the page says, or the
    // stage window's own /obs-stage/<scheduleId>.
    const runId = randomUUID();
    const scheduleId = (typeof opts.scheduleId === "string" && /^[a-zA-Z0-9_-]{6,64}$/.test(opts.scheduleId) && opts.scheduleId) || currentStageScheduleId();
    let recordDir = null;
    try {
      recordDir = scheduleId ? newRecordingDir(scheduleId, runId) : null;
    } catch (err) {
      encoderLog(`recording folder not created: ${err.message}`);
    }

    const run = new EncoderRun({
      runId,
      recordDir,
      ffmpegPath: ffmpegPath(),
      encoder: p.chosen,
      serverUrl: opts.serverUrl,
      streamKey: opts.streamKey,
      fps: Number(opts.fps) || 30,
      profile: opts.profile === "720p" ? "720p" : "1080p",
    });
    const sender = event.sender;
    // Every Atomic window hears the status: the run belongs to the offscreen
    // stage window, but the teacher's window shows "Sending to YouTube".
    let lastState = null;
    let lastLogAt = 0;
    encoderLog(`start run=${run.runId} encoder=${p.chosen} profile=${opts.profile === "720p" ? "720p" : "1080p"} server=${(() => { try { return new URL(opts.serverUrl).host; } catch { return "?"; } })()}`);
    run.on("status", (status) => {
      const now = Date.now();
      if (status.state !== lastState || now - lastLogAt >= 10_000) {
        lastState = status.state;
        lastLogAt = now;
        encoderLog(`${status.state} gen=${status.generation ?? 0} q=${status.quality ?? "-"} fps=${status.fps ?? "-"} speed=${status.speed ?? "-"} kbps=${status.bitrateKbps ?? "-"} dup=${status.dupFrames ?? "-"} drop=${status.droppedFrames ?? "-"} restarts=${status.restarts ?? 0}${status.error ? " error=" + String(status.error).slice(0, 300) : ""}`);
      }
      if (process.env.ATOMIC_STAGE_LOG === "1") console.log(`[stage] status ${status.state} ${status.bitrateKbps ?? ""}kbps fps=${status.fps ?? ""}${status.error ? " error=" + status.error : ""}`);
      for (const win of BrowserWindow.getAllWindows()) {
        const wc = win.webContents;
        if (!wc.isDestroyed() && isTrustedUrl(wc.getURL())) wc.send("encoder:status-changed", status);
      }
    });
    const blockerId = powerSaveBlocker.start("prevent-app-suspension");
    current = { run, sender, blockerId, scheduleId, recordDir, encoder: p.chosen };
    // Stop streaming if the page that owns the run goes away.
    sender.once("destroyed", () => {
      if (current && current.run === run) stopCurrent();
    });
    run.start();
    return { runId: run.runId, encoder: p.chosen };
  });

  ipcMain.on("encoder:chunk", (event, runId, generation, chunk) => {
    if (!trustedSender(event)) return;
    if (!current || current.run.runId !== runId) return;
    chunkBytes += chunk?.byteLength ?? 0;
    current.run.write(generation, chunk);
  });

  ipcMain.handle("encoder:stop", async (event, runId) => {
    guard(event);
    if (current && (!runId || current.run.runId === runId)) await stopCurrent();
    return { stopped: true };
  });

  ipcMain.handle("encoder:status", (event, runId) => {
    guard(event);
    if (!current || (runId && current.run.runId !== runId)) return { state: "stopped" };
    return current.run.status();
  });

  // Closing the app during a class: let FFmpeg finish the file and queue the
  // recording first (a few seconds at most), then quit. Quitting straight
  // away lost the class recording.
  app.on("before-quit", (event) => {
    quitting = true;
    if (!current && !stopping) {
      stopRecordingWork();
      return;
    }
    event.preventDefault();
    stopCurrent()
      .catch((err) => encoderLog(`stop on quit: ${err && err.message}`))
      .finally(() => app.quit());
  });
}

let quitting = false;
let stopping = null; // the stop in progress, if any

function stopCurrent() {
  if (!current) return stopping || Promise.resolve();
  const c = current;
  current = null;
  const p = finishRun(c).finally(() => {
    if (stopping === p) stopping = null;
  });
  stopping = p;
  return p;
}

async function finishRun(c) {
  try {
    await c.run.stop();
  } finally {
    if (powerSaveBlocker.isStarted(c.blockerId)) powerSaveBlocker.stop(c.blockerId);
    // The class is over (or the stream stopped): join + upload its recording.
    if (c.recordDir) queueRecording({ scheduleId: c.scheduleId, dir: c.recordDir, encoder: c.encoder, startNow: !quitting });
  }
}

module.exports = { registerEncoderIpc };
