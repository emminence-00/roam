import {
  getAsset,
  getSettings,
  listCampaigns,
  listCreativeMetrics,
  listCreatives,
  listPlatformConnections,
  updateCreative,
} from "@/lib/db";
import { analyzeAsset, generateCreatives } from "@/lib/creative/engine";
import { brandBrief } from "@/lib/creative/brand";
import { formatForPlatform, renderCreativeAd } from "@/lib/creative/render";
import { renderCreativeReel } from "@/lib/creative/video";
import { buildAttributionReport } from "@/lib/creative/scoring";
import { researchTrendSignals } from "@/lib/intelligence/trends";
import type { CopyFramework, Creative, CreativeFormat, SocialPlatform } from "@/lib/types";

export interface VariantJobResult {
  creative: Creative | null;
  reason: string;
}

const FRAMEWORKS: CopyFramework[] = ["PAS", "AIDA", "BAB", "FAB", "SLAY"];
const CREATIVE_FORMATS: CreativeFormat[] = [
  "ugc", "product_demo", "direct_response", "educational",
  "founder_story", "social_proof", "trend_remix",
];

/**
 * Picks the platform worth iterating on: prefer the platform with the most
 * measured traction, or fall back to the platform with the most live posts.
 */
function chooseTargetPlatform(
  creatives: Creative[],
  report: ReturnType<typeof buildAttributionReport>,
  connectedPlatforms: SocialPlatform[]
): SocialPlatform | null {
  const platforms = connectedPlatforms.filter((platform) =>
    ["instagram", "tiktok", "youtube"].includes(platform)
  );
  if (platforms.length === 0) return null;
  const measured = report.scores.filter((score) => platforms.includes(score.platform as SocialPlatform) && score.views >= 100);
  if (measured.length > 0) {
    const grouped = new Map<SocialPlatform, { views: number; engagements: number; clicks: number; sales: number }>();
    for (const score of measured) {
      const platform = score.platform as SocialPlatform;
      const current = grouped.get(platform) ?? { views: 0, engagements: 0, clicks: 0, sales: 0 };
      current.views += score.views;
      current.engagements += score.engagements;
      current.clicks += score.clicks;
      current.sales += score.sales;
      grouped.set(platform, current);
    }
    // Compare normalized engagement and business-action rates. The priors
    // dampen tiny samples instead of rewarding raw volume or one lucky click.
    const ranked = [...grouped.entries()].map(([platform, row]) => ({
      platform,
      score:
        0.55 * ((row.engagements + 10) / (row.views + 500)) +
        0.30 * ((row.clicks + 2) / (row.views + 500)) +
        0.15 * ((row.sales + 0.5) / (row.views + 500)),
      views: row.views,
    })).sort((a, b) => b.score - a.score || b.views - a.views);
    if (ranked[0]) return ranked[0].platform;
  }

  // No reliable measurements yet: explore the least-tested connected target
  // rather than repeatedly generating for whichever platform has more drafts.
  const counts = new Map<SocialPlatform, number>(platforms.map((platform) => [platform, 0]));
  for (const creative of creatives.filter((item) => item.status === "published")) {
    counts.set(creative.platform, (counts.get(creative.platform) ?? 0) + 1);
  }
  return platforms.sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0))[0];
}

