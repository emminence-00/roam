import {
  getAsset,
  getSettings,
  listCampaigns,
  listCreativeMetrics,
  listCreatives,
  updateCreative,
} from "@/lib/db";
import { analyzeAsset, generateCreatives } from "@/lib/creative/engine";
import { brandBrief } from "@/lib/creative/brand";
import { formatForPlatform, renderCreativeAd } from "@/lib/creative/render";
import { renderCreativeReel } from "@/lib/creative/video";
import { buildAttributionReport } from "@/lib/creative/scoring";
import type { CopyFramework, Creative, SocialPlatform } from "@/lib/types";

export interface VariantJobResult {
  creative: Creative | null;
  reason: string;
}

const FRAMEWORKS: CopyFramework[] = ["PAS", "AIDA", "BAB", "FAB", "SLAY"];

/**
 * Picks the platform worth iterating on: prefer the platform with the most
 * measured traction, or fall back to the platform with the most live posts.
 */
function chooseTargetPlatform(
  creatives: Creative[],
  report: ReturnType<typeof buildAttributionReport>
): SocialPlatform {
  if (report.scores.length > 0) {
    const ranked = [...report.scores].sort(
      (a, b) => b.engagements - a.engagements || b.views - a.views
    );
    return ranked[0].platform as SocialPlatform;
  }

  const published = creatives.filter((c) => c.status === "published");
  if (published.length === 0) return "instagram";

  const counts = new Map<string, number>();
  for (const creative of published) {
    counts.set(creative.platform, (counts.get(creative.platform) ?? 0) + 1);
  }

  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0] as SocialPlatform;
}

function chooseChallengerFramework(creatives: Creative[]): CopyFramework {
  const used = new Set(
    creatives.map((c) => String(c.payload.framework ?? "").toUpperCase())
  );
  return FRAMEWORKS.find((fw) => !used.has(fw)) ?? "SLAY";
}

/**
 * Turns measured performance + attribution into a diagnostic brief the copy
 * model can act on without repeating hooks or frameworks.
 */
function buildPerformanceBrief(
  creatives: Creative[],
  report: ReturnType<typeof buildAttributionReport>,
  nextFramework: CopyFramework
): string {
  if (report.scores.length === 0) {
    return [
      "No post has been measured yet.",
      `Write a fresh challenger using the ${nextFramework} framework and a concrete, unrepeated hook.`,
    ].join(" ");
  }

  const lines = report.scores.map((s) =>
    [
      `platform=${s.platform}`,
      `framework=${s.framework ?? "unknown"}`,
      `style=${s.visualStyle ?? "unknown"}`,
      `hook="${s.hook}"`,
      `views=${s.views}`,
      `likes=${s.likes}`,
      `comments=${s.comments}`,
      `shares=${s.shares}`,
      `saves=${s.saves}`,
      `eng_rate=${(s.engagementRate * 100).toFixed(1)}%`,
      `diagnosis="${s.diagnosis}"`,
    ].join(" | ")
  );

  const existingHooks = creatives
    .map((c) => c.payload.hook)
    .filter(Boolean)
    .slice(0, 8);

  return [
    "Measured performance from live platform APIs:",
    ...lines,
    "",
    `Attribution summary: ${report.nextHypothesis.summary}`,
    `Write ONE new challenger ad using the ${nextFramework} framework to beat these numbers.`,
    "Address the diagnosed weak spot directly (e.g. stronger 0-2s pattern break if reach is low; sharper bookmark/comment prompt if saves/shares are 0).",
    existingHooks.length > 0
      ? `Do NOT repeat any existing hook: ${existingHooks.join(" / ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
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

  // Roam is a general organic agent, not a single-product toy. Without an
  // explicit campaign, work on the product that went longest without a new
  // ad, so the autonomous loop rotates through every product instead of
  // always iterating the first one.
  let campaign: (typeof campaigns)[number] | undefined;
  if (campaignId) {
    campaign = campaigns.find((c) => c.id === campaignId);
  } else {
    const allCreatives = await listCreatives();
    const lastWorked = new Map<string, number>();
    for (const creative of allCreatives) {
      const at = new Date(creative.created_at).getTime();
      lastWorked.set(
        creative.campaign_id,
        Math.max(lastWorked.get(creative.campaign_id) ?? 0, at)
      );
    }
    campaign = [...campaigns].sort(
      (a, b) =>
        (lastWorked.get(a.id) ?? 0) - (lastWorked.get(b.id) ?? 0) ||
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    )[0];
  }
  if (!campaign) {
    return { creative: null, reason: "Campaign not found." };
  }

  const existing = await listCreatives(campaign.id);
  const metrics = await listCreativeMetrics();
  const report = buildAttributionReport(existing, metrics);
  const platform = chooseTargetPlatform(existing, report);
  const nextFramework = chooseChallengerFramework(existing);

  const sourceAssetId =
    existing.find((c) => c.asset_id)?.asset_id ?? null;
  const productAsset = sourceAssetId ? await getAsset(sourceAssetId) : null;

  const vision = await analyzeAsset(productAsset);
  const brief = buildPerformanceBrief(existing, report, nextFramework);
  const settings = await getSettings();

  const { creatives } = await generateCreatives({
    campaign,
    asset: productAsset,
    platforms: [platform],
    variantsPerPlatform: 1,
    extraNotes: brief,
    vision,
    lockedStyle:
      (report.topStyle?.key as Creative["payload"]["visual_style"]) ??
      vision?.suggested_style,
    // The autonomous loop must sound like the same account as manual runs.
    brandContext: brandBrief(settings.brand_profile),
    brand: settings.brand_profile,
  });

  const created = creatives[0];
  if (!created) {
    return { creative: null, reason: "The model returned no variant." };
  }

  let rendered = await renderCreativeAd(
    created,
    campaign,
    productAsset,
    formatForPlatform(created.platform),
    created.payload.visual_style
  );

  // Autonomous posts are organic-first, so the challenger ships as a reel too.
  try {
    const reel = await renderCreativeReel(rendered, campaign, productAsset, {
      format: rendered.platform === "youtube" ? "landscape" : "story",
      style: rendered.payload.visual_style,
    });
    rendered = reel.creative;
  } catch {
    // Keep the still image usable if ffmpeg is unavailable.
  }

  // Keep the vision notes & framework attribution on the draft so the canvas explains the angle.
  const withNotes = await updateCreative(rendered.id, {
    payload: {
      ...rendered.payload,
      framework: rendered.payload.framework ?? nextFramework,
      ...(vision ? { vision_notes: JSON.stringify(vision) } : {}),
    },
  });

  return {
    creative: withNotes,
    reason: `New ${platform} (${nextFramework}) variant written from measured performance.`,
  };
}
