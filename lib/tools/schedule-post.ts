import sharp from "sharp";
import {
  createAsset,
  getExperiment,
  getPublishingConfig,
  saveToolResult,
  updateExperiment,
} from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import type { Experiment, PlatformPostResult } from "@/lib/types";
import {
  PLATFORM_META,
  publishMedia,
  validateAllowedPlatforms,
} from "@/lib/publishing";
import { appBaseUrl } from "@/lib/publishing/config";
import { buildPreviewSvg } from "@/lib/assets/preview";
import {
  localAssetPath,
  resolveAssetUrl,
  storeAssetFile,
} from "@/lib/assets/storage";

/**
 * Returns media the publisher can upload. `generate_image` only renders an SVG
 * preview card, which Instagram/TikTok reject, so it is rasterized to JPEG and
 * persisted as a real asset first.
 */
async function resolveExperimentMedia(
  experiment: Experiment
): Promise<{ media: string; mimeType: string }> {
  const raw = experiment.draft_json?.image_url ?? "";
  const base = appBaseUrl() || "http://localhost:3000";

  if (raw && !raw.startsWith("/api/assets/preview")) {
    return {
      media: raw.startsWith("http") ? raw : `${base}${raw}`,
      mimeType: "image/jpeg",
    };
  }

  const svg = buildPreviewSvg(
    experiment.draft_json?.image_prompt ?? "",
    experiment.draft_json?.hook ?? "Roam"
  );
  const buffer = await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
  const id = crypto.randomUUID();
  const filename = `experiment-${experiment.id}.jpg`;
  const stored = await storeAssetFile({
    id,
    buffer,
    filename,
    mimeType: "image/jpeg",
    kind: "image",
  });
  await createAsset({
    id,
    campaign_id: null,
    kind: "image",
    filename,
    mime_type: "image/jpeg",
    bytes: buffer.length,
    width: null,
    height: null,
    storage_path: stored.storage_path,
    public_url: stored.public_url,
    provider: stored.provider,
  });

  return {
    media: localAssetPath(stored.storage_path) ?? resolveAssetUrl(stored),
    mimeType: "image/jpeg",
  };
}

export const schedulePostTool: Tool = {
  name: "schedule_post",
  description:
    "Publish an APPROVED experiment to Instagram and/or TikTok with Roam's own publishing backend. Rejects any other platform and refuses unapproved experiments. YouTube needs a video, so it is only available from the Studio.",
  schema: {
    type: "object",
    properties: {
      experiment_id: {
        type: "string",
        description: "UUID of the approved experiment",
      },
      platforms: {
        type: "array",
        items: { type: "string", enum: ["instagram", "tiktok"] },
        description: "Only ['instagram', 'tiktok'] allowed",
      },
      scheduled_for: {
        type: "string",
        description:
          "Optional ISO-8601 timestamp. The publisher job only calls this tool when the post is due.",
      },
    },
    required: ["experiment_id"],
  },
  async run(input) {
    const experimentId = String(input.experiment_id ?? "").trim();
    if (!experimentId) return { ok: false, error: "experiment_id is required" };

    const exp = await getExperiment(experimentId);
    if (!exp) {
      return { ok: false, error: `Experiment ${experimentId} not found.` };
    }

    // Human-in-the-loop safety invariant: never publish unapproved experiments
    if (exp.status !== "approved" && exp.status !== "scheduled") {
      return {
        ok: false,
        error: `Blocked: experiment ${experimentId} has status "${exp.status}". Only "approved" experiments can be scheduled or published.`,
      };
    }

    // Idempotency guard: if already published, return the stored post ids.
    if (exp.upload_job_id) {
      return {
        ok: true,
        data: {
          experiment_id: exp.id,
          upload_job_id: exp.upload_job_id,
          publish_results: exp.draft_json?.publish_results ?? [],
          idempotent_replay: true,
          status: exp.status,
        },
      };
    }

    let platforms;
    try {
      platforms = validateAllowedPlatforms(
        input.platforms ?? exp.draft_json?.platforms ?? ["instagram", "tiktok"]
      );
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid platforms",
      };
    }

    if (platforms.some((platform) => PLATFORM_META[platform].media === "video")) {
      return {
        ok: false,
        error:
          "YouTube only accepts video and this experiment only has an image preview. Use the Studio tab (upload a video, generate a creative, then publish) for YouTube.",
      };
    }

    const caption = [
      exp.draft_json?.hook,
      exp.draft_json?.caption,
      ...(exp.draft_json?.hashtags ?? []),
      exp.utm_url ? `Link: ${exp.utm_url}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      const config = await getPublishingConfig();
      const media = await resolveExperimentMedia(exp);
      const result = await publishMedia({
        platforms,
        title: (exp.draft_json?.hook ?? caption).slice(0, 2200),
        description: caption,
        media: media.media,
        isVideo: false,
        mimeType: media.mimeType,
        ...(config.tiktok_privacy_level
          ? { tiktokPrivacyLevel: config.tiktok_privacy_level }
          : {}),
        tiktokPostMode: config.tiktok_post_mode,
        idempotencyKey: `roam-exp-${exp.id}`,
      });

      const publishResults: PlatformPostResult[] = result.platforms.map(
        (entry) => ({
          platform: entry.platform,
          post_id: entry.post_id,
          url: entry.url,
          ...(entry.error ? { error: entry.error } : {}),
        })
      );
      const succeeded = publishResults.filter((entry) => !entry.error);
      if (succeeded.length === 0) {
        const message = publishResults
          .map((entry) => `${entry.platform}: ${entry.error}`)
          .join("; ");
        return {
          ok: false,
          error: message || "Publishing failed on every platform.",
        };
      }

      const savedResult = await saveToolResult("platform_publish", {
        experiment_id: exp.id,
        idempotency_key: `roam-exp-${exp.id}`,
        platforms,
        results: publishResults,
        warnings: result.warnings,
        raw: result.raw,
      });

      const primaryPostId =
        succeeded.find((entry) => entry.post_id)?.post_id ?? null;

      const updated = await updateExperiment(exp.id, {
        status: "published",
        upload_job_id:
          primaryPostId ?? result.requestId ?? `roam-exp-${exp.id}`,
        published_at: new Date().toISOString(),
        draft_json: {
          ...exp.draft_json,
          publish_results: publishResults,
        },
      });

      return {
        ok: true,
        tool_result_id: savedResult.id,
        data: {
          tool_result_id: savedResult.id,
          experiment: updated,
          upload_job_id: updated.upload_job_id,
          idempotency_key: `roam-exp-${exp.id}`,
          platforms: publishResults.map((entry) => ({
            name: entry.platform,
            url: entry.url,
            post_id: entry.post_id,
            error: entry.error,
          })),
          warnings: result.warnings,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error ? err.message : "Publishing to the platform failed",
      };
    }
  },
};

export { PLATFORM_META };
