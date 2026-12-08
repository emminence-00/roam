import { getExperiment, saveMetric, saveToolResult } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import type { MetricData, MetricWindow } from "@/lib/types";
import {
  getPostDetails,
  validateAllowedPlatforms,
  type AllowedPlatform,
} from "@/lib/publishing";

interface PublishTarget {
  platform: AllowedPlatform;
  postId: string;
}

function targetsFor(
  experiment: Awaited<ReturnType<typeof getExperiment>>,
  uploadJobId: string
): PublishTarget[] {
  if (!experiment) return [];

  const published = experiment.draft_json?.publish_results ?? [];
  const fromResults: PublishTarget[] = published
    .filter((entry) => entry.post_id && !entry.error)
    .map((entry) => ({
      platform: entry.platform,
      postId: String(entry.post_id),
    }));

  if (fromResults.length > 0) return fromResults;

  if (!uploadJobId) return [];
  let platforms: AllowedPlatform[];
  try {
    platforms = validateAllowedPlatforms(
      experiment.draft_json?.platforms ?? ["instagram", "tiktok"]
    );
  } catch {
    platforms = ["instagram"];
  }
  return platforms.map((platform) => ({ platform, postId: uploadJobId }));
}

export const getAnalyticsTool: Tool = {
  name: "get_analytics",
  description:
    "Pull post analytics straight from Instagram/TikTok/YouTube for a published experiment at 24h, 72h, or 7d and save metrics with source 'platform'.",
  schema: {
    type: "object",
    properties: {
      experiment_id: { type: "string" },
      upload_job_id: {
        type: "string",
        description:
          "Optional platform post id fallback when the experiment has no stored publish results.",
      },
      window: { type: "string", enum: ["24h", "72h", "7d"] },
      utm_clicks: { type: "number" },
      manual_sales: { type: "number" },
    },
    required: ["experiment_id", "window"],
  },
  async run(input) {
    const experimentId = String(input.experiment_id ?? "").trim();
    const uploadJobId = input.upload_job_id
      ? String(input.upload_job_id).trim()
      : "";
    const window = String(input.window ?? "24h") as MetricWindow;
    const utmClicks = Number(input.utm_clicks ?? 0);
    const manualSales = Number(input.manual_sales ?? 0);

    if (!experimentId) return { ok: false, error: "experiment_id is required" };
    if (!["24h", "72h", "7d"].includes(window)) {
      return { ok: false, error: "window must be 24h, 72h, or 7d" };
    }

    try {
      const experiment = await getExperiment(experimentId);
      if (!experiment) {
        return { ok: false, error: `Experiment ${experimentId} not found.` };
      }

      const targets = targetsFor(
        experiment,
        uploadJobId || experiment.upload_job_id || ""
      );
      if (targets.length === 0) {
        return {
          ok: false,
          error:
            "No platform post id is stored for this experiment. Publish it first with schedule_post.",
        };
      }

      const results = await Promise.allSettled(
        targets.map((target) =>
          getPostDetails({ platform: target.platform, postId: target.postId })
        )
      );

      const data: MetricData = {
        views: 0,
        likes: 0,
        comments: 0,
        shares: 0,
        saves: 0,
        hold_rate: 0,
        utm_clicks: utmClicks,
        manual_sales: manualSales,
      };
      const raw: Record<string, unknown> = {};
      const errors: Array<{ platform: string; error: string }> = [];
      let holdRateSum = 0;
      let holdRateCount = 0;

      for (const [index, result] of results.entries()) {
        const target = targets[index];
        if (result.status === "rejected") {
          errors.push({
            platform: target.platform,
            error:
              result.reason instanceof Error
                ? result.reason.message
                : "Analytics fetch failed",
          });
          continue;
        }
        const details = result.value;
        data.views += details.metrics.views;
        data.likes += details.metrics.likes;
        data.comments += details.metrics.comments;
        data.shares += details.metrics.shares;
        data.saves += details.metrics.saves;
        if (details.metrics.hold_rate > 0) {
          holdRateSum += details.metrics.hold_rate;
          holdRateCount += 1;
        }
        raw[target.platform] = {
          post_id: target.postId,
          url: details.post_url,
          metrics: details.metrics,
          raw: details.raw,
        };
      }

      if (Object.keys(raw).length === 0) {
        return {
          ok: false,
          error: errors
            .map((entry) => `${entry.platform}: ${entry.error}`)
            .join("; "),
        };
      }
      data.hold_rate = holdRateCount > 0 ? holdRateSum / holdRateCount : 0;

      const savedTool = await saveToolResult("platform_analytics", {
        experiment_id: experimentId,
        window,
        results: raw,
        errors,
      });

      const metric = await saveMetric({
        experiment_id: experimentId,
        window,
        data_json: data,
        source: "platform",
      });

      return {
        ok: true,
        tool_result_id: savedTool.id,
        data: {
          tool_result_id: savedTool.id,
          metric,
          data_json: data,
          errors,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error ? err.message : "Platform analytics fetch failed",
      };
    }
  },
};
