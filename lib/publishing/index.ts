import type {
  PlatformPostResult,
  SocialPlatform,
  TikTokPrivacyLevel,
  YouTubePrivacyStatus,
} from "@/lib/types";
import {
  resolveAppBaseUrl,
  resolvePlatformCredentials,
  type CredentialSource,
} from "./config";
import {
  type DecryptedConnection,
  getValidConnection,
  loadConnection,
  removeConnection,
  storeConnection,
  tokenExpiry,
} from "./connections";
import { signState, verifyState } from "./crypto";
import { jsonFetch, urlencoded } from "./http";
import {
  exchangeInstagramCode,
  fetchInstagramProfile,
  fetchUnifiedInstagramProfile,
  getInstagramAccountStats,
  getInstagramPostMetrics,
  instagramAuthorizeUrl,
  publishToInstagram,
} from "./instagram";
import {
  exchangeTikTokCode,
  fetchTikTokProfile,
  fetchTikTokCreatorInfo,
  getTikTokAccountStats,
  getTikTokPostMetrics,
  publishToTikTok,
  tiktokAuthorizeUrl,
} from "./tiktok";
import {
  exchangeYouTubeCode,
  fetchYouTubeChannel,
  getYouTubeAccountStats,
  getYouTubePostMetrics,
  publishToYouTube,
  youtubeAuthorizeUrl,
} from "./youtube";
import {
  instagramWebhookUrl,
  isWebhookVerifyTokenConfigured,
} from "./webhook";
import {
  getInstagramPublisherCredentials,
  isInstagramPublisherConfigured,
  publishWithInstagramPublisher,
} from "./instagram-publisher";
import {
  isBundleSocialConfigured,
  publishToBundleInstagram,
} from "./bundle";

export const ALLOWED_PLATFORMS = ["instagram", "tiktok", "youtube"] as const;
export type AllowedPlatform = (typeof ALLOWED_PLATFORMS)[number];

export interface PlatformMeta {
  id: AllowedPlatform;
  label: string;
  media: "photo" | "video" | "both";
  requiresTitle: boolean;
  captionLimit: number;
  privacyLevels: readonly string[];
  /** What the user has to do to connect the account. */
  connectHint: string;
}

export const PLATFORM_META: Record<AllowedPlatform, PlatformMeta> = {
  instagram: {
    id: "instagram",
    label: "Instagram",
    media: "both",
    requiresTitle: false,
    captionLimit: 2200,
    privacyLevels: [],
    connectHint:
      "Connect an Instagram professional (Business or Creator) account with Meta's Unified Login.",
  },
  tiktok: {
    id: "tiktok",
    label: "TikTok",
    media: "both",
    requiresTitle: false,
    captionLimit: 2200,
    privacyLevels: [
      "PUBLIC_TO_EVERYONE",
      "MUTUAL_FOLLOW_FRIENDS",
      "FOLLOWER_OF_CREATOR",
      "SELF_ONLY",
    ],
    connectHint:
      "Connect TikTok. Videos publish directly or to drafts; photo posts need a domain verified in the TikTok developer console.",
  },
  youtube: {
    id: "youtube",
    label: "YouTube",
    media: "video",
    requiresTitle: true,
    captionLimit: 5000,
    privacyLevels: ["public", "unlisted", "private"],
    connectHint:
      "Connect a Google account with a YouTube channel. YouTube needs a video and a title.",
  },
};

export function isAllowedPlatform(value: unknown): value is AllowedPlatform {
  return (
    typeof value === "string" &&
    (ALLOWED_PLATFORMS as readonly string[]).includes(value)
  );
}

export function validateAllowedPlatforms(platforms: unknown): AllowedPlatform[] {
  if (!Array.isArray(platforms) || platforms.length === 0) {
    throw new Error(
      `platforms must be a non-empty array of [${ALLOWED_PLATFORMS.join(", ")}].`
    );
  }
  const normalized: AllowedPlatform[] = [];
  for (const p of platforms) {
    if (!isAllowedPlatform(p)) {
      throw new Error(
        `Rejected unsupported platform "${String(p)}". Roam supports ${ALLOWED_PLATFORMS.join(", ")}.`
      );
    }
    if (!normalized.includes(p)) normalized.push(p);
  }
  return normalized;
}

/* ---------------------------------------------------------------- setup */

