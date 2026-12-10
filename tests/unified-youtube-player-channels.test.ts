import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { liveNoticeChannelIds } from "../src/lib/live-class/notify-students";

const ROOT = process.cwd();
function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("liveNoticeChannelIds reaches both the schedule channel and the session channel", () => {
  // A student waiting before the session existed is on the schedule channel;
  // one who joined after is on the session channel. Both must be notified.
  assert.deepEqual(liveNoticeChannelIds("sched_1", "wb_1"), ["sched_1", "wb_1"]);
  // When they are the same id (session created with the schedule id), fire once.
  assert.deepEqual(liveNoticeChannelIds("same", "same"), ["same"]);
});

test("both live-class start paths notify students via the shared notifier (no single-channel drift)", () => {
  const mapYoutube = readSrc("src/app/api/team/live-class/[scheduleId]/map-youtube/route.ts");
  const broadcast = readSrc("src/app/api/team/live-class/[scheduleId]/broadcast/route.ts");

  // The MAIN / second-channel path (map-youtube) must use the shared notifier.
  assert.ok(mapYoutube.includes("notifyLiveClassWentLive"), "map-youtube must use notifyLiveClassWentLive");
  // It must no longer fire on only the session channel — that was the bug.
  assert.ok(
    !/pusherServer\.trigger\(\s*sessionChannel\(wbSession\.id\)/.test(mapYoutube),
    "map-youtube must not fire on the session channel alone"
  );

  // The APP / primary path (broadcast) uses the same notifier so the two can't drift.
  assert.ok(broadcast.includes("notifyLiveClassWentLive"), "broadcast must use notifyLiveClassWentLive");
});

test("the student room renders a single unified YouTubeLivePlayer, never an alternate player", () => {
  const room = readSrc("src/components/live-class/StudentLiveClassRoom.tsx");
  // Exactly one player component is imported and used for YouTube classes —
  // both channels flow through it (there is no duplicate/alternate player).
  assert.ok(room.includes("import { YouTubeLivePlayer }"), "YouTubeLivePlayer must be the player");
  assert.ok(!/react-player|<video\s/.test(room), "no alternate raw/react video player in the live room");
});
