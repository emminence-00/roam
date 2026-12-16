import {
  createScheduledPost,
  getAsset,
  getCampaign,
  getCreative,
  getPublishingConfig,
  listDueScheduledPosts,
  updateCreative,
  updateScheduledPost,
} from "@/lib/db";
import { localAssetPath, resolveAssetUrl } from "@/lib/assets/storage";
import { assertOutboundSafe } from "@/lib/creative/guard";
import {
  PLATFORM_META,
  publishMedia,
  validateAllowedPlatforms,
  type AllowedPlatform,
} from "@/lib/publishing";
import {
  sanitizeSocialText,
  sanitizeYouTubeTitle,
  validateForPlatform,
} from "@/lib/publishing/validator";
import type {
  Asset,
  Campaign,
  Creative,
  PlatformPostResult,
  PublishingConfig,
} from "@/lib/types";

export interface PublishCreativeOptions {
  platforms?: string[];
  scheduledFor?: string | null;
  /** Override the media asset (e.g. a freshly rendered ad image). */
  assetId?: string | null;
}

export interface PublishCreativeResult {
  creative: Creative;
  requestId: string;
  jobId: string | null;
  platforms: AllowedPlatform[];
  warnings: string[];
  postUrls: string[];
  scheduled: boolean;
}

function buildTitle(creative: Creative, platform: AllowedPlatform): string {
  if (platform === "youtube") {
    return sanitizeYouTubeTitle(
      creative.payload.youtube_title?.trim() ||
        creative.payload.hook?.trim() ||
        "Untitled video"
    );
  }
  return sanitizeSocialText(creative.payload.hook?.trim() || "Untitled post").slice(0, 2200);
}

function buildDescription(
  creative: Creative,
  platform: AllowedPlatform,
  trackedUrl: string | null = null
): string {
  const hashtags = (creative.payload.hashtags ?? [])
    .map((tag) => tag.trim())
    .filter(Boolean)
    .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
    .slice(0, platform === "instagram" ? 30 : 12)
    .join(" ");

  if (platform === "youtube") {
    const body = sanitizeSocialText(
      creative.payload.youtube_description?.trim() ||
        creative.payload.caption?.trim() ||
        ""
    );
    return [body, trackedUrl, hashtags].filter(Boolean).join("\n\n");
  }

  const caption = sanitizeSocialText(creative.payload.caption?.trim() || "");
  const cta = creative.payload.cta?.trim()
    ? sanitizeSocialText(creative.payload.cta.trim())
    : "";
  return [caption, cta, trackedUrl, hashtags].filter(Boolean).join("\n\n");
}

/**
 * Picks the media that actually goes out.
 *
 * For video creatives the rendered MP4 is the real deliverable once it exists.
 * Photo creatives use the rendered ad image when available, then fall back to
 * the original upload. An explicit asset override always takes precedence.
 */
async function resolvePublishableAsset(
  creative: Creative,
  explicitAssetId?: string | null,
  platforms: AllowedPlatform[] = []
): Promise<Asset | null> {
  if (explicitAssetId) return getAsset(explicitAssetId);

  const originalId = creative.asset_id;
  const original = originalId ? await getAsset(originalId) : null;
  const renderedVideoId = creative.payload.rendered_video_id;

  // The rendered reel is the actual produced deliverable. Prefer it on every
  // platform once it exists; otherwise a raw uploaded video would bypass the
  // storyboard cuts, narration, music mix and caption overlays at publish time.
  if (typeof renderedVideoId === "string" && renderedVideoId) {
    const reelAsset = await getAsset(renderedVideoId);
    if (reelAsset) return reelAsset;
  }

  if (!original) {
    const renderedId = creative.payload.rendered_asset_id;
    if (typeof renderedId === "string" && renderedId) {
      return getAsset(renderedId);
    }
    return null;
  }

  if (original.kind === "video") return original;

  const renderedId = creative.payload.rendered_asset_id;
  if (typeof renderedId === "string" && renderedId) {
    const rendered = await getAsset(renderedId);
    if (rendered) return rendered;
  }

  return original;
}