export interface PlatformSetup {
  platform: AllowedPlatform;
  configured: boolean;
  missing: string[];
  redirectUri: string;
  /** Env vars the operator can use instead of the UI form. */
  requiredEnv: string[];
  /** "database" = entered in Settings → Platforms, "env" = .env.local. */
  source: CredentialSource;
  /** Shown read-only in the UI so the user can recognise the app. */
  clientId: string;
  loginConfigId: string | null;
  hasSecret: boolean;
  /** Why the stored client id cannot be used (placeholder, wrong format...). */
  problem: string | null;
  /** Webhook callback Meta verifies (Instagram only; null elsewhere). */
  webhookUrl: string | null;
  /** True when INSTAGRAM_WEBHOOK_VERIFY_TOKEN is set on the server. */
  webhookVerifyTokenConfigured: boolean;
}

const REQUIRED_ENV: Record<AllowedPlatform, string[]> = {
  instagram: [
    "META_APP_ID or INSTAGRAM_APP_ID",
    "META_APP_SECRET or INSTAGRAM_APP_SECRET",
    "INSTAGRAM_LOGIN_CONFIG_ID (Unified Login)",
  ],
  tiktok: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
  youtube: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
};

export async function getPlatformSetupStatus(
  baseUrl?: string
): Promise<PlatformSetup[]> {
  const appBaseUrl = await resolveAppBaseUrl(baseUrl);
  return Promise.all(
    ALLOWED_PLATFORMS.map(async (platform) => {
      const credentials = await resolvePlatformCredentials(platform, baseUrl);
      return {
        platform,
        configured: credentials.configured,
        missing: credentials.missing,
        redirectUri: credentials.redirectUri,
        requiredEnv: REQUIRED_ENV[platform],
        source: credentials.source,
        clientId: credentials.clientId,
        loginConfigId: credentials.loginConfigId,
        hasSecret: credentials.hasSecret,
        problem: credentials.problem,
        webhookUrl:
          platform === "instagram" ? instagramWebhookUrl(appBaseUrl) : null,
        webhookVerifyTokenConfigured: isWebhookVerifyTokenConfigured(),
      };
    })
  );
}

export async function isPublishingConfigured(): Promise<boolean> {
  const setup = await getPlatformSetupStatus();
  return setup.some((status) => status.configured) ||
    isInstagramPublisherConfigured() ||
    isBundleSocialConfigured();
}

/* ------------------------------------------------------------ connections */

export interface ConnectedAccount {
  platform: AllowedPlatform;
  connected: boolean;
  accountId: string | null;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  capabilities: string[];
  reauthRequired: boolean;
}

export interface ProfileSnapshot {
  username: string;
  displayName: string | null;
  accounts: ConnectedAccount[];
}

export async function getProfileSnapshot(): Promise<ProfileSnapshot> {
  const { listPlatformConnections } = await import("@/lib/db");
  const rows = await listPlatformConnections();

  return {
    username: "roam",
    displayName: "Roam publishing backend",
    accounts: ALLOWED_PLATFORMS.map((platform) => {
      const row = rows.find((item) => item.platform === platform);
      if (!row) {
        return {
          platform,
          connected: false,
          accountId: null,
          handle: null,
          displayName: null,
          avatarUrl: null,
          capabilities: [],
          reauthRequired: false,
        };
      }
      return {
        platform,
        connected: true,
        accountId: row.account_id,
        handle: row.handle,
        displayName: row.display_name,
        avatarUrl: row.avatar_url,
        capabilities: row.scopes ?? [],
        reauthRequired: row.metadata?.reauth_required === true,
      };
    }),
  };
}

export interface ConnectionLink {
  url: string;
  expiresIn: number | null;
  isConnectPage: false;
}

async function safeRedirect(
  value: string | undefined,
  platform: AllowedPlatform,
  appBaseUrl?: string
): Promise<string> {
  const base = await resolveAppBaseUrl(appBaseUrl);
  const fallback = base ? `${base}/?connected=${platform}` : `/?connected=${platform}`;
  if (!value) return fallback;
  if (value.startsWith("/")) return base ? `${base}${value}` : value;
  try {
    if (base && new URL(value).origin === new URL(base).origin) return value;
  } catch {
    // fall through
  }
  return fallback;
}