function chooseChallengerFormat(
  creatives: Creative[],
  report: ReturnType<typeof buildAttributionReport>
): CreativeFormat {
  const published = creatives.filter((creative) => creative.status === "published");
  const counts = new Map<CreativeFormat, number>(CREATIVE_FORMATS.map((format) => [format, 0]));
  for (const creative of published) {
    const format = creative.payload.creative_format as CreativeFormat | undefined;
    if (format && counts.has(format)) counts.set(format, (counts.get(format) ?? 0) + 1);
  }
  const leastTested = [...CREATIVE_FORMATS].sort((a, b) =>
    (counts.get(a) ?? 0) - (counts.get(b) ?? 0)
  )[0];
  // Explore each treatment at least twice before exploiting the best measured
  // format. This avoids declaring a winner from a single lucky post.
  if ((counts.get(leastTested) ?? 0) < 2) return leastTested;
  const winner = report.topFormat?.key as CreativeFormat | undefined;
  return report.topFormat && report.topFormat.creatives >= 2 && winner && CREATIVE_FORMATS.includes(winner)
    ? winner
    : leastTested;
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
      `format=${s.creativeFormat ?? "unknown"}`,
      `hook="${s.hook}"`,
      `views=${s.views}`,
      `likes=${s.likes}`,
      `comments=${s.comments}`,
      `shares=${s.shares}`,
      `saves=${s.saves}`,
      `eng_rate=${(s.engagementRate * 100).toFixed(1)}%`,
      `hold_rate=${s.holdRate}`,
      `link_clicks=${s.clicks}`,
      `manual_sales=${s.sales}`,
      `click_rate=${(s.clickRate * 100).toFixed(2)}%`,
      `sale_rate=${(s.saleRate * 100).toFixed(2)}%`,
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
  const connections = await listPlatformConnections();
  const connectedPlatforms = connections
    .filter((connection) => connection.metadata?.reauth_required !== true)
    .map((connection) => connection.platform);
  const connectedTarget = chooseTargetPlatform(existing, report, connectedPlatforms);
  // Without a connected account the agent still drafts (Instagram by default)
  // so the loop is usable while OAuth is being set up. Drafts wait for approval.
  const platform: SocialPlatform = connectedTarget ?? "instagram";
  const noConnectionNote = connectedTarget
    ? ""
    : " No account is connected yet, so this is an Instagram draft; connect an account in Settings > Platforms to publish it.";
  const nextFramework = chooseChallengerFramework(existing);
  const nextFormat = chooseChallengerFormat(existing, report);

  const sourceAssetId =
    existing.find((c) => c.asset_id)?.asset_id ?? null;
  const productAsset = sourceAssetId ? await getAsset(sourceAssetId) : null;

  // Vision review and trend research are independent, so run them together.
  const settings = await getSettings();
  const [vision, trendResearch] = await Promise.all([
    analyzeAsset(productAsset),
    process.env.TAVILY_API_KEY
      ? researchTrendSignals(settings.niche, platform, campaign.product_name)
      : Promise.resolve(null),
  ]);
  const trendContext = trendResearch?.signals.slice(0, 5).map((signal) => ({
    title: signal.title,
    url: signal.url,
    published_at: signal.publishedAt,
    summary: signal.summary,
    priority_score: signal.priorityScore,
    priority_reasons: signal.priorityReasons,
    breakdown: signal.breakdown,
  })) ?? [];
  const trendBrief = trendContext.length
    ? [
        "Recent trend signals found through external search (not official platform trend rankings):",
        ...trendResearch!.signals.slice(0, 5).map((signal) => `- ${signal.title} | ${signal.publishedAt ?? "date unknown"} | research priority ${signal.priorityScore}/100 | ${signal.summary} | creative breakdown: ${JSON.stringify(signal.breakdown)} | ${signal.url}`),
        "Only use a trend mechanic if it fits the product and audience. Adapt the broad format, not another creator's exact script, footage, identity or edit.",
      ].join("\n")
    : "No verified trend sources were available. Do not claim that a concept is currently trending.";
  const brief = [
    buildPerformanceBrief(existing, report, nextFramework),
    `This challenger must use creative_format=${nextFormat}. Make it meaningfully different from previous published posts.`,
    "Treat the metrics as evidence, not certainty. Do not claim causation from one post. Preserve the winning elements while changing one major variable so the experiment teaches us something.",
    trendBrief,
  ].join("\n\n");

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
    trendContext,
  });

  const created = creatives[0];
  if (!created) {
    return { creative: null, reason: "The model returned no variant." };
  }

  // One deliverable: the finished reel. The ad card is rendered inside the reel
  // pipeline for its end scene, so no separate still is generated or stored.
  let rendered: Creative = created;
  let reelError: string | null = null;
  try {
    const reel = await renderCreativeReel(created, campaign, productAsset, {
      format: created.platform === "youtube" ? "landscape" : "story",
      style: created.payload.visual_style,
    });
    rendered = reel.creative;
  } catch (error) {
    reelError = error instanceof Error ? error.message : "Reel rendering failed.";
    console.error("[agent] reel render failed:", reelError);
    // Only now fall back to a still so the draft is not empty. Agent drafts
    // without a rendered video are not uploaded.
    try {
      rendered = await renderCreativeAd(
        created,
        campaign,
        productAsset,
        formatForPlatform(created.platform),
        created.payload.visual_style
      );
    } catch {
      // Keep the text-only draft.
    }
  }

  // Keep the vision notes & framework attribution on the draft so the canvas explains the angle.
  const withNotes = await updateCreative(rendered.id, {
    payload: {
      ...rendered.payload,
      framework: rendered.payload.framework ?? nextFramework,
      ...(vision ? { vision_notes: JSON.stringify(vision) } : {}),
      autonomous_generated: true,
    },
  });

  return {
    creative: withNotes,
    reason: `New ${platform} ${nextFormat} challenger (${nextFramework}) selected using normalized performance, under-tested formats${trendContext.length ? `, and ${trendContext.length} trend research sources` : ""}.${noConnectionNote}${reelError ? ` The final video was not rendered, so nothing will be uploaded until it is: ${reelError}` : ""}`,
  };
}
