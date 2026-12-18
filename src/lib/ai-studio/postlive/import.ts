import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  YoutubeChannelKey,
  YOUTUBE_CHANNEL_KEYS,
  getYoutubeChannelAccessToken,
  youtubeChannelConfigured,
  ensureYoutubeChannelIdentity,
} from "@/lib/youtube/channels";
import { parseIsoDuration } from "@/lib/youtube/video-stats";

export interface ImportedVideo {
  youtubeVideoId: string;
  videoUrl: string;
  channelKey: YoutubeChannelKey | null;
  durationSec: number | null;
  currentMetadata: {
    title: string;
    description: string;
    tags: string[];
    categoryId: string | null;
    privacyStatus: string | null;
    channelId: string | null;
    channelTitle: string | null;
    thumbnails: Record<string, { url: string; width?: number; height?: number }>;
    stats: { views: number | null; likes: number | null; comments: number | null };
    access: { usedOAuth: boolean; channelKey: string | null; notes: string[] };
  };
}

/** Extract an 11-char YouTube video id from a URL or raw id. Returns null if none. */
export function parseYoutubeVideoId(input: string): string | null {
  const s = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/(?:live|shorts|embed|v)\/([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m?.[1]) return m[1];
  }
  // Last resort: a bare 11-char token inside the string
  const loose = s.match(/([a-zA-Z0-9_-]{11})(?:[^a-zA-Z0-9_-]|$)/);
  return loose?.[1] ?? null;
}

interface VideoApiItem {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    tags?: string[];
    categoryId?: string;
    channelId?: string;
    channelTitle?: string;
    thumbnails?: Record<string, { url: string; width?: number; height?: number }>;
  };
  contentDetails?: { duration?: string };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  status?: { privacyStatus?: string };
}

/**
 * §1 — resolve any supported source to a video id + its CURRENT metadata.
 * Uses the connected channel's OAuth when available (so private/own videos resolve),
 * otherwise the public Data API key. Records exactly what access was available — never
 * fabricates metadata it could not read.
 */
export async function importYoutubeVideo(params: {
  videoUrlOrId: string;
  preferChannelKey?: YoutubeChannelKey;
  userId: string;
}): Promise<ImportedVideo> {
  const videoId = parseYoutubeVideoId(params.videoUrlOrId);
  if (!videoId) throw new Error("Could not find a YouTube video id in that input.");
  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const notes: string[] = [];

  // Choose auth: prefer OAuth of a configured channel (own videos), else API key.
  let token: string | null = null;
  let usedChannelKey: YoutubeChannelKey | null = null;
  const tryOrder: YoutubeChannelKey[] = params.preferChannelKey
    ? [params.preferChannelKey, ...YOUTUBE_CHANNEL_KEYS.filter((k) => k !== params.preferChannelKey)]
    : [...YOUTUBE_CHANNEL_KEYS];
  for (const key of tryOrder) {
    if (!youtubeChannelConfigured(key)) continue;
    try {
      token = await getYoutubeChannelAccessToken(key);
      usedChannelKey = key;
      break;
    } catch {
      notes.push(`Could not obtain OAuth token for the ${key} channel.`);
    }
  }
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!token && !apiKey) {
    throw new Error("No YouTube access available: configure a channel OAuth token or YOUTUBE_API_KEY.");
  }

  const qs = new URLSearchParams({
    part: "snippet,contentDetails,statistics,status",
    id: videoId,
    ...(token ? {} : { key: apiKey! }),
  });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?${qs.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`YouTube Data API returned HTTP ${res.status} while fetching video metadata.`);
  }
  const data = (await res.json()) as { items?: VideoApiItem[] };
  const item = data.items?.[0];
  if (!item) throw new Error("Video not found, or it is private/unavailable to the current access.");

  // Determine if this video belongs to one of our connected channels.
  let channelKey: YoutubeChannelKey | null = null;
  const vidChannelId = item.snippet?.channelId ?? null;
  if (vidChannelId) {
    for (const key of YOUTUBE_CHANNEL_KEYS) {
      if (!youtubeChannelConfigured(key)) continue;
      try {
        const identity = await ensureYoutubeChannelIdentity(key);
        if (identity.channelId === vidChannelId) {
          channelKey = key;
          break;
        }
      } catch {
        /* identity check best-effort */
      }
    }
  }
  if (usedChannelKey && !token) notes.push("Used public API key (no OAuth).");

  return {
    youtubeVideoId: videoId,
    videoUrl,
    channelKey,
    durationSec: parseIsoDuration(item.contentDetails?.duration) ?? null,
    currentMetadata: {
      title: item.snippet?.title ?? "",
      description: item.snippet?.description ?? "",
      tags: Array.isArray(item.snippet?.tags) ? item.snippet!.tags! : [],
      categoryId: item.snippet?.categoryId ?? null,
      privacyStatus: item.status?.privacyStatus ?? null,
      channelId: vidChannelId,
      channelTitle: item.snippet?.channelTitle ?? null,
      thumbnails: item.snippet?.thumbnails ?? {},
      stats: {
        views: item.statistics?.viewCount ? Number(item.statistics.viewCount) : null,
        likes: item.statistics?.likeCount ? Number(item.statistics.likeCount) : null,
        comments: item.statistics?.commentCount ? Number(item.statistics.commentCount) : null,
      },
      access: {
        usedOAuth: Boolean(token),
        channelKey: usedChannelKey,
        notes,
      },
    },
  };
}

/**
 * §5 — sync a connected channel's playlists into the saved Playlist Library.
 * OAuth-only (own channel). Never creates or modifies playlists on YouTube.
 */
export async function syncChannelPlaylists(params: {
  channelKey: YoutubeChannelKey;
  userId: string;
}): Promise<{ synced: number; playlists: Array<{ playlistId: string; title: string; itemCount: number }> }> {
  if (!youtubeChannelConfigured(params.channelKey)) {
    throw new Error(`YouTube OAuth for the ${params.channelKey} channel is not configured.`);
  }
  const token = await getYoutubeChannelAccessToken(params.channelKey);
  const collected: Array<{ playlistId: string; title: string; itemCount: number }> = [];
  let pageToken: string | undefined;

  do {
    const qs = new URLSearchParams({
      part: "snippet,contentDetails",
      mine: "true",
      maxResults: "50",
      ...(pageToken ? { pageToken } : {}),
    });
    const res = await fetch(`https://www.googleapis.com/youtube/v3/playlists?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`YouTube playlists.list returned HTTP ${res.status}.`);
    const data = (await res.json()) as {
      items?: Array<{ id: string; snippet?: { title?: string }; contentDetails?: { itemCount?: number } }>;
      nextPageToken?: string;
    };
    for (const p of data.items ?? []) {
      if (!p.id) continue;
      collected.push({
        playlistId: p.id,
        title: p.snippet?.title ?? "Untitled playlist",
        itemCount: p.contentDetails?.itemCount ?? 0,
      });
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  for (const p of collected) {
    await prisma.youtubePlaylistRef.upsert({
      where: { channelKey_playlistId: { channelKey: params.channelKey, playlistId: p.playlistId } },
      update: { title: p.title, itemCount: p.itemCount, lastSyncedAt: new Date() },
      create: {
        channelKey: params.channelKey,
        playlistId: p.playlistId,
        title: p.title,
        itemCount: p.itemCount,
        createdById: params.userId,
      } satisfies Prisma.YoutubePlaylistRefUncheckedCreateInput,
    });
  }

  return { synced: collected.length, playlists: collected };
}
