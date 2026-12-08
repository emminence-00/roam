import { saveMetric, saveToolResult } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import type { MetricData, MetricWindow } from "@/lib/types";
import { createUploadPostClient, getUploadPostProfile } from "@/lib/upload-post";

export const getAnalyticsTool: Tool = {
  name: "get_analytics",
  description:
    "Pull post analytics from Upload-Post for a published experiment at 24h, 72h, or 7d and save metrics with source 'upload_post'.",
  schema: {
    type: "object",
    properties: {
      experiment_id: { type: "string" },
      upload_job_id: { type: "string" },
      window: { type: "string", enum: ["24h", "72h", "7d"] },
      utm_clicks: { type: "number" },
      manual_sales: { type: "number" },
    },
    required: ["experiment_id", "window"],
  },
  async run(input) {
    const experimentId = String(input.experiment_id ?? "").trim();
    const uploadJobId = input.upload_job_id ? String(input.upload_job_id).trim() : "";
    const window = String(input.window ?? "24h") as MetricWindow;
    const utmClicks = Number(input.utm_clicks ?? 0);
    const manualSales = Number(input.manual_sales ?? 0);

    if (!experimentId) return { ok: false, error: "experiment_id is required" };
    if (!["24h", "72h", "7d"].includes(window)) {
      return { ok: false, error: "window must be 24h, 72h, or 7d" };
    }

    try {
      const client = createUploadPostClient();
      const profile = getUploadPostProfile();

      const raw = uploadJobId
        ? await client.getPostAnalytics(uploadJobId)
        : await client.getAnalytics(profile, { platforms: ["instagram", "tiktok"] });

      const rawObj = raw as unknown as Record<string, unknown>;
      const savedTool = await saveToolResult("upload_post_analytics", {
        experiment_id: experimentId,
        upload_job_id: uploadJobId,
        window,
        raw: rawObj,
      });

      // Extract normalized counters across TikTok / Instagram shapes
      const platformsMap = (rawObj.platforms ?? {}) as Record<
        string,
        { post_metrics?: Record<string, unknown> }
      >;
      const firstMetrics = Object.values(platformsMap)[0]?.post_metrics ?? rawObj;

      const dataJson: MetricData = {
        views: Number(firstMetrics.views ?? firstMetrics.impressions ?? firstMetrics.reach ?? 0),
        likes: Number(firstMetrics.likes ?? 0),
        comments: Number(firstMetrics.comments ?? 0),
        shares: Number(firstMetrics.shares ?? 0),
        saves: Number(firstMetrics.saves ?? 0),
        hold_rate: Number(
          firstMetrics.full_video_watched_rate ??
            firstMetrics.hold_rate ??
            (typeof firstMetrics.reels_skip_rate === "number"
              ? Math.max(0, 1 - firstMetrics.reels_skip_rate / 100)
              : 0)
        ),
        utm_clicks: utmClicks,
        manual_sales: manualSales,
      };

      const metric = await saveMetric({
        experiment_id: experimentId,
        window,
        data_json: dataJson,
        source: "upload_post",
      });

      return {
        ok: true,
        tool_result_id: savedTool.id,
        data: { tool_result_id: savedTool.id, metric },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Upload-Post analytics fetch failed",
      };
    }
  },
};
