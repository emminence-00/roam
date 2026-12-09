import { NextResponse } from "next/server";
import {
  getSettings,
  listCampaigns,
  listCreativeMetrics,
  listCreatives,
  listToolResults,
} from "@/lib/db";
import { resolveModelConfig } from "@/lib/llm/config";
import { getStoreInfo } from "@/lib/store";
import type { MetricData, SocialPlatform } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * The agent's workspace state.
 *
 * One request so the home screen paints from a single round trip. It reports
 * what the agent is running on, what it has done, and what it will do on its
 * own next.
 */

/** The background jobs the agent runs without being asked. */
const BACKGROUND_JOBS = [
  {
    id: "publisher",
    name: "Publisher",
    detail: "Posts approved ads whose schedule is due.",
    cadence: "every 10 min",
  },
  {
    id: "analyst",
    name: "Analyst",
    detail: "Pulls real views, likes, comments and shares per window.",
    cadence: "every 3 hours",
  },
  {
    id: "variant",
    name: "Variant writer",
    detail: "Reads the numbers and writes the next ad to beat them.",
    cadence: "daily at 09:30",
  },
];

function summarizeActivity(source: string, payload: Record<string, unknown>) {
  switch (source) {
    case "canvas_pipeline": {
      const creatives = Array.isArray(payload.creative_ids)
        ? payload.creative_ids.length
        : 0;
      const platforms = Array.isArray(payload.platforms)
        ? (payload.platforms as SocialPlatform[]).join(", ")
        : "";
      return `${creatives} ad${creatives === 1 ? "" : "s"} written for ${platforms}`;
    }
    case "create_ad_creative":
      return "Ad creative created";
    case "publish_creative":
      return `Published to ${String(payload.platform ?? "platform")}`;
    case "creative_analytics":
      return `Metrics pulled for ${String(payload.platform ?? "platform")}`;
    default:
      return source.replace(/_/g, " ");
  }
}

export async function GET() {
  try {
    const [
      storeInfo,
      settings,
      campaigns,
      creatives,
      metrics,
      activity,
      model,
    ] = await Promise.all([
      getStoreInfo(),
      getSettings(),
      listCampaigns(),
      listCreatives(),
      listCreativeMetrics(),
      listToolResults(20),
      resolveModelConfig(),
    ]);

    const campaignNames = new Map(campaigns.map((c) => [c.id, c.product_name]));

    // One measurement per creative: the newest window wins.
    const latestViews = new Map<string, number>();
    const newestAt = new Map<string, number>();
    for (const metric of metrics) {
      const at = new Date(metric.created_at).getTime();
      if ((newestAt.get(metric.creative_id) ?? 0) > at) continue;
      newestAt.set(metric.creative_id, at);
      latestViews.set(
        metric.creative_id,
        Number((metric.data_json as MetricData | undefined)?.views ?? 0)
      );
    }

    const published = creatives.filter((c) => c.status === "published");

    const recentCreatives = [...creatives]
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )
      .slice(0, 12)
      .map((creative) => ({
        id: creative.id,
        platform: creative.platform,
        status: creative.status,
        hook: creative.payload.hook,
        variant: creative.variant,
        campaign_id: creative.campaign_id,
        campaign_name: campaignNames.get(creative.campaign_id) ?? null,
        rendered_url: (creative.payload.rendered_url as string | undefined) ?? null,
        rendered_format:
          (creative.payload.rendered_format as string | undefined) ?? null,
        post_url: creative.post_url,
        created_at: creative.created_at,
        views: latestViews.get(creative.id) ?? 0,
      }));

    // Products, with their newest ad as the cover.
    const coverByCampaign = new Map<string, (typeof recentCreatives)[number]>();
    for (const creative of recentCreatives) {
      if (!coverByCampaign.has(creative.campaign_id)) {
        coverByCampaign.set(creative.campaign_id, creative);
      }
    }

    const products = campaigns
      .map((campaign) => {
        const own = creatives.filter((c) => c.campaign_id === campaign.id);
        const cover = coverByCampaign.get(campaign.id) ?? null;
        return {
          id: campaign.id,
          name: campaign.product_name,
          audience: campaign.audience,
          offer: campaign.offer,
          created_at: campaign.created_at,
          creatives: own.length,
          live: own.filter((c) => c.status === "published").length,
          cover_url: cover?.rendered_url ?? null,
          cover_hook: cover?.hook ?? null,
        };
      })
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )
      .slice(0, 6);

    const cronConfigured = Boolean(
      process.env.INNGEST_EVENT_KEY || process.env.INNGEST_SIGNING_KEY
    );

    return NextResponse.json({
      store: storeInfo,
      model: {
        provider: model.provider,
        copy_model: model.agent_model,
        json_model: model.json_model,
        vision_model: model.vision_model,
        max_tokens: model.max_tokens,
        source: model.source,
      },
      autonomy: {
        kill_switch: Boolean(settings.kill_switch),
        daily_post_cap: settings.daily_post_cap,
        daily_token_budget: settings.daily_token_budget,
        cron_configured: cronConfigured,
        jobs: BACKGROUND_JOBS.map((job) => ({
          ...job,
          enabled: cronConfigured && !settings.kill_switch,
        })),
      },
      totals: {
        campaigns: campaigns.length,
        creatives: creatives.length,
        draft_creatives: creatives.filter((c) => c.status === "draft").length,
        approved_creatives: creatives.filter((c) => c.status === "approved").length,
        published_creatives: published.length,
        measured_creatives: latestViews.size,
        views: Array.from(latestViews.values()).reduce((a, b) => a + b, 0),
      },
      activity: activity.slice(0, 12).map((row) => ({
        id: row.id,
        source: row.source,
        summary: summarizeActivity(row.source, row.payload ?? {}),
        created_at: row.created_at,
      })),
      products,
      recent_creatives: recentCreatives,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load workspace" },
      { status: 500 }
    );
  }
}
