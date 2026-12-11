import type { TikTokPrivacyLevel } from "@/lib/types";
import type { DecryptedConnection } from "./connections";
import { resolvePlatformCredentials, type PlatformCredentials } from "./config";
import { jsonFetch, readMediaBytes, urlencoded, withQuery } from "./http";
import { publishableMediaUrl } from "./media";

const OAUTH_AUTHORIZE = "https://www.tiktok.com/v2/auth/authorize/";
const OAUTH_TOKEN = "https://open.tiktokapis.com/v2/oauth/token/";
const API = "https://open.tiktokapis.com/v2";

export const TIKTOK_SCOPES = [
  "user.info.basic",
  "user.info.profile",
  "user.info.stats",
  "video.list",
  "video.publish",
  "video.upload",
];

export interface TikTokTokenResponse {
  accessToken: string;
  refreshToken: string | null;
  openId: string;
  scopes: string[];
  expiresIn: number | null;
  refreshExpiresIn: number | null;
}

export async function tiktokAuthorizeUrl(
  state: string,
  credentials?: PlatformCredentials
): Promise<string> {
  const resolved = credentials ?? (await resolvePlatformCredentials("tiktok"));
  const params = new URLSearchParams({
    client_key: resolved.clientId,
    redirect_uri: resolved.redirectUri,
    response_type: "code",
    scope: TIKTOK_SCOPES.join(","),
    state,
  });
  return `${OAUTH_AUTHORIZE}?${params.toString()}`;
}

export async function exchangeTikTokCode(
  code: string,
  baseUrl?: string
): Promise<TikTokTokenResponse> {
  const credentials = await resolvePlatformCredentials("tiktok", baseUrl);
  const data = await jsonFetch<{
    access_token?: string;
    refresh_token?: string;
    open_id?: string;
    scope?: string;
    expires_in?: number;
    refresh_expires_in?: number;
    error?: string;
    error_description?: string;
  }>(OAUTH_TOKEN, {
    label: "TikTok",
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: urlencoded({
      client_key: credentials.clientId,
      client_secret: credentials.clientSecret,
      grant_type: "authorization_code",
      redirect_uri: credentials.redirectUri,
      code,
    }),
  });
  if (!data.access_token || !data.open_id) {
    throw new Error(
      data.error_description ?? "TikTok did not return an access token."
    );
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    openId: data.open_id,
    scopes: String(data.scope ?? "")
      .split(",")
      .filter(Boolean),
    expiresIn: data.expires_in ?? null,
    refreshExpiresIn: data.refresh_expires_in ?? null,
  };
}

const TIKTOK_ERROR_MESSAGES: Record<string, string> = {
  scope_not_authorized:
    "Missing required TikTok permissions. Reconnect your TikTok account with all scopes.",
  scope_permission_missed:
    "Additional TikTok permissions are required. Reconnect your TikTok account.",
  rate_limit_exceeded: "TikTok rate limit exceeded. Try again in a few minutes.",
  invalid_file_upload: "Video file does not meet TikTok specifications.",
  invalid_param: "TikTok rejected the post parameters.",
  reached_active_user_cap: "TikTok daily active user quota reached.",
  spam_risk_too_many_posts: "Daily TikTok posting limit reached. Try again tomorrow.",
  spam_risk_too_many_pending_share: "Daily TikTok upload limit reached. Try again tomorrow.",
  spam_risk_user_banned_from_posting: "This TikTok account is restricted from posting.",
  unaudited_client_can_only_post_to_private_accounts:
    "Your TikTok app is not audited for public posts yet — set TikTok privacy to Only me (SELF_ONLY) in Settings → Platforms.",
  url_ownership_unverified:
    "TikTok rejected the photo URL because the domain is not verified in your TikTok Developer Console.",
  privacy_level_option_mismatch:
    "Selected TikTok privacy level is not available on this account.",
  file_format_check_failed: "Unsupported media format for TikTok.",
  duration_check_failed: "Video duration is outside TikTok's allowed limits.",
  frame_rate_check_failed: "Video frame rate is not supported by TikTok.",
  picture_size_check_failed: "Image dimensions exceed TikTok's 1080px limit.",
  video_pull_failed: "TikTok could not download the video from the media URL.",
  photo_pull_failed: "TikTok could not download the photo from the media URL.",
  spam_risk_text: "TikTok flagged the caption text as spam.",
};