/** Builds the provider's OAuth consent URL. Roam stores the tokens itself. */
export async function startPlatformConnection(
  platform: AllowedPlatform,
  redirectUrl?: string,
  appBaseUrl?: string
): Promise<ConnectionLink> {
  const credentials = await resolvePlatformCredentials(platform, appBaseUrl);
  if (!credentials.configured) {
    const label = PLATFORM_META[platform].label;
    if (credentials.problem) {
      throw new Error(
        `${label} cannot connect yet. ${credentials.problem} Open App setup in Settings → Platforms to replace it.`
      );
    }
    const missing = credentials.missing.filter((m) => m !== "Public app URL");
    const hint =
      missing.length > 0
        ? `Add its ${missing.join(" and ")} in Settings → Platforms.`
        : "Finish the app setup in Settings → Platforms.";
    throw new Error(`${label} is not ready to connect. ${hint}`);
  }

  const state = signState({
    platform,
    redirect: await safeRedirect(redirectUrl, platform, appBaseUrl),
    nonce: crypto.randomUUID(),
    exp: Date.now() + 15 * 60 * 1000,
  });

  const url =
    platform === "instagram"
      ? await instagramAuthorizeUrl(state, credentials)
      : platform === "tiktok"
        ? await tiktokAuthorizeUrl(state, credentials)
        : await youtubeAuthorizeUrl(state, credentials);

  return { url, expiresIn: 900, isConnectPage: false };
}

export interface CompletedConnection {
  platform: AllowedPlatform;
  handle: string | null;
  displayName: string | null;
  redirect: string;
}

/**
 * Finishes an OAuth callback: verifies state, exchanges the code and stores
 * the encrypted connection. Returns the URL to send the browser back to.
 */
export async function completePlatformConnection(
  platform: AllowedPlatform,
  state: string,
  code: string,
  appBaseUrl?: string
): Promise<CompletedConnection> {
  const payload = verifyState(state);
  if (!payload || payload.platform !== platform) {
    throw new Error("The connection request expired or was tampered with. Try again.");
  }

  // Resolve once and reuse for the token exchange, which must present the same
  // redirect_uri the provider just called back to.
  const baseUrl = await resolveAppBaseUrl(appBaseUrl);

  if (platform === "instagram") {
    const tokens = await exchangeInstagramCode(code, baseUrl);
    const profile =
      tokens.authMode === "unified_login"
        ? await fetchUnifiedInstagramProfile(tokens.accessToken)
        : await fetchInstagramProfile(tokens.accessToken);
    await storeConnection({
      platform,
      accountId: profile.userId || tokens.userId,
      handle: profile.username,
      displayName: profile.username,
      avatarUrl: profile.avatarUrl,
      accessToken: tokens.accessToken,
      refreshToken: null,
      tokenExpiresAt: tokenExpiry(tokens.expiresIn),
      refreshExpiresAt: null,
      scopes: tokens.permissions.length ? tokens.permissions : [],
      metadata: {
        account_type: profile.accountType,
        auth_mode: tokens.authMode,
      },
    });
    return {
      platform,
      handle: profile.username,
      displayName: profile.username,
      redirect: payload.redirect,
    };
  }

  if (platform === "tiktok") {
    const tokens = await exchangeTikTokCode(code, baseUrl);
    const profile = await fetchTikTokProfile(tokens.accessToken);
    await storeConnection({
      platform,
      accountId: profile.openId,
      handle: profile.username,
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      tokenExpiresAt: tokenExpiry(tokens.expiresIn),
      refreshExpiresAt: tokenExpiry(tokens.refreshExpiresIn),
      scopes: tokens.scopes,
    });
    return {
      platform,
      handle: profile.username,
      displayName: profile.displayName,
      redirect: payload.redirect,
    };
  }

  const tokens = await exchangeYouTubeCode(code, baseUrl);
  const channel = await fetchYouTubeChannel(tokens.accessToken);
  await storeConnection({
    platform,
    accountId: channel.channelId,
    handle: channel.handle,
    displayName: channel.displayName,
    avatarUrl: channel.avatarUrl,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    tokenExpiresAt: tokenExpiry(tokens.expiresIn),
    refreshExpiresAt: null,
    scopes: tokens.scopes,
    metadata: { channel_url: channel.channelUrl },
  });
  return {
    platform,
    handle: channel.handle,
    displayName: channel.displayName,
    redirect: payload.redirect,
  };
}