function buildTrackedUrl(
  config: PublishingConfig,
  campaign: Campaign,
  platform: AllowedPlatform
): string | null {
  const base = config.utm_base_url?.trim() || campaign.product_url?.trim();
  if (!base) return null;

  const params = new URLSearchParams({
    utm_source: platform,
    utm_medium: "organic",
    utm_campaign: campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  });

  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}${params.toString()}`;
}

/**
 * Publishes a creative with Roam's own backend. Photos and videos go straight
 * to the platform APIs using the encrypted OAuth connection stored in the
 * database. Future posts are handed to Roam's scheduler.
 */
export async function publishCreative(
  creativeId: string,
  options: PublishCreativeOptions = {}
): Promise<PublishCreativeResult> {
  const creative = await getCreative(creativeId);
  if (!creative) throw new Error(`Creative ${creativeId} not found.`);
  if (creative.status !== "approved" && creative.status !== "published") {
    throw new Error(
      "This creative is still a draft. Approve it before publishing."
    );
  }

  const campaign = await getCampaign(creative.campaign_id);
  if (!campaign) throw new Error("Campaign not found for this creative.");

  const config = await getPublishingConfig();
  const platforms = validateAllowedPlatforms(
    options.platforms?.length ? options.platforms : [creative.platform]
  );

  const asset = await resolvePublishableAsset(
    creative,
    options.assetId,
    platforms
  );
  if (!asset) {
    throw new Error(
      "This creative has no media attached. Upload a photo or video first, then generate the ad."
    );
  }
  const assetId = asset.id;

  // Agent drafts ship one deliverable: the finished reel. Never fall back to
  // posting a still or the raw upload when the video is missing.
  if (
    creative.payload.autonomous_generated === true &&
    asset.id !== creative.payload.rendered_video_id &&
    !options.assetId
  ) {
    throw new Error(
      "The final video for this draft has not been rendered, so there is nothing to upload yet. Render the reel first."
    );
  }

  const isVideo = asset.kind === "video";
  const primaryPlatform = platforms[0];
  const title = buildTitle(creative, primaryPlatform);
  const trackedUrl = buildTrackedUrl(config, campaign, primaryPlatform);
  const description = buildDescription(creative, primaryPlatform, trackedUrl);

  // Fail-closed outbound leak scan (never publish leaked keys, tokens, or internal paths).
  const guardWarnings = assertOutboundSafe(
    [
      title,
      description,
      creative.payload.hook,
      creative.payload.caption,
      creative.payload.youtube_title,
      creative.payload.youtube_description,
    ],
    `${primaryPlatform} creative`
  );

  const preflightWarnings: string[] = guardWarnings.map((w) => w.hint);
  for (const targetPlatform of platforms) {
    const validation = validateForPlatform({
      platform: targetPlatform,
      title: buildTitle(creative, targetPlatform),
      description: buildDescription(
        creative,
        targetPlatform,
        buildTrackedUrl(config, campaign, targetPlatform)
      ),
      isVideo,
      hashtags: creative.payload.hashtags ?? [],
      width: asset.width,
      height: asset.height,
    });
    if (!validation.valid) {
      throw new Error(validation.errors[0]);
    }
    preflightWarnings.push(...validation.warnings);
  }

  const scheduledAt = options.scheduledFor
    ? new Date(options.scheduledFor)
    : null;
  if (
    scheduledAt &&
    Number.isFinite(scheduledAt.getTime()) &&
    scheduledAt.getTime() > Date.now() + 60_000
  ) {
    const scheduled = await createScheduledPost({
      creative_id: creative.id,
      platforms,
      asset_id: assetId,
      scheduled_for: scheduledAt.toISOString(),
    });
    const updated = await updateCreative(creative.id, {
      status: "approved",
      payload: {
        ...creative.payload,
        publish_platforms: platforms,
        scheduled_for: scheduledAt.toISOString(),
        scheduled_post_id: scheduled.id,
      },
    });
    return {
      creative: updated,
      requestId: scheduled.id,
      jobId: null,
      platforms,
      warnings: [],
      postUrls: [],
      scheduled: true,
    };
  }

  const media = localAssetPath(asset.storage_path) ?? resolveAssetUrl(asset);

  const result = await publishMedia({
    platforms,
    title,
    description,
    media,
    isVideo,
    mimeType: asset.mime_type,
    ...(config.tiktok_privacy_level
      ? { tiktokPrivacyLevel: config.tiktok_privacy_level }
      : {}),
    tiktokPostMode: config.tiktok_post_mode,
    youtubePrivacyStatus: config.youtube_privacy_status,
    youtubeTags: config.youtube_tags,
    youtubeCategoryId: config.youtube_category_id,
    youtubeNotifySubscribers: config.youtube_notify_subscribers,
    youtubeDefaultLanguage: config.youtube_default_language,
    youtubePlaylistId: config.youtube_playlist_id,
    idempotencyKey: `roam-creative-${creative.id}`,
  });

  const posts: PlatformPostResult[] = result.platforms.map((entry) => ({
    platform: entry.platform,
    post_id: entry.post_id,
    url: entry.url,
    ...(entry.error ? { error: entry.error } : {}),
  }));
  const failures = posts.filter((post) => post.error);
  const succeeded = posts.filter((post) => !post.error);

  if (succeeded.length === 0) {
    const message = failures
      .map((failure) => `${failure.platform}: ${failure.error}`)
      .join("; ");
    await updateCreative(creative.id, {
      status: "failed",
      payload: {
        ...creative.payload,
        publish_platforms: platforms,
        platform_errors: failures,
      },
    });
    throw new Error(message || "Publishing failed on every platform.");
  }

  const postUrl = succeeded.find((post) => post.url)?.url ?? null;
  const primaryPostId =
    succeeded.find((post) => post.post_id)?.post_id ?? result.requestId;

  const updated = await updateCreative(creative.id, {
    status: "published",
    upload_job_id: primaryPostId,
    post_url: postUrl,
    published_at: new Date().toISOString(),
    payload: {
      ...creative.payload,
      publish_platforms: platforms,
      publish_warnings: [...preflightWarnings, ...result.warnings],
      platform_posts: posts,
      platform_errors: failures,
    },
  });

  const combinedWarnings = [...preflightWarnings, ...result.warnings];
  return {
    creative: updated,
    requestId: result.requestId,
    jobId: result.jobId,
    platforms,
    warnings: combinedWarnings,
    postUrls: succeeded
      .map((post) => post.url)
      .filter((url): url is string => Boolean(url)),
    scheduled: false,
  };
}

/**
 * Publishes every scheduled creative whose time has arrived. Called by the
 * Inngest cron and safe to run manually.
 */
export async function publishDueScheduledPosts(limit = 5) {
  const due = await listDueScheduledPosts(new Date().toISOString(), limit);
  const results: Array<{
    id: string;
    creative_id: string;
    status: "published" | "failed" | "retry";
    error?: string;
  }> = [];

  for (const row of due) {
    const attempts = row.attempts + 1;
    await updateScheduledPost(row.id, {
      status: "running",
      attempts,
    });

    try {
      const existing = await getCreative(row.creative_id);
      if (existing?.status === "published") {
        await updateScheduledPost(row.id, {
          status: "published",
          result: {
            skipped: true,
            reason: "Creative was already published.",
          },
        });
        results.push({
          id: row.id,
          creative_id: row.creative_id,
          status: "published",
        });
        continue;
      }

      const result = await publishCreative(row.creative_id, {
        platforms: row.platforms,
        assetId: row.asset_id,
      });
      await updateScheduledPost(row.id, {
        status: "published",
        last_error: null,
        result: {
          request_id: result.requestId,
          post_urls: result.postUrls,
        },
      });
      results.push({
        id: row.id,
        creative_id: row.creative_id,
        status: "published",
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Scheduled publish failed";
      const failed = attempts >= 3;
      await updateScheduledPost(row.id, {
        status: failed ? "failed" : "pending",
        last_error: message,
      });
      results.push({
        id: row.id,
        creative_id: row.creative_id,
        status: failed ? "failed" : "retry",
        error: message,
      });
    }
  }

  return results;
}

export { PLATFORM_META };
