import {
  getAsset,
  listCampaigns,
  listCreativeMetrics,
  listCreatives,
  updateCreative,
} from "@/lib/db";
import { analyzeAsset, generateCreatives } from "@/lib/creative/engine";
import { formatForPlatform, renderCreativeAd } from "@/lib/creative/render";
import type { Creative, SocialPlatform } from "@/lib/types";

export interface VariantJobResult {
  creative: Creative | null;
  reason: string;
}

/**
 * Picks the platform worth iterating on.
 *
 * The rule is simple: keep the platform that produced views, and if nothing
 * has been measured yet, pick the platform with the most live posts.
 */
function chooseTargetPlatform(creatives: Creative[]): SocialPlatform {
  const published = creatives.filter((c) => c.status === "published");
  if (published.length === 0) return "instagram";

  const counts = new Map<string, number>();
  for (const creative of published) {
    counts.set(creative.platform, (counts.get(creative.platform) ?? 0) + 1);
  }

  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0] as SocialPlatform;
}

/**
 * Turns measured performance into a brief the copy model can act on.
 *
 * This is the learning loop: Roam looks at the numbers the platform actually
 * returned and asks for a new angle that addresses the weak spot, instead of
 * writing the same thing again.
 */
function buildPerformanceBrief(
  creatives: Creative[],
  metrics: Array<{ creative_id: string; data_json: unknown }>
): string {
  if (metrics.length === 0) {
    return "No post has been measured yet. Write a fresh opening angle and keep it concrete.";
  }

  const lines: string[] = [];
  for (const creative of creatives) {
    const row = metrics.find((m) => m.creative_id === creative.id);
    if (!row) continue;
    const data = row.data_json as Record<string, number | undefined>;    lines.push(
      [
        `platform: ${creative.platform}`,
        `hook: ${creative.payload.hook}`,
        `views: ${data.views ?? 0}`,
        `likes: ${data.likes ?? 0}`,
        `comments: ${data.comments ?? 0}`,
        `shares: ${data.shares ?? 0}`,
      ].join(" | ")
    );
  }

  return [
    "These posts are already live, with the numbers the platform returned:",
    ...lines,
    "",
    "Write a NEW ad that beats these numbers. Find the weak spot (the hook that did not land, the caption that got no comments, the format that got no shares) and write an angle that fixes it.",
    "Do not repeat a hook that already exists.",
  ].join("\n");
}

/**
 * Writes the next variant of a product ad and renders it.
 *
 * The result is a draft: it waits in the agent canvas for one approval, the
 * same as anything a person asked for.
 */
export async function generateNextVariant(
  campaignId?: string
): Promise<VariantJobResult> {
  const campaigns = await listCampaigns();
  if (campaigns.length === 0) {
    return { creative: null, reason: "No campaigns yet." };
  }

  const campaign = campaignId
    ? campaigns.find((c) => c.id === campaignId)
    : campaigns[0];
  if (!campaign) {
    return { creative: null, reason: "Campaign not found." };
  }

  const existing = await listCreatives(campaign.id);
  const metrics = await listCreativeMetrics();
  const platform = chooseTargetPlatform(existing);

  const sourceAssetId =
    existing.find((c) => c.asset_id)?.asset_id ?? null;
  const productAsset = sourceAssetId ? await getAsset(sourceAssetId) : null;

  const vision = await analyzeAsset(productAsset);
  const brief = buildPerformanceBrief(existing, metrics);

  const { creatives } = await generateCreatives({
    campaign,
    asset: productAsset,
    platforms: [platform],
    variantsPerPlatform: 1,
    extraNotes: brief,
  });

  const created = creatives[0];
  if (!created) {
    return { creative: null, reason: "The model returned no variant." };
  }

  const rendered = await renderCreativeAd(
    created,
    campaign,
    productAsset,
    formatForPlatform(created.platform)
  );

  // Keep the vision notes on the draft so the canvas can explain the angle.
  const withVision = vision
    ? await updateCreative(rendered.id, {
        payload: {
          ...rendered.payload,
          vision_notes: JSON.stringify(vision),
        },
      })
    : rendered;

  return {
    creative: withVision,
    reason: `New ${platform} variant written from measured performance.`,
  };
}
