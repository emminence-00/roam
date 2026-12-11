import type { DecryptedConnection } from "./connections";
import { resolvePlatformCredentials, type PlatformCredentials } from "./config";
import { jsonFetch, urlencoded, withQuery } from "./http";
import { publishableMediaUrl } from "./media";

const GRAPH_VERSION = process.env.INSTAGRAM_GRAPH_VERSION ?? "v23.0";
const GRAPH = `https://graph.instagram.com/${GRAPH_VERSION}`;
const OAUTH_AUTHORIZE = "https://www.instagram.com/oauth/authorize";
const OAUTH_TOKEN = "https://api.instagram.com/oauth/access_token";

export const INSTAGRAM_SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
  // Required to read media insights for the Analyst job.
  "instagram_business_manage_insights",
];

export interface InstagramTokenResponse {
  accessToken: string;
  userId: string;
  permissions: string[];
  expiresIn: number | null;
}

export async function instagramAuthorizeUrl(
  state: string,
  credentials?: PlatformCredentials
): Promise<string> {
  const resolved = credentials ?? (await resolvePlatformCredentials("instagram"));
  const params = new URLSearchParams({
    client_id: resolved.clientId,
    redirect_uri: resolved.redirectUri,
    response_type: "code",
    scope: INSTAGRAM_SCOPES.join(","),
    state,
  });
  return `${OAUTH_AUTHORIZE}?${params.toString()}`;
}