export async function disconnectPlatform(
  platform: AllowedPlatform
): Promise<void> {
  const connection = await loadConnection(platform);
  if (!connection) return;

  try {
    if (platform === "tiktok") {
      const credentials = await resolvePlatformCredentials("tiktok");
      await jsonFetch("https://open.tiktokapis.com/v2/oauth/revoke/", {
        label: "TikTok",
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: urlencoded({
          client_key: credentials.clientId,
          client_secret: credentials.clientSecret,
          token: connection.accessToken,
        }),
      });
    } else if (platform === "youtube") {
      await fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(
          connection.refreshToken ?? connection.accessToken
        )}`,
        { method: "POST" }
      );
    }
  } catch {
    // Revocation is best-effort; the stored tokens are deleted regardless.
  }

  await removeConnection(platform);
}

export interface TikTokPublishingSettings {
  privacyLevels: TikTokPrivacyLevel[];
  maxVideoDurationSec: number | null;
  commentsDisabled: boolean | null;
  duetDisabled: boolean | null;
  stitchDisabled: boolean | null;
}

export async function getTikTokPublishingSettings(): Promise<TikTokPublishingSettings> {
  const connection = await getValidConnection("tiktok");
  const info = await fetchTikTokCreatorInfo(connection.accessToken);
  return {
    privacyLevels: info.privacyLevels,
    maxVideoDurationSec: info.maxVideoDurationSec,
    commentsDisabled: info.commentsDisabled,
    duetDisabled: info.duetDisabled,
    stitchDisabled: info.stitchDisabled,
  };
}

/* -------------------------------------------------------------- publishing */

export interface PublishOptions {
  platforms: AllowedPlatform[];
  title: string;
  description?: string;
  /** Absolute public URL or a local file path. */
  media: string;
  isVideo: boolean;
  mimeType?: string;
  tiktokPrivacyLevel?: TikTokPrivacyLevel | null;
  tiktokPostMode?: "DIRECT_POST" | "MEDIA_UPLOAD";
  youtubePrivacyStatus?: YouTubePrivacyStatus;
  youtubeTags?: string[];
  youtubeCategoryId?: string;
  youtubeNotifySubscribers?: boolean;
  youtubeDefaultLanguage?: string;
  youtubePlaylistId?: string | null;
  /** Informational only: Roam's own scheduler handles future posts. */
  scheduledDate?: string;
  idempotencyKey?: string;
}

export interface PublishResult {
  requestId: string;
  jobId: string | null;
  scheduledDate: string | null;
  platforms: PlatformPostResult[];
  warnings: string[];
  raw: Record<string, unknown>;
}

export async function publishMedia(
  options: PublishOptions
): Promise<PublishResult> {
  const platforms = validateAllowedPlatforms(options.platforms);
  const caption = (options.description ?? options.title).slice(0, 5000);
  const results: PlatformPostResult[] = [];
  const warnings: string[] = [];
  const raw: Record<string, unknown> = {};

  for (const platform of platforms) {
    try {
      if (platform === "instagram") {
        if (isBundleSocialConfigured()) {
          const result = await publishToBundleInstagram({
            media: options.media,
            mimeType:
              options.mimeType ?? (options.isVideo ? "video/mp4" : "image/jpeg"),
            caption: caption.slice(0, PLATFORM_META.instagram.captionLimit),
            title: options.title,
            isVideo: options.isVideo,
            idempotencyKey: options.idempotencyKey,
          });
          if (result.warning) warnings.push(result.warning);
          if (result.status && result.status !== "POSTED") {
            warnings.push(
              `Bundle accepted the Instagram post with status ${result.status}; publishing may still be in progress.`
            );
          }
          results.push({
            platform,
            post_id: result.postId,
            url: result.url,
          });
          raw.instagram = {
            provider: "bundle-social",
            bundlePostId: result.bundlePostId,
            status: result.status,
          };
          continue;
        }

        const publisherCredentials = getInstagramPublisherCredentials();
        const oauthConnection = await loadConnection("instagram");
        if (publisherCredentials && !oauthConnection) {
          const result = await publishWithInstagramPublisher({
            media: options.media,
            mimeType: options.mimeType ?? (options.isVideo ? "video/mp4" : "image/jpeg"),
            caption: caption.slice(0, PLATFORM_META.instagram.captionLimit),
            isVideo: options.isVideo,
          });
          warnings.push(
            "Uploaded with the unofficial instagram-publisher login. Meta Insights cannot retrieve metrics for posts created this way."
          );
          results.push({
            platform,
            post_id: result.postId,
            url: result.url,
          });
          raw.instagram = result;
          continue;
        }
      }

      const connection: DecryptedConnection =
        await getValidConnection(platform);

      if (platform === "instagram") {
        const result = await publishToInstagram({
          connection,
          caption: caption.slice(0, PLATFORM_META.instagram.captionLimit),
          media: options.media,
          isVideo: options.isVideo,
          mimeType: options.mimeType ?? (options.isVideo ? "video/mp4" : "image/jpeg"),
        });
        results.push({
          platform,
          post_id: result.postId,
          url: result.url,
        });
        raw.instagram = result;
      } else if (platform === "tiktok") {
        const result = await publishToTikTok({
          connection,
          // TikTok video captions live in post_info.title; photos use title as
          // a short headline plus description. Keep the full caption for video.
          title: (options.isVideo ? caption : options.title).slice(0, 2200),
          description: caption,
          privacyLevel: options.tiktokPrivacyLevel ?? null,
          postMode: options.tiktokPostMode ?? "DIRECT_POST",
          media: options.media,
          isVideo: options.isVideo,
          mimeType: options.mimeType ?? (options.isVideo ? "video/mp4" : "image/jpeg"),
        });
        if (options.tiktokPostMode === "MEDIA_UPLOAD") {
          warnings.push(
            "TikTok post was sent to drafts. Open the TikTok app to publish it."
          );
        }
        results.push({
          platform,
          post_id: result.postId,
          url: result.url,
        });
        raw.tiktok = result;
      } else {
        const result = await publishToYouTube({
          connection,
          title: options.title,
          description: caption,
          tags: options.youtubeTags ?? [],
          categoryId: options.youtubeCategoryId ?? "22",
          privacyStatus: options.youtubePrivacyStatus ?? "public",
          notifySubscribers: options.youtubeNotifySubscribers !== false,
          defaultLanguage: options.youtubeDefaultLanguage ?? "en",
          playlistId: options.youtubePlaylistId ?? null,
          media: options.media,
          mimeType: options.mimeType ?? "video/mp4",
          scheduledDate: options.scheduledDate,
        });
        results.push({
          platform,
          post_id: result.postId,
          url: result.url,
        });
        raw.youtube = result;
      }
    } catch (err) {
      results.push({
        platform,
        post_id: null,
        url: null,
        error: err instanceof Error ? err.message : "Publishing failed",
      });
    }
  }

  if (options.scheduledDate) {
    warnings.push(
      "Platform-native scheduling is not used; Roam's own scheduler publishes at the requested time."
    );
  }

  return {
    requestId: options.idempotencyKey ?? `roam_${crypto.randomUUID()}`,
    jobId: null,
    scheduledDate: options.scheduledDate ?? null,
    platforms: results,
    warnings,
    raw,
  };
}

/* --------------------------------------------------------------- analytics */

export interface NormalizedPostMetrics {
  platform: AllowedPlatform;
  post_id: string;
  post_url: string | null;
  metrics: {
    views: number;
    likes: number;
    comments: number;
    shares: number;
    saves: number;
    hold_rate: number;
    link_clicks: number;
  };
  raw: Record<string, unknown>;
}

export async function getPostDetails(params: {
  platform: AllowedPlatform;
  postId: string;
}): Promise<NormalizedPostMetrics> {
  const connection = await getValidConnection(params.platform);
  const result =
    params.platform === "instagram"
      ? await getInstagramPostMetrics({
          connection,
          postId: params.postId,
        })
      : params.platform === "tiktok"
        ? await getTikTokPostMetrics({
            connection,
            postId: params.postId,
          })
        : await getYouTubePostMetrics({
            connection,
            postId: params.postId,
          });

  const metrics = result.metrics;
  return {
    platform: params.platform,
    post_id: params.postId,
    post_url: result.url,
    metrics: {
      views: Number(metrics.views ?? 0),
      likes: Number(metrics.likes ?? 0),
      comments: Number(metrics.comments ?? 0),
      shares: Number(metrics.shares ?? 0),
      saves: Number(metrics.saves ?? 0),
      hold_rate: Number(
        (metrics as { hold_rate?: number }).hold_rate ?? 0
      ),
      link_clicks: Number(
        (metrics as { link_clicks?: number }).link_clicks ?? 0
      ),
    },
    raw: result.raw,
  };
}

/** Account-level numbers (followers, media counts...) from each provider. */
export async function getAccountAnalytics(
  platforms: AllowedPlatform[]
): Promise<Record<string, Record<string, unknown>>> {
  const entries: Array<[string, Record<string, unknown>]> = [];
  for (const platform of platforms) {
    try {
      const connection = await getValidConnection(platform);
      const stats =
        platform === "instagram"
          ? await getInstagramAccountStats(connection)
          : platform === "tiktok"
            ? await getTikTokAccountStats(connection)
            : await getYouTubeAccountStats(connection);
      entries.push([platform, stats]);
    } catch {
      entries.push([platform, {}]);
    }
  }
  return Object.fromEntries(entries);
}

export type { SocialPlatform };
