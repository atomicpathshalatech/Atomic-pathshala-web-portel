import { pusherServer, sessionChannel, WB_EVENTS } from "@/lib/realtime/pusher-server";

/**
 * The Pusher session channels a "class went live / its video changed" event
 * must reach. A student who opened the room BEFORE the WhiteboardSession
 * existed is subscribed to sessionChannel(scheduleId); one who joined after is
 * on sessionChannel(whiteboardSessionId). Every notifier must fire on BOTH —
 * firing on only one (the old map-youtube bug) left second-channel students
 * with chat/board but no video. Pure so it can be unit tested.
 */
export function liveNoticeChannelIds(scheduleId: string, whiteboardSessionId: string): string[] {
  const ids = [whiteboardSessionId];
  if (scheduleId && scheduleId !== whiteboardSessionId) ids.unshift(scheduleId);
  return ids;
}

export type LiveClassWentLiveNotice = {
  /** batchSchedule id — students who were waiting subscribe to this channel. */
  scheduleId: string;
  /** WhiteboardSession id — students who joined after it existed use this channel. */
  whiteboardSessionId: string;
  phase: string;
  videoTransport: string | null;
  youtubeVideoId: string | null;
  actualStartedAt?: Date | null;
};

/**
 * Tell every student in a live class that it is LIVE and what video to show,
 * on BOTH the schedule channel and the whiteboard-session channel. This is the
 * single source of truth both the APP-channel (broadcast) and MAIN-channel
 * (map-youtube) start paths use, so they can never drift apart again.
 */
export async function notifyLiveClassWentLive(n: LiveClassWentLiveNotice): Promise<void> {
  const serverTime = new Date().toISOString();
  const startedAt = (n.actualStartedAt ?? new Date()).toISOString();
  const phasePayload = {
    phase: n.phase,
    livePhase: n.phase,
    videoTransport: n.videoTransport,
    youtubeVideoId: n.youtubeVideoId,
    actualStartedAt: startedAt,
    serverTime,
  };
  const configPayload = {
    videoTransport: n.videoTransport,
    youtubeVideoId: n.youtubeVideoId,
  };
  for (const id of liveNoticeChannelIds(n.scheduleId, n.whiteboardSessionId)) {
    await pusherServer.trigger(sessionChannel(id), WB_EVENTS.LIVE_PHASE_CHANGED, phasePayload).catch(() => {});
    await pusherServer.trigger(sessionChannel(id), WB_EVENTS.CONFIG_UPDATED, configPayload).catch(() => {});
  }
}
