import { NextResponse } from "next/server";
import {
  getDailyTokensUsed,
  getSettings,
  listAccountSnapshots,
  listAssets,
  listCampaigns,
  listCreativeMetrics,
  listCreatives,
  listScheduledPosts,
} from "@/lib/db";
import { getStoreInfo } from "@/lib/store";
import type { MetricData } from "@/lib/types";
import { getProviderStatus } from "@/lib/llm/config";
import { isPublishingConfigured } from "@/lib/publishing";
import { buildAttributionReport } from "@/lib/creative/scoring";

export const dynamic = "force-dynamic";

function sum(rows: Array<{ data_json?: MetricData }>, key: string) {
  return rows.reduce(
    (total, row) => total + Number((row.data_json as Record<string, number> | undefined)?.[key] ?? 0),
    0
  );
}

/**
 * Keeps only the newest measurement per creative.
 *
 * Roam stores one row per window (24h / 72h / 7d). Summing every row would
 * count the same post three times, so totals use the latest window only.
 */
function latestPerCreative<T extends { creative_id: string; created_at: string }>(
  rows: T[]
): T[] {
  const newest = new Map<string, T>();
  for (const row of rows) {
    const current = newest.get(row.creative_id);
    if (
      !current ||
      new Date(row.created_at).getTime() > new Date(current.created_at).getTime()
    ) {
      newest.set(row.creative_id, row);
    }
  }
  return Array.from(newest.values());
}

/**
 * Everything the dashboard shows, computed from real rows (no mock numbers).
 */
export async function GET() {
  try {
    const [
      storeInfo,
      settings,
      campaigns,
      assets,
      creatives,
      creativeMetrics,
      snapshots,
      scheduledPosts,
      dailyTokensUsed,
    ] = await Promise.all([
      getStoreInfo(),
      getSettings(),
      listCampaigns(),
      listAssets(),
      listCreatives(),
      listCreativeMetrics(),
      listAccountSnapshots(),
      listScheduledPosts(),
      getDailyTokensUsed(),
    ]);

    const published = creatives.filter((c) => c.status === "published");
    // One row per creative: the most recent measurement window.
    const latestMetrics = latestPerCreative(creativeMetrics);
    const views = sum(latestMetrics, "views");
    const likes = sum(latestMetrics, "likes");
    const comments = sum(latestMetrics, "comments");
    const shares = sum(latestMetrics, "shares");
    const saves = sum(latestMetrics, "saves");
    const engagements = likes + comments + shares + saves;

    const byPlatform = new Map<
      string,
      { platform: string; creatives: number; published: number; views: number; engagements: number }
    >();
    for (const creative of creatives) {
      const key = creative.platform;
      const entry = byPlatform.get(key) ?? {
        platform: key,
        creatives: 0,
        published: 0,
        views: 0,
        engagements: 0,
      };
      entry.creatives += 1;
      if (creative.status === "published") entry.published += 1;
      byPlatform.set(key, entry);
    }
    for (const metric of latestMetrics) {
      const entry = byPlatform.get(metric.platform);
      if (!entry) continue;
      entry.views += Number(metric.data_json?.views ?? 0);
      entry.engagements +=
        Number(metric.data_json?.likes ?? 0) +
        Number(metric.data_json?.comments ?? 0) +
        Number(metric.data_json?.shares ?? 0) +
        Number(metric.data_json?.saves ?? 0);
    }

    const topCreatives = [...published]
      .map((creative) => {
        const rows = latestPerCreative(
          creativeMetrics.filter((m) => m.creative_id === creative.id)
        );
        const latest = rows[0];
        return {
          id: creative.id,
          platform: creative.platform,
          hook: creative.payload.hook,
          campaign_id: creative.campaign_id,
          published_at: creative.published_at,
          post_url: creative.post_url,
          views: Number(latest?.data_json?.views ?? 0),
          likes: Number(latest?.data_json?.likes ?? 0),
          comments: Number(latest?.data_json?.comments ?? 0),
          shares: Number(latest?.data_json?.shares ?? 0),
        };
      })
      .sort((a, b) => b.views - a.views)
      .slice(0, 8);

    const failedCreatives = creatives.filter(
      (creative) => creative.status === "failed"
    ).length;

    const attribution = buildAttributionReport(creatives, creativeMetrics);

    return NextResponse.json({
      store: storeInfo,
      llm_providers: getProviderStatus(),
      publishing_configured: await isPublishingConfigured(),
      totals: {
        campaigns: campaigns.length,
        assets: assets.length,
        creatives: creatives.length,
        draft_creatives: creatives.filter((c) => c.status === "draft").length,
        approved_creatives: creatives.filter((c) => c.status === "approved").length,
        published_creatives: published.length,
        failed_creatives: failedCreatives,
        daily_tokens_used: dailyTokensUsed,
        views,
        likes,
        comments,
        shares,
        saves,
        engagement_rate: views > 0 ? engagements / views : 0,
        measured_creatives: new Set(creativeMetrics.map((m) => m.creative_id)).size,
      },
      by_platform: Array.from(byPlatform.values()),
      top_creatives: topCreatives,
      account_snapshots: snapshots.slice(0, 6),
      scheduled_posts: scheduledPosts.slice(0, 12),
      autonomy: {
        kill_switch: Boolean(settings.kill_switch),
        daily_post_cap: settings.daily_post_cap,
        daily_token_budget: settings.daily_token_budget,
        cron_configured: Boolean(
          process.env.INNGEST_EVENT_KEY || process.env.INNGEST_SIGNING_KEY
        ),
      },
      attribution,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to build dashboard" },
      { status: 500 }
    );
  }
}