function assertTikTokOk(data: { error?: { code?: string; message?: string } }) {
  const code = data.error?.code;
  if (code && code !== "ok") {
    const friendly = TIKTOK_ERROR_MESSAGES[code];
    throw new Error(
      friendly
        ? `TikTok (${code}): ${friendly}`
        : `TikTok API error (${code}): ${data.error?.message ?? "unknown error"}`
    );
  }
}

export async function fetchTikTokProfile(accessToken: string): Promise<{
  openId: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}> {
  const data = await jsonFetch<{
    data?: {
      user?: {
        open_id?: string;
        union_id?: string;
        username?: string;
        display_name?: string;
        avatar_url?: string;
        profile_deep_link?: string;
      };
    };
    error?: { code?: string; message?: string };
  }>(
    withQuery(`${API}/user/info/`, {
      fields: "open_id,union_id,username,display_name,avatar_url,profile_deep_link",
    }),
    {
      label: "TikTok",
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  assertTikTokOk(data);
  const user = data.data?.user;
  if (!user?.open_id) {
    throw new Error("TikTok did not return an account profile.");
  }
  return {
    openId: user.open_id,
    username: user.username ?? null,
    displayName: user.display_name ?? null,
    avatarUrl: user.avatar_url ?? null,
  };
}

export interface TikTokCreatorInfo {
  username: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  privacyLevels: TikTokPrivacyLevel[];
  maxVideoDurationSec: number | null;
  commentsDisabled: boolean | null;
  duetDisabled: boolean | null;
  stitchDisabled: boolean | null;
}

export async function fetchTikTokCreatorInfo(
  accessToken: string
): Promise<TikTokCreatorInfo> {
  const data = await jsonFetch<{
    data?: {
      creator_username?: string;
      creator_nickname?: string;
      creator_avatar_url?: string;
      privacy_level_options?: TikTokPrivacyLevel[];
      max_video_post_duration_sec?: number;
      comment_disabled?: boolean;
      duet_disabled?: boolean;
      stitch_disabled?: boolean;
    };
    error?: { code?: string; message?: string };
  }>(`${API}/post/publish/creator_info/query/`, {
    label: "TikTok",
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: "{}",
  });
  assertTikTokOk(data);
  const info = data.data ?? {};
  return {
    username: info.creator_username ?? null,
    nickname: info.creator_nickname ?? null,
    avatarUrl: info.creator_avatar_url ?? null,
    privacyLevels: info.privacy_level_options ?? [],
    maxVideoDurationSec: info.max_video_post_duration_sec ?? null,
    commentsDisabled: info.comment_disabled ?? null,
    duetDisabled: info.duet_disabled ?? null,
    stitchDisabled: info.stitch_disabled ?? null,
  };
}

async function uploadTikTokVideo(
  uploadUrl: string,
  bytes: Buffer,
  mimeType: string
): Promise<void> {
  const minChunk = 5 * 1024 * 1024;
  const maxChunk = 64 * 1024 * 1024;
  const chunkSize =
    bytes.length < minChunk
      ? bytes.length
      : Math.min(maxChunk, Math.max(minChunk, 10 * 1024 * 1024));

  const totalChunks = Math.ceil(bytes.length / chunkSize);
  if (totalChunks > 1000) {
    throw new Error("TikTok rejected the upload: the video needs more than 1000 chunks.");
  }

  for (let index = 0; index < totalChunks; index += 1) {
    const start = index * chunkSize;
    const end = Math.min(bytes.length, start + chunkSize);
    const chunk = bytes.subarray(start, end);

    const res = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": mimeType || "video/mp4",
        "Content-Length": String(chunk.length),
        "Content-Range": `bytes ${start}-${end - 1}/${bytes.length}`,
      },
      body: new Uint8Array(chunk),
    });

    if (!res.ok && res.status !== 206) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `TikTok upload failed (${res.status}): ${text.slice(0, 400) || res.statusText}`
      );
    }
  }
}

interface TikTokStatusResponse {
  data?: {
    status?: string;
    fail_reason?: string;
    publicaly_available_post_id?: Array<string | number>;
    publicly_available_post_id?: Array<string | number>;
    post_id?: string | number;
    uploaded_bytes?: number;
  };
  error?: { code?: string; message?: string };
}

