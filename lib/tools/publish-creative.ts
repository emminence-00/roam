import { getCreative, saveToolResult } from "@/lib/db";
import { publishCreative } from "@/lib/creative/publisher";
import type { Tool } from "@/lib/tools/types";

export const publishCreativeTool: Tool = {
  name: "publish_creative",
  description:
    "Publish an approved creative to TikTok, Instagram or YouTube with Roam's own publishing backend. Photos publish as posts, videos as uploads, and future timestamps go to Roam's scheduler. YouTube requires a video. Returns the post ids and URLs.",
  schema: {
    type: "object",
    properties: {
      creative_id: { type: "string", description: "Creative id to publish" },
      platforms: {
        type: "array",
        items: { type: "string", enum: ["instagram", "tiktok", "youtube"] },
        description: "Target platforms (defaults to the creative's platform)",
      },
      scheduled_for: {
        type: "string",
        description: "Optional ISO-8601 timestamp to schedule instead of publishing now",
      },
    },
    required: ["creative_id"],
  },
  async run(input) {
    const creativeId = String(input.creative_id ?? "").trim();
    if (!creativeId) return { ok: false, error: "creative_id is required" };

    try {
      const creative = await getCreative(creativeId);
      if (!creative) {
        return { ok: false, error: `Creative ${creativeId} not found.` };
      }
      if (creative.status === "published" && creative.upload_job_id) {
        return {
          ok: true,
          data: {
            idempotent_replay: true,
            upload_job_id: creative.upload_job_id,
            post_url: creative.post_url,
          },
        };
      }

      const platforms = Array.isArray(input.platforms)
        ? (input.platforms as string[])
        : undefined;

      const result = await publishCreative(creativeId, {
        ...(platforms ? { platforms } : {}),
        ...(input.scheduled_for
          ? { scheduledFor: String(input.scheduled_for) }
          : {}),
      });

      const saved = await saveToolResult("publish_creative", {
        creative_id: creativeId,
        platforms: result.platforms,
        request_id: result.requestId,
        warnings: result.warnings,
      });

      return {
        ok: true,
        tool_result_id: saved.id,
        data: {
          tool_result_id: saved.id,
          creative_id: creativeId,
          upload_job_id: result.requestId,
          job_id: result.jobId,
          platforms: result.platforms,
          post_urls: result.postUrls,
          warnings: result.warnings,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Publishing failed",
      };
    }
  },
};
