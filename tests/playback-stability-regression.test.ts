import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  classifyPlaybackError,
  sanitizeDiagnosticMessage,
} from "../src/lib/video/diagnostics";

const ROOT = process.cwd();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("sanitizeDiagnosticMessage strips signed URL query params and auth tokens", () => {
  const raw =
    "Failed https://acc.r2.cloudflarestorage.com/bucket/lec.mp4?X-Amz-Signature=secret123&token=abc";
  const clean = sanitizeDiagnosticMessage(raw);
  assert.ok(clean);
  assert.equal(clean.includes("secret123"), false);
  assert.equal(clean.includes("abc"), false);
  assert.ok(clean.includes("[redacted-url]"));
});

test("classifyPlaybackError produces student-friendly messages and recoverability", () => {
  const offline = classifyPlaybackError({ online: false });
  assert.equal(offline.code, "OFFLINE");
  assert.equal(offline.recoverable, true);

  const expired = classifyPlaybackError({ httpStatus: 403, online: true });
  assert.equal(expired.code, "HTTP_403");
  assert.equal(expired.recoverable, true);

  const missing = classifyPlaybackError({ httpStatus: 404, online: true });
  assert.equal(missing.code, "HTTP_404");
  assert.equal(missing.recoverable, false);

  const decode = classifyPlaybackError({ mediaErrorCode: 3, online: true });
  assert.equal(decode.code, "MEDIA_DECODE");
  assert.equal(decode.recoverable, true);
});

test("Android MainActivity handles WebView renderer crashes and preserves last URL", () => {
  const mainActivity = readSrc(
    "android/app/src/main/java/com/atomicpathshala/app/MainActivity.java"
  );
  assert.ok(mainActivity.includes("onRenderProcessGone"));
  assert.ok(mainActivity.includes("onSaveInstanceState"));
  assert.ok(mainActivity.includes("setMediaPlaybackRequiresUserGesture(false)"));
  assert.ok(mainActivity.includes("?retry="));

  const offlineHtml = readSrc("android/app/src/main/assets/public/offline.html");
  assert.ok(offlineHtml.includes('params.get("retry")'));
});

test("CapacitorProvider and PullToRefresh do not reload or refresh active playback routes", () => {
  const cap = readSrc("src/components/providers/CapacitorProvider.tsx");
  assert.ok(cap.includes("isProtectedPlaybackRoute"));
  assert.ok(cap.includes("/watch"));
  assert.ok(cap.includes("/recorded-lectures"));
  assert.ok(cap.includes("/live-class"));

  const ptr = readSrc("src/components/providers/PullToRefresh.tsx");
  assert.ok(ptr.includes("[data-video-player='true']"));
  assert.ok(ptr.includes("/recorded-lectures"));
  assert.ok(ptr.includes("/live-class"));
});

test("Recorded and unified players preserve position across URL renewals and cap HLS memory", () => {
  const adapters = readSrc("src/lib/video/adapters.ts");
  assert.ok(adapters.includes("backBufferLength: 30"));
  assert.ok(adapters.includes("capLevelToPlayerSize: true"));

  const player = readSrc("src/components/video-player/LectureVideoPlayer.tsx");
  assert.ok(player.includes("pendingUrlRestoreRef"));
  assert.ok(player.includes("applyPendingRestore"));
  assert.ok(player.includes('data-video-player="true"'));

  const recorded = readSrc("src/components/recorded-lectures/RecordedLecturePlayer.tsx");
  assert.equal(recorded.includes("refreshTimer"), false);
  assert.ok(recorded.includes("if (isNativeApp()) return;"));

  const playbackApi = readSrc("src/app/api/student/recorded-lectures/[id]/playback/route.ts");
  assert.ok(playbackApi.includes("URL_TTL_SECONDS = 14400"));
});

test("Live class room keeps single player mounted across phone landscape rotation", () => {
  const room = readSrc("src/components/live-class/StudentLiveClassRoom.tsx");
  assert.ok(room.includes("(min-width: 768px) and (min-height: 500px)"));

  const ytLive = readSrc("src/components/live-class/YouTubeLivePlayer.tsx");
  assert.ok(ytLive.includes("autoRetryCountRef"));
  assert.ok(ytLive.includes('window.addEventListener("online"'));
});