async function waitForTikTokPublish(
  accessToken: string,
  publishId: string,
  timeoutMs = 120_000
): Promise<TikTokStatusResponse["data"]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const data = await jsonFetch<TikTokStatusResponse>(
      `${API}/post/publish/status/fetch/`,
      {
        label: "TikTok",
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify({ publish_id: publishId }),
      }
    );
    assertTikTokOk(data);

    const status = data.data?.status;
    if (status === "PUBLISH_COMPLETE" || status === "SEND_TO_USER_INBOX") {
      return data.data;
    }
    if (status === "FAILED") {
      const reason = data.data?.fail_reason ?? "unknown reason";
      const friendly = TIKTOK_ERROR_MESSAGES[reason];
      throw new Error(
        friendly
          ? `TikTok could not publish the post (${reason}): ${friendly}`
          : `TikTok could not publish the post: ${reason}`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error("TikTok publishing timed out. Check the TikTok app for the post.");
}

function postIdFromStatus(status: TikTokStatusResponse["data"]): string | null {
  const available =
    status?.publicaly_available_post_id ??
    status?.publicly_available_post_id;
  if (Array.isArray(available) && available.length > 0) {
    return String(available[0]);
  }
  return status?.post_id ? String(status.post_id) : null;
}

export interface TikTokPublishResult {
  postId: string | null;
  url: string | null;
  status: Record<string, unknown>;
}

export async function publishToTikTok(params: {
  connection: DecryptedConnection;
  title: string;
  description: string;
  privacyLevel: TikTokPrivacyLevel | null;
  postMode: "DIRECT_POST" | "MEDIA_UPLOAD";
  media: string;
  isVideo: boolean;
  mimeType: string;
}): Promise<TikTokPublishResult> {
  const {
    connection,
    title,
    description,
    privacyLevel,
    postMode,
    media,
    isVideo,
    mimeType,
  } = params;

  const creator = await fetchTikTokCreatorInfo(connection.accessToken);
  const allowed = creator.privacyLevels;
  const chosenPrivacy =
    privacyLevel && (!allowed.length || allowed.includes(privacyLevel))
      ? privacyLevel
      : allowed[0] ?? "SELF_ONLY";

  if (!isVideo) {
    const photoUrl = await publishableMediaUrl({
      media,
      mimeType: mimeType || "image/jpeg",
      kind: "image",
      platform: "TikTok",
      convertToJpeg: true,
    });
    const data = await jsonFetch<{
      data?: { publish_id?: string };
      error?: { code?: string; message?: string };
    }>(`${API}/post/publish/content/init/`, {
      label: "TikTok",
      method: "POST",
      headers: {
        Authorization: `Bearer ${connection.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        post_info: {
          title: title.slice(0, 90),
          description: description.slice(0, 2200),
          privacy_level: chosenPrivacy,
          auto_add_music: false,
        },
        source_info: {
          source: "PULL_FROM_URL",
          photo_images: [photoUrl],
          photo_cover_index: 0,
        },
        post_mode: "DIRECT_POST",
        media_type: "PHOTO",
      }),
    });
    assertTikTokOk(data);
    const publishId = data.data?.publish_id;
    if (!publishId) {
      throw new Error("TikTok did not return a publish id for the photo post.");
    }
    const status = await waitForTikTokPublish(
      connection.accessToken,
      publishId
    );
    const resolvedId = postIdFromStatus(status);
    return {
      // Keep publishId as fallback so analytics can resolve the public video id once moderation finishes.
      postId: resolvedId ?? publishId,
      url:
        resolvedId && connection.handle
          ? `https://www.tiktok.com/@${connection.handle}/video/${resolvedId}`
          : null,
      status: { ...(status ?? {}), publish_id: publishId },
    };
  }

  const bytes = await readMediaBytes(media);
  const minChunk = 5 * 1024 * 1024;
  const chunkSize =
    bytes.length < minChunk
      ? bytes.length
      : Math.min(64 * 1024 * 1024, Math.max(minChunk, 10 * 1024 * 1024));
  const totalChunks = Math.ceil(bytes.length / chunkSize);

  const postInfo = {
    title: title.slice(0, 2200),
    privacy_level: chosenPrivacy,
    disable_comment: false,
    disable_duet: false,
    disable_stitch: false,
    video_cover_timestamp_ms: 1000,
  };

  const initUrl =
    postMode === "MEDIA_UPLOAD"
      ? `${API}/post/publish/inbox/video/init/`
      : `${API}/post/publish/video/init/`;
  const initBody =
    postMode === "MEDIA_UPLOAD"
      ? {
          source_info: {
            source: "FILE_UPLOAD",
            video_size: bytes.length,
            chunk_size: chunkSize,
            total_chunk_count: totalChunks,
          },
        }
      : {
          post_info: postInfo,
          source_info: {
            source: "FILE_UPLOAD",
            video_size: bytes.length,
            chunk_size: chunkSize,
            total_chunk_count: totalChunks,
          },
        };

  const init = await jsonFetch<{
    data?: { publish_id?: string; upload_url?: string };
    error?: { code?: string; message?: string };
  }>(initUrl, {
    label: "TikTok",
    method: "POST",
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify(initBody),
  });
  assertTikTokOk(init);

  const publishId = init.data?.publish_id;
  const uploadUrl = init.data?.upload_url;
  if (!publishId || !uploadUrl) {
    throw new Error("TikTok did not return an upload URL.");
  }

  await uploadTikTokVideo(uploadUrl, bytes, mimeType || "video/mp4");

  const status = await waitForTikTokPublish(
    connection.accessToken,
    publishId,
    postMode === "MEDIA_UPLOAD" ? 30_000 : 120_000
  );
  const postId = postIdFromStatus(status);

  return {
    // Preserve publishId when TikTok moderation has not assigned publicaly_available_post_id yet.
    postId: postId ?? publishId,
    url:
      postId && connection.handle
        ? `https://www.tiktok.com/@${connection.handle}/video/${postId}`
        : connection.handle
          ? `https://www.tiktok.com/@${connection.handle}`
          : null,
    status: { ...(status ?? {}), publish_id: publishId },
  };
}

async function resolvePublicTikTokVideoId(
  accessToken: string,
  postOrPublishId: string
): Promise<string> {
  if (/^\d+$/.test(postOrPublishId)) {
    return postOrPublishId;
  }

  const status = await jsonFetch<TikTokStatusResponse>(
    `${API}/post/publish/status/fetch/`,
    {
      label: "TikTok",
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({ publish_id: postOrPublishId }),
    }
  );
  assertTikTokOk(status);

  const resolved = postIdFromStatus(status.data);
  if (!resolved || !/^\d+$/.test(resolved)) {
    throw new Error(
      "TikTok has not assigned a public video ID for this publish yet. Moderation can take a few minutes after posting."
    );
  }
  return resolved;
}

export async function getTikTokPostMetrics(params: {
  connection: DecryptedConnection;
  postId: string;
}): Promise<{
  metrics: Record<string, number>;
  url: string | null;
  raw: Record<string, unknown>;
}> {
  const videoId = await resolvePublicTikTokVideoId(
    params.connection.accessToken,
    params.postId
  );

  const data = await jsonFetch<{
    data?: {
      videos?: Array<{
        id?: string;
        share_url?: string;
        view_count?: number;
        like_count?: number;
        comment_count?: number;
        share_count?: number;
      }>;
    };
    error?: { code?: string; message?: string };
  }>(
    withQuery(`${API}/video/query/`, {
      fields:
        "id,title,video_description,share_url,view_count,like_count,comment_count,share_count",
    }),
    {
      label: "TikTok",
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.connection.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({ filters: { video_ids: [videoId] } }),
    }
  );
  assertTikTokOk(data);

  const video = data.data?.videos?.[0];
  if (!video) {
    throw new Error(
      "TikTok returned no data for this post yet. Video statistics can take a few minutes after publishing."
    );
  }

  return {
    metrics: {
      views: Number(video.view_count ?? 0),
      likes: Number(video.like_count ?? 0),
      comments: Number(video.comment_count ?? 0),
      shares: Number(video.share_count ?? 0),
      saves: 0,
    },
    url: video.share_url ?? null,
    raw: video as unknown as Record<string, unknown>,
  };
}

export async function getTikTokAccountStats(
  connection: DecryptedConnection
): Promise<Record<string, unknown>> {
  try {
    const data = await jsonFetch<{
      data?: { user?: Record<string, unknown> };
      error?: { code?: string; message?: string };
    }>(
      withQuery(`${API}/user/info/`, {
        fields:
          "open_id,username,display_name,avatar_url,follower_count,following_count,likes_count,video_count",
      }),
      {
        label: "TikTok",
        method: "GET",
        headers: { Authorization: `Bearer ${connection.accessToken}` },
      }
    );
    assertTikTokOk(data);
    return data.data?.user ?? {};
  } catch {
    return {};
  }
}
