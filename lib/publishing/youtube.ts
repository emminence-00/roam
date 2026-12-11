import type { YouTubePrivacyStatus } from "@/lib/types";
import type { DecryptedConnection } from "./connections";
import { resolvePlatformCredentials, type PlatformCredentials } from "./config";
import { jsonFetch, readMediaBytes, urlencoded, withQuery } from "./http";
import { sanitizeYouTubeTitle, truncateUtf8Bytes } from "./validator";

const OAUTH_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const OAUTH_TOKEN = "https://oauth2.googleapis.com/token";
const YT = "https://www.googleapis.com/youtube/v3";

export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
];

export interface GoogleTokenResponse {
  accessToken: string;
  refreshToken: string | null;
  scopes: string[];
  expiresIn: number | null;
}

export async function youtubeAuthorizeUrl(
  state: string,
  credentials?: PlatformCredentials
): Promise<string> {
  const resolved = credentials ?? (await resolvePlatformCredentials("youtube"));
  const params = new URLSearchParams({
    client_id: resolved.clientId,
    redirect_uri: resolved.redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${OAUTH_AUTHORIZE}?${params.toString()}`;
}

export async function exchangeYouTubeCode(
  code: string,
  baseUrl?: string
): Promise<GoogleTokenResponse> {
  const credentials = await resolvePlatformCredentials("youtube", baseUrl);
  const data = await jsonFetch<{
    access_token?: string;
    refresh_token?: string;
    scope?: string;
    expires_in?: number;
    error_description?: string;
  }>(OAUTH_TOKEN, {
    label: "Google",
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: urlencoded({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      grant_type: "authorization_code",
      redirect_uri: credentials.redirectUri,
      code,
    }),
  });
  if (!data.access_token) {
    throw new Error(
      data.error_description ?? "Google did not return an access token."
    );
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    scopes: String(data.scope ?? "")
      .split(" ")
      .filter(Boolean),
    expiresIn: data.expires_in ?? null,
  };
}

export async function fetchYouTubeChannel(accessToken: string): Promise<{
  channelId: string;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  channelUrl: string | null;
}> {
  const data = await jsonFetch<{
    items?: Array<{
      id?: string;
      snippet?: {
        title?: string;
        customUrl?: string;
        thumbnails?: { default?: { url?: string } };
      };
    }>;
  }>(withQuery(`${YT}/channels`, { part: "snippet", mine: "true" }), {
    label: "YouTube",
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const channel = data.items?.[0];
  if (!channel?.id) {
    throw new Error(
      "No YouTube channel was found on this Google account. Create a channel first."
    );
  }
  const handle = channel.snippet?.customUrl?.replace(/^@/, "") ?? null;
  return {
    channelId: channel.id,
    handle,
    displayName: channel.snippet?.title ?? null,
    avatarUrl: channel.snippet?.thumbnails?.default?.url ?? null,
    channelUrl: handle ? `https://www.youtube.com/@${handle}` : null,
  };
}

const YOUTUBE_REASON_MESSAGES: Record<string, string> = {
  invalidTitle: "Video title is invalid or contains unsupported characters (< or >).",
  invalidDescription: "Video description is invalid or exceeds 5,000 bytes.",
  uploadLimitExceeded: "Daily YouTube upload limit reached. Try again tomorrow.",
  quotaExceeded: "YouTube API quota exceeded. Try again after quota reset.",
  rateLimitExceeded: "YouTube rate limit exceeded. Try again later.",
  forbidden: "This Google account does not have permission to upload to the YouTube channel.",
  failedPrecondition: "Account not verified for this action or thumbnail too large.",
};

function parseError(text: string, status: number, statusText: string): string {
  try {
    const parsed = JSON.parse(text) as {
      error?: { message?: string; errors?: Array<{ reason?: string; message?: string }> };
    };
    const nested = parsed.error?.errors?.[0];
    const reason = nested?.reason ?? "";
    const friendly = YOUTUBE_REASON_MESSAGES[reason];
    const message =
      friendly ?? nested?.message ?? parsed.error?.message ?? text.slice(0, 600);
    return `YouTube API error (${status}${reason ? ` ${reason}` : ""}): ${message || statusText}`;
  } catch {
    return `YouTube API error (${status}): ${text.slice(0, 600) || statusText}`;
  }
}

export interface YouTubePublishResult {
  postId: string;
  url: string;
}

export async function publishToYouTube(params: {
  connection: DecryptedConnection;
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: YouTubePrivacyStatus;
  notifySubscribers: boolean;
  defaultLanguage: string;
  playlistId: string | null;
  media: string;
  mimeType: string;
  scheduledDate?: string | null;
}): Promise<YouTubePublishResult> {
  const { connection } = params;
  const bytes = await readMediaBytes(params.media);

  const scheduledAt =
    params.scheduledDate && new Date(params.scheduledDate).getTime() > Date.now()
      ? new Date(params.scheduledDate).toISOString()
      : null;

  const body: Record<string, unknown> = {
    snippet: {
      title: sanitizeYouTubeTitle(params.title),
      description: truncateUtf8Bytes(params.description, 5000),
      tags: params.tags.slice(0, 20),
      categoryId: params.categoryId || "22",
      defaultLanguage: params.defaultLanguage || "en",
    },
    status: {
      privacyStatus: scheduledAt ? "private" : params.privacyStatus,
      selfDeclaredMadeForKids: false,
      ...(scheduledAt ? { publishAt: scheduledAt } : {}),
    },
  };

  const initRes = await fetch(
    withQuery(`${YT.replace("/youtube/v3", "/upload/youtube/v3")}/videos`, {
      uploadType: "resumable",
      part: "snippet,status",
      notifySubscribers: params.notifySubscribers ? "true" : "false",
    }),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${connection.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(bytes.length),
        "X-Upload-Content-Type": params.mimeType || "video/mp4",
      },
      body: JSON.stringify(body),
    }
  );

  if (!initRes.ok) {
    throw new Error(parseError(await initRes.text(), initRes.status, initRes.statusText));
  }

  const uploadUrl = initRes.headers.get("location");
  if (!uploadUrl) {
    throw new Error("YouTube did not return a resumable upload URL.");
  }

  const uploadRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": params.mimeType || "video/mp4",
      "Content-Length": String(bytes.length),
    },
    body: new Uint8Array(bytes),
  });

  if (!uploadRes.ok) {
    throw new Error(
      parseError(await uploadRes.text(), uploadRes.status, uploadRes.statusText)
    );
  }

  const video = (await uploadRes.json()) as { id?: string };
  if (!video.id) {
    throw new Error("YouTube did not return a video id.");
  }

  if (params.playlistId) {
    try {
      await jsonFetch(`${YT}/playlistItems`, {
        label: "YouTube",
        method: "POST",
        headers: {
          Authorization: `Bearer ${connection.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          snippet: {
            playlistId: params.playlistId,
            resourceId: { kind: "youtube#video", videoId: video.id },
          },
        }),
      });
    } catch {
      // The video is published; failing to file it in a playlist is not fatal.
    }
  }

  return {
    postId: video.id,
    url: `https://www.youtube.com/watch?v=${video.id}`,
  };
}

export async function getYouTubePostMetrics(params: {
  connection: DecryptedConnection;
  postId: string;
}): Promise<{
  metrics: Record<string, number>;
  url: string | null;
  raw: Record<string, unknown>;
}> {
  const data = await jsonFetch<{
    items?: Array<{
      id?: string;
      snippet?: { title?: string };
      statistics?: {
        viewCount?: string;
        likeCount?: string;
        commentCount?: string;
        favoriteCount?: string;
      };
    }>;
  }>(withQuery(`${YT}/videos`, { part: "statistics", id: params.postId }), {
    label: "YouTube",
    method: "GET",
    headers: { Authorization: `Bearer ${params.connection.accessToken}` },
  });

  const video = data.items?.[0];
  if (!video) {
    throw new Error(
      "YouTube returned no data for this video yet. Statistics can take a few minutes after upload."
    );
  }

  const stats = video.statistics ?? {};
  return {
    metrics: {
      views: Number(stats.viewCount ?? 0),
      likes: Number(stats.likeCount ?? 0),
      comments: Number(stats.commentCount ?? 0),
      shares: 0,
      saves: Number(stats.favoriteCount ?? 0),
    },
    url: `https://www.youtube.com/watch?v=${params.postId}`,
    raw: video as unknown as Record<string, unknown>,
  };
}

export async function getYouTubeAccountStats(
  connection: DecryptedConnection
): Promise<Record<string, unknown>> {
  try {
    const data = await jsonFetch<{
      items?: Array<Record<string, unknown>>;
    }>(withQuery(`${YT}/channels`, { part: "snippet,statistics", mine: "true" }), {
      label: "YouTube",
      method: "GET",
      headers: { Authorization: `Bearer ${connection.accessToken}` },
    });
    return data.items?.[0] ?? {};
  } catch {
    return {};
  }
}