export async function exchangeInstagramCode(
  code: string,
  baseUrl?: string
): Promise<InstagramTokenResponse> {
  // The token exchange must repeat the exact redirect_uri used to authorize;
  // otherwise Instagram rejects the request. Thread the request origin through
  // so a deployed app never falls back to a localhost URL saved in Settings.
  const credentials = await resolvePlatformCredentials("instagram", baseUrl);
  const short = await jsonFetch<{
    data?: Array<{
      access_token?: string;
      user_id?: string | number;
      permissions?: string;
    }>;
    error_message?: string;
  }>(OAUTH_TOKEN, {
    label: "Instagram",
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

  const entry = short.data?.[0];
  if (!entry?.access_token || !entry.user_id) {
    throw new Error(
      short.error_message ?? "Instagram did not return an access token."
    );
  }

  // Exchange the short-lived token (1 hour) for a long-lived one (60 days).
  const long = await jsonFetch<{
    access_token?: string;
    expires_in?: number;
  }>(
    `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(
      credentials.clientSecret
    )}&access_token=${encodeURIComponent(entry.access_token)}`,
    { label: "Instagram", method: "GET" }
  );

  return {
    accessToken: long.access_token ?? entry.access_token,
    userId: String(entry.user_id),
    permissions: String(entry.permissions ?? "")
      .split(",")
      .filter(Boolean),
    expiresIn: long.expires_in ?? 60 * 24 * 60 * 60,
  };
}

export async function fetchInstagramProfile(accessToken: string): Promise<{
  userId: string;
  username: string;
  accountType: string | null;
  avatarUrl: string | null;
}> {
  const data = await jsonFetch<{
    user_id?: string;
    id?: string;
    username?: string;
    account_type?: string;
    profile_picture_url?: string;
  }>(
    withQuery(`${GRAPH}/me`, {
      fields: "user_id,username,account_type,profile_picture_url",
      access_token: accessToken,
    }),
    { label: "Instagram", method: "GET" }
  );
  if (!data.username) {
    throw new Error("Instagram did not return an account profile.");
  }
  return {
    userId: String(data.user_id ?? data.id ?? ""),
    username: data.username,
    accountType: data.account_type ?? null,
    avatarUrl: data.profile_picture_url ?? null,
  };
}

const INSTAGRAM_SUBCODE_MESSAGES: Record<string, string> = {
  "2207004": "Image is too large (max 8 MB).",
  "2207005": "Unsupported image format (Instagram accepts JPEG).",
  "2207009": "Aspect ratio not supported (Instagram feed requires 4:5 to 1.91:1).",
  "2207010": "Caption is too long (max 2,200 characters or 30 hashtags).",
  "2207026": "Unsupported video format (Instagram accepts MP4 or MOV).",
  "2207040": "Too many tags (max 20).",
  "2207042": "Instagram daily publishing limit reached. Try again tomorrow.",
  "2207050": "Instagram account is restricted or inactive.",
  "2207051": "Instagram restricted this action to protect the community.",
  "2207052": "Instagram could not download the media from the public URL.",
  "2207057": "Thumbnail offset is outside the video duration.",
};

async function waitForContainer(
  accessToken: string,
  containerId: string
): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const data = await jsonFetch<{
      status_code?: string;
      status?: string;
    }>(
      withQuery(`${GRAPH}/${containerId}`, {
        fields: "status_code,status",
        access_token: accessToken,
      }),
      { label: "Instagram", method: "GET" }
    );

    if (data.status_code === "FINISHED" || data.status_code === "PUBLISHED") return;
    if (data.status_code === "ERROR" || data.status_code === "EXPIRED") {
      const code = String(data.status ?? "").trim();
      const friendly = INSTAGRAM_SUBCODE_MESSAGES[code];
      throw new Error(
        friendly
          ? `Instagram (${code}): ${friendly}`
          : `Instagram could not process the media: ${data.status ?? data.status_code}`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("Instagram media processing timed out. Try again.");
}

export interface InstagramPublishResult {
  postId: string;
  url: string | null;
}

export async function publishToInstagram(params: {
  connection: DecryptedConnection;
  caption: string;
  media: string;
  isVideo: boolean;
  mimeType: string;
}): Promise<InstagramPublishResult> {
  const { connection, caption, media, isVideo, mimeType } = params;
  if (!connection.accountId) {
    throw new Error("The Instagram connection has no account id. Reconnect it.");
  }

  const body: Record<string, string> = {
    caption: caption.slice(0, 2200),
    access_token: connection.accessToken,
  };

  if (isVideo) {
    body.media_type = "REELS";
    body.video_url = await publishableMediaUrl({
      media,
      mimeType: mimeType || "video/mp4",
      kind: "video",
      platform: "Instagram",
    });
    body.share_to_feed = "true";
  } else {
    body.image_url = await publishableMediaUrl({
      media,
      mimeType: mimeType || "image/png",
      kind: "image",
      platform: "Instagram",
      convertToJpeg: true,
    });
  }

  const container = await jsonFetch<{ id?: string }>(
    `${GRAPH}/${connection.accountId}/media`,
    {
      label: "Instagram",
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: urlencoded(body),
    }
  );
  if (!container.id) {
    throw new Error("Instagram did not create a media container.");
  }

  await waitForContainer(connection.accessToken, container.id);

  const published = await jsonFetch<{ id?: string }>(
    `${GRAPH}/${connection.accountId}/media_publish`,
    {
      label: "Instagram",
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: urlencoded({
        creation_id: container.id,
        access_token: connection.accessToken,
      }),
    }
  );
  if (!published.id) {
    throw new Error("Instagram did not return a media id.");
  }

  let url: string | null = null;
  try {
    const permalink = await jsonFetch<{ permalink?: string }>(
      withQuery(`${GRAPH}/${published.id}`, {
        fields: "permalink",
        access_token: connection.accessToken,
      }),
      { label: "Instagram", method: "GET" }
    );
    url = permalink.permalink ?? null;
  } catch {
    // Permalink is best-effort.
  }

  return { postId: published.id, url };
}

export interface NormalizedMetrics {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  hold_rate: number;
  link_clicks: number;
}

export async function getInstagramPostMetrics(params: {
  connection: DecryptedConnection;
  postId: string;
}): Promise<{
  metrics: Partial<NormalizedMetrics>;
  url: string | null;
  raw: Record<string, unknown>;
}> {
  const { connection, postId } = params;

  const media = await jsonFetch<{
    like_count?: number;
    comments_count?: number;
    permalink?: string;
    media_type?: string;
    media_product_type?: string;
  }>(
    withQuery(`${GRAPH}/${postId}`, {
      fields: "like_count,comments_count,permalink,media_type,media_product_type",
      access_token: connection.accessToken,
    }),
    { label: "Instagram", method: "GET" }
  );

  const metrics: Partial<NormalizedMetrics> = {
    likes: Number(media.like_count ?? 0),
    comments: Number(media.comments_count ?? 0),
  };

  const isReel = media.media_product_type === "REELS";
  const insightMetrics = isReel
    ? [
        "views",
        "likes",
        "comments",
        "shares",
        "saved",
        "reach",
        "total_interactions",
        "ig_reels_avg_watch_time",
        "ig_reels_video_view_total_time",
      ]
    : [
        "views",
        "likes",
        "comments",
        "shares",
        "saved",
        "impressions",
        "reach",
        "total_interactions",
        "profile_visits",
        "follows",
      ];

  type InsightRow = { name?: string; values?: Array<{ value?: number }>; total_value?: { value?: number } };
  const applyInsights = (rows: InsightRow[] | undefined) => {
    for (const row of rows ?? []) {
      const value = Number(row.values?.[0]?.value ?? row.total_value?.value ?? 0);
      if (row.name === "views" || row.name === "impressions") {
        metrics.views = Math.max(metrics.views ?? 0, value);
      }
      if (row.name === "reach" && !metrics.views) metrics.views = value;
      if (row.name === "likes") metrics.likes = value;
      if (row.name === "comments") metrics.comments = value;
      if (row.name === "shares") metrics.shares = value;
      if (row.name === "saved") metrics.saves = value;
      // Instagram reports Reel average watch time in milliseconds; store seconds-normalized hold signal if > 0.
      if (row.name === "ig_reels_avg_watch_time" && value > 0) {
        metrics.hold_rate = Math.round((value / 1000) * 10) / 10;
      }
    }
  };

  const fetchInsights = (metric: string) =>
    jsonFetch<{ data?: InsightRow[] }>(
      withQuery(`${GRAPH}/${postId}/insights`, {
        metric,
        access_token: connection.accessToken,
      }),
      { label: "Instagram", method: "GET" }
    );

  try {
    // Metrics are media-type dependent; asking for all of them at once fails on
    // media that do not expose one of them.
    applyInsights((await fetchInsights(insightMetrics.join(","))).data);
  } catch {
    // Fall back to one metric at a time so a single unsupported metric does
    // not discard the rest.
    for (const metric of insightMetrics) {
      try {
        applyInsights((await fetchInsights(metric)).data);
      } catch {
        // This media type does not expose this metric.
      }
    }
  }

  return {
    metrics,
    url: media.permalink ?? null,
    raw: media as unknown as Record<string, unknown>,
  };
}

export async function getInstagramAccountStats(
  connection: DecryptedConnection
): Promise<Record<string, unknown>> {
  try {
    return await jsonFetch<Record<string, unknown>>(
      withQuery(`${GRAPH}/me`, {
        fields:
          "user_id,username,account_type,followers_count,follows_count,media_count,profile_picture_url",
        access_token: connection.accessToken,
      }),
      { label: "Instagram", method: "GET" }
    );
  } catch {
    return {};
  }
}
