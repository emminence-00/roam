import { inngest } from "@/inngest/client";
import {
  getDailyTokensUsed,
  getSettings,
  listCreatives,
  listCreativeMetrics,
  saveCreativeMetric,
  saveToolResult,
} from "@/lib/db";
import { publishDueScheduledPosts } from "@/lib/creative/publisher";
import { getPostDetails, isAllowedPlatform } from "@/lib/publishing";
import type { Creative, MetricData, MetricWindow } from "@/lib/types";

/**
 * Roam's background work.
 *
 * The canvas is where a person drives the agent. These jobs are what the
 * agent does on its own once ads are live: publish what was scheduled, pull
 * the real numbers, and write the next variant based on what actually
 * performed.
 */

function startOfDay(): number {
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);
  return now.getTime();
}

/** Published creatives that still need a measurement for this window. */
function dueForMeasurement(
  creative: Creative,
  measuredWindows: Set<MetricWindow>,
  ageHours: number
): MetricWindow | null {
  if (ageHours >= 168 && !measuredWindows.has("7d")) return "7d";
  if (ageHours >= 72 && !measuredWindows.has("72h")) return "72h";
  if (ageHours >= 24 && !measuredWindows.has("24h")) return "24h";
  return null;
}

/**
 * Publishes every scheduled creative whose time has arrived.
 */
export async function runPublisherJob() {
  const settings = await getSettings();
  if (settings.kill_switch) {
    return { skipped: true, reason: "Kill switch is active." };
  }

  const results = await publishDueScheduledPosts(5);
  if (results.length === 0) {
    return { skipped: true, reason: "No scheduled creatives are due." };
  }
  return {
    processed: results.length,
    published: results.filter((entry) => entry.status === "published").length,
    failed: results.filter((entry) => entry.status === "failed").length,
    results,
  };
}

/**
 * Pulls live numbers for published creatives and stores them.
 *
 * Only creatives that have aged into a new window are measured, so a post is
 * never counted twice for the same window.
 */
export async function runAnalystJob() {
  const settings = await getSettings();
  if (settings.kill_switch) {
    return { skipped: true, reason: "Kill switch is active." };
  }

  const [creatives, metrics] = await Promise.all([
    listCreatives(),
    listCreativeMetrics(),
  ]);

  const published = creatives.filter(
    (creative) =>
      creative.status === "published" && creative.published_at && creative.upload_job_id
  );

  const measured: Array<{
    creative_id: string;
    platform: string;
    window: MetricWindow;
    views: number;
  }> = [];
  const failures: string[] = [];

  for (const creative of published) {
    const ageHours =
      (Date.now() - new Date(creative.published_at as string).getTime()) / 3600000;
    const windows = new Set(
      metrics.filter((m) => m.creative_id === creative.id).map((m) => m.window)
    );
    const window = dueForMeasurement(creative, windows, ageHours);
    if (!window) continue;
    if (!isAllowedPlatform(creative.platform)) continue;

    try {
      const details = await getPostDetails({
        platform: creative.platform,
        postId: creative.upload_job_id as string,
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

      await saveCreativeMetric({
        creative_id: creative.id,
        platform: creative.platform,
        window,
        data_json: data,
        source: "platform",
        post_id: creative.upload_job_id,
        post_url: details.post_url ?? creative.post_url,
      });

      measured.push({
        creative_id: creative.id,
        platform: creative.platform,
        window,
        views: data.views ?? 0,
      });
    } catch (err) {
      failures.push(
        `${creative.id}: ${err instanceof Error ? err.message : "unknown error"}`
      );
    }
  }

  return {
    measured: measured.length,
    details: measured,
    failures,
  };
}

/**
 * Writes the next variant of a product ad.
 *
 * This is the part that makes Roam an agent rather than a generator: it reads
 * what actually performed and asks for a new angle that beats it. The new
 * creative starts as a draft, so it still needs one approval before it goes
 * live.
 */
export async function runVariantJob(campaignId?: string) {
  const settings = await getSettings();
  if (settings.kill_switch) {
    return { skipped: true, reason: "Kill switch is active." };
  }
  if (settings.autonomy_level === 1) {
    return { skipped: true, reason: "Assist mode is active. Analytics continue, but Roam will not create autonomous drafts." };
  }

  const [allCreatives, dailyTokensUsed] = await Promise.all([
    listCreatives(),
    getDailyTokensUsed(),
  ]);
  if (
    settings.daily_token_budget > 0 &&
    dailyTokensUsed >= settings.daily_token_budget
  ) {
    return {
      skipped: true,
      reason: `Daily token budget reached (${dailyTokensUsed.toLocaleString()} / ${settings.daily_token_budget.toLocaleString()}).`,
    };
  }

  const start = startOfDay();
  const autonomousDraftsToday = allCreatives.filter((creative) =>
    creative.payload.autonomous_generated === true &&
    new Date(creative.created_at).getTime() >= start
  ).length;
  const dailyDraftLimit = settings.autonomy_level === 3 ? 2 : 1;
  if (autonomousDraftsToday >= dailyDraftLimit) {
    return { skipped: true, reason: `Autonomy level ${settings.autonomy_level} daily challenger limit reached (${dailyDraftLimit}).` };
  }

  const publishedToday = allCreatives.filter(
    (creative) =>
      creative.status === "published" &&
      creative.published_at &&
      new Date(creative.published_at).getTime() >= startOfDay()
  ).length;
  if (publishedToday >= settings.daily_post_cap) {
    return { skipped: true, reason: "Daily post cap reached." };
  }

  const { generateNextVariant } = await import("@/lib/creative/agent");
  const result = await generateNextVariant(campaignId);
  await saveToolResult("autonomous_variant", {
    creative_id: result.creative?.id ?? null,
    platform: result.creative?.platform ?? null,
    tokens_used: result.tokensUsed ?? 0,
    run_id: result.runId ?? null,
    reason: result.reason,
  });
  return result;
}

export const publisherJob = inngest.createFunction(
  { id: "roam-publisher", name: "Roam Publisher (10m)" },
  [{ cron: "*/10 * * * *" }, { event: "roam/publisher.trigger" }],
  async ({ step }) =>
    step.run("publish-scheduled-creatives", () => runPublisherJob())
);

export const analystJob = inngest.createFunction(
  { id: "roam-analyst", name: "Roam Analyst (3h)" },
  [{ cron: "0 */3 * * *" }, { event: "roam/analyst.trigger" }],
  async ({ step }) => step.run("measure-published-creatives", () => runAnalystJob())
);

export const variantJob = inngest.createFunction(
  { id: "roam-variant", name: "Roam Variant Writer (Autonomy)" },
  [{ cron: "30 9,15 * * *" }, { event: "roam/variant.trigger" }],
  async ({ event, step }) => {
    const campaignId = (event?.data as { campaign_id?: string } | undefined)
      ?.campaign_id;
    return step.run("write-next-variant", () => runVariantJob(campaignId));
  }
);

export const INNGEST_FUNCTIONS = [publisherJob, analystJob, variantJob];
