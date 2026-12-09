import {
  getAsset,
  listCampaigns,
  listCreativeMetrics,
  listCreatives,
  updateCreative,
} from "@/lib/db";
import { analyzeAsset, generateCreatives } from "@/lib/creative/engine";
import { formatForPlatform, renderCreativeAd } from "@/lib/creative/render";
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

  const campaign = campaignId
    ? campaigns.find((c) => c.id === campaignId)
    : campaigns[0];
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
  });

  const created = creatives[0];
  if (!created) {
    return { creative: null, reason: "The model returned no variant." };
  }

  const rendered = await renderCreativeAd(
    created,
    campaign,
    productAsset,
    formatForPlatform(created.platform),
    created.payload.visual_style
  );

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
