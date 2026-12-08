import { NextResponse } from "next/server";
import {
  getCreative,
  listCreativeMetrics,
  saveAccountSnapshot,
  saveCreativeMetric,
  saveToolResult,
} from "@/lib/db";
import { getPostDetails, isAllowedPlatform } from "@/lib/publishing";
import type { MetricData, MetricWindow, PlatformPostResult } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Normalizes provider account stats into Roam's account snapshot shape.
 * Returns null when the provider gave us nothing usable.
 */
function toAccountSnapshot(
  platform: "instagram" | "tiktok" | "youtube",
  stats: Record<string, unknown>
): {
  followers: number | null;
  impressions: number | null;
  reach: number | null;
  profile_views: number | null;
} | null {
  const num = (...keys: string[]): number | null => {
    for (const key of keys) {
      const value = stats[key];
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
        return Number(value);
      }
    }
    return null;
  };

  const followers = num("followers_count", "follower_count", "followers");
  const impressions = num("impressions", "impressions_count", "view_count", "views");
  const reach = num("reach", "reach_count");
  const profileViews = num("profile_views", "profile_view_count");

  if (
    followers === null &&
    impressions === null &&
    reach === null &&
    profileViews === null
  ) {
    return null;
  }

  return { followers, impressions, reach, profile_views: profileViews };
}

/** Pulls the live numbers for a published creative and stores them. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const window = (body.window ?? "24h") as MetricWindow;

    const creative = await getCreative(id);
    if (!creative) {
      return NextResponse.json({ error: "Creative not found" }, { status: 404 });
    }
    if (creative.status !== "published" && !creative.upload_job_id) {
      return NextResponse.json(
        { error: "This creative was never published, so it has no metrics yet." },
        { status: 400 }
      );
    }
    if (!isAllowedPlatform(creative.platform)) {
      return NextResponse.json(
        { error: `Unsupported platform: ${creative.platform}` },
        { status: 400 }
      );
    }

    const published = (creative.payload.platform_posts ?? []) as PlatformPostResult[];
    const match = published.find(
      (entry) => entry.platform === creative.platform && entry.post_id
    );
    const postId =
      match?.post_id ?? creative.upload_job_id ?? null;
    if (!postId) {
      return NextResponse.json(
        {
          error:
            "No platform post id is stored for this creative. Publish it again to refresh the connection.",
        },
        { status: 400 }
      );
    }

    const details = await getPostDetails({
      platform: creative.platform,
      postId,
    });

    const data: MetricData = {
      views: details.metrics.views,
      likes: details.metrics.likes,
      comments: details.metrics.comments,
      shares: details.metrics.shares,
      saves: details.metrics.saves,
      hold_rate: details.metrics.hold_rate,
      utm_clicks: details.metrics.link_clicks,
      manual_sales: 0,
    };

    const saved = await saveCreativeMetric({
      creative_id: id,
      platform: creative.platform,
      window,
      data_json: data,
      source: "platform",
      post_id: postId,
      post_url: details.post_url ?? match?.url ?? creative.post_url,
    });

    const savedTool = await saveToolResult("creative_analytics", {
      creative_id: id,
      window,
      raw: details.raw,
    });

    // Refresh the account-level snapshot so the dashboard shows live numbers.
    let accountSnapshot = null;
    try {
      const { getAccountAnalytics } = await import("@/lib/publishing");
      const stats = await getAccountAnalytics([creative.platform]);
      const normalized = toAccountSnapshot(
        creative.platform,
        stats[creative.platform] ?? {}
      );
      if (normalized) {
        accountSnapshot = await saveAccountSnapshot({
          platform: creative.platform,
          ...normalized,
          captured_at: new Date().toISOString(),
          raw: stats[creative.platform] ?? {},
        });
      }
    } catch {
      // Account stats are a nice-to-have; post metrics are the important part.
    }

    return NextResponse.json({
      metric: saved,
      tool_result_id: savedTool.id,
      post_url: details.post_url ?? match?.url ?? creative.post_url,
      platform_post_id: postId,
      account_snapshot: accountSnapshot,
      extra: details.raw,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch analytics" },
      { status: 500 }
    );
  }
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const metrics = await listCreativeMetrics(id);
  return NextResponse.json({ metrics });
}
