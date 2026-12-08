import type { DecryptedConnection } from "./connections";
import { resolvePlatformCredentials } from "./config";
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

export async function instagramAuthorizeUrl(state: string): Promise<string> {
  const credentials = await resolvePlatformCredentials("instagram");
  const params = new URLSearchParams({
    client_id: credentials.clientId,
    redirect_uri: credentials.redirectUri,
    response_type: "code",
    scope: INSTAGRAM_SCOPES.join(","),
    state,
  });
  return `${OAUTH_AUTHORIZE}?${params.toString()}`;
}

export async function exchangeInstagramCode(
  code: string
): Promise<InstagramTokenResponse> {
  const credentials = await resolvePlatformCredentials("instagram");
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

    if (data.status_code === "FINISHED") return;
    if (data.status_code === "ERROR" || data.status_code === "EXPIRED") {
      throw new Error(
        `Instagram could not process the media: ${data.status ?? data.status_code}`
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

  const insightMetrics = [
    "views",
    "likes",
    "comments",
    "shares",
    "saved",
    "impressions",
    "reach",
  ];

  type InsightRow = { name?: string; values?: Array<{ value?: number }> };
  const applyInsights = (rows: InsightRow[] | undefined) => {
    for (const row of rows ?? []) {
      const value = Number(row.values?.[0]?.value ?? 0);
      if (row.name === "views" || row.name === "impressions") {
        metrics.views = Math.max(metrics.views ?? 0, value);
      }
      if (row.name === "reach" && !metrics.views) metrics.views = value;
      if (row.name === "likes") metrics.likes = value;
      if (row.name === "comments") metrics.comments = value;
      if (row.name === "shares") metrics.shares = value;
      if (row.name === "saved") metrics.saves = value;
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
