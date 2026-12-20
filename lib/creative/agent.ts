import {
  createRun,
  getAsset,
  getDailyTokensUsed,
  getSettings,
  listAssets,
  listCampaigns,
  listCreativeMetrics,
  listCreatives,
  listPlatformConnections,
  listToolResults,
  logRunStep,
  saveToolResult,
  updateCreative,
  updateRun,
} from "@/lib/db";
import {
  analyzeAssets,
  generateCreatives,
  inspectRenderedCreativeVideo,
  reviewCreativeBatch,
  reviseCreative,
  type VisionNotes,
} from "@/lib/creative/engine";
import { brandBrief } from "@/lib/creative/brand";
import { generateProductMotionClip } from "@/lib/creative/generative-video";
import { formatForPlatform, renderCreativeAd } from "@/lib/creative/render";
import { renderCreativeReel } from "@/lib/creative/video";
import { buildAttributionReport } from "@/lib/creative/scoring";
import { researchTrendSignals } from "@/lib/intelligence/trends";
import type {
  Asset,
  Campaign,
  ContentPlan,
  ContentPlanSlot,
  CopyFramework,
  Creative,
  CreativeFormat,
  SocialPlatform,
  ToolResult,
} from "@/lib/types";

export interface VariantJobResult {
  creative: Creative | null;
  reason: string;
  tokensUsed?: number;
  runId?: string;
}

const FRAMEWORKS: CopyFramework[] = ["PAS", "AIDA", "BAB", "FAB", "SLAY"];
const CREATIVE_FORMATS: CreativeFormat[] = [
  "ugc", "product_demo", "direct_response", "educational",
  "founder_story", "social_proof", "trend_remix",
];
const MAX_PENDING_AUTONOMOUS_DRAFTS_PER_CAMPAIGN = 2;

function findNextPlanSlot(
  toolResults: ToolResult[],
  campaignId?: string
): ContentPlanSlot | null {
  const latestPlanRow = toolResults.find(
    (row) => row.source === "content_plan" && row.payload?.plan
  );
  const plan = latestPlanRow?.payload?.plan as ContentPlan | undefined;
  if (!plan?.slots?.length) return null;

  const consumedIds = new Set(
    toolResults
      .filter(
        (row) =>
          row.source === "content_plan_consumption" &&
          typeof row.payload?.slot_id === "string"
      )
      .map((row) => String(row.payload.slot_id))
  );

  const horizonMs = Date.now() + 36 * 3600 * 1000;
  return (
    plan.slots.find((slot) => {
      if (consumedIds.has(slot.id)) return false;
      if (campaignId && slot.campaign_id && slot.campaign_id !== campaignId) return false;
      const scheduledMs = new Date(slot.scheduled_for).getTime();
      return Number.isFinite(scheduledMs) ? scheduledMs <= horizonMs : true;
    }) ?? null
  );
}

function pendingAutonomousCount(creatives: Creative[], campaignId: string): number {
  return creatives.filter(
    (creative) =>
      creative.campaign_id === campaignId &&
      creative.status === "draft" &&
      creative.payload.autonomous_generated === true
  ).length;
}

function chooseTargetCampaign(
  campaigns: Campaign[],
  allCreatives: Creative[],
  requestedCampaignId?: string,
  plannedSlot?: ContentPlanSlot | null
): { campaign: Campaign | null; backlogFull: boolean } {
  if (requestedCampaignId) {
    return {
      campaign: campaigns.find((c) => c.id === requestedCampaignId) ?? null,
      backlogFull: false,
    };
  }

  const eligible = campaigns.filter(
    (c) => pendingAutonomousCount(allCreatives, c.id) < MAX_PENDING_AUTONOMOUS_DRAFTS_PER_CAMPAIGN
  );
  if (eligible.length === 0) {
    return { campaign: null, backlogFull: true };
  }

  if (plannedSlot?.campaign_id) {
    const plannedMatch = eligible.find((c) => c.id === plannedSlot.campaign_id);
    if (plannedMatch) return { campaign: plannedMatch, backlogFull: false };
  }

  const lastWorked = new Map<string, number>();
  for (const creative of allCreatives) {
    const at = new Date(creative.created_at).getTime();
    lastWorked.set(
      creative.campaign_id,
      Math.max(lastWorked.get(creative.campaign_id) ?? 0, at)
    );
  }
  const next = [...eligible].sort(
    (a, b) =>
      (lastWorked.get(a.id) ?? 0) - (lastWorked.get(b.id) ?? 0) ||
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  )[0];
  return { campaign: next ?? null, backlogFull: false };
}

/**
 * Picks the platform worth iterating on: respects active plan slot and connected
 * platforms, preferring measured traction or the least-tested connected platform.
 */
function chooseTargetPlatform(
  creatives: Creative[],
  report: ReturnType<typeof buildAttributionReport>,
  connectedPlatforms: SocialPlatform[],
  brandPlatforms: SocialPlatform[] | undefined,
  plannedSlot?: ContentPlanSlot | null
): { platform: SocialPlatform; isConnected: boolean } {
  const connected = connectedPlatforms.filter((platform) =>
    ["instagram", "tiktok", "youtube"].includes(platform)
  );
  if (
    plannedSlot &&
    (connected.length === 0 || connected.includes(plannedSlot.platform))
  ) {
    return {
      platform: plannedSlot.platform,
      isConnected: connected.includes(plannedSlot.platform),
    };
  }

  if (connected.length === 0) {
    const preferred = brandPlatforms?.find((p) =>
      ["instagram", "tiktok", "youtube"].includes(p)
    );
    return { platform: preferred ?? "instagram", isConnected: false };
  }

  const measured = report.scores.filter(
    (score) => connected.includes(score.platform as SocialPlatform) && score.views >= 100
  );
  if (measured.length > 0) {
    const grouped = new Map<
      SocialPlatform,
      { views: number; engagements: number; clicks: number; sales: number }
    >();
    for (const score of measured) {
      const platform = score.platform as SocialPlatform;
      const current = grouped.get(platform) ?? { views: 0, engagements: 0, clicks: 0, sales: 0 };
      current.views += score.views;
      current.engagements += score.engagements;
      current.clicks += score.clicks;
      current.sales += score.sales;
      grouped.set(platform, current);
    }
    const ranked = [...grouped.entries()]
      .map(([platform, row]) => ({
        platform,
        score:
          0.55 * ((row.engagements + 10) / (row.views + 500)) +
          0.3 * ((row.clicks + 2) / (row.views + 500)) +
          0.15 * ((row.sales + 0.5) / (row.views + 500)),
        views: row.views,
      }))
      .sort((a, b) => b.score - a.score || b.views - a.views);
    if (ranked[0]) return { platform: ranked[0].platform, isConnected: true };
  }

  const counts = new Map<SocialPlatform, number>(connected.map((p) => [p, 0]));
  for (const creative of creatives.filter((item) => item.status === "published")) {
    counts.set(creative.platform, (counts.get(creative.platform) ?? 0) + 1);
  }
  const leastPublished = [...connected].sort(
    (a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0)
  )[0];
  return { platform: leastPublished, isConnected: true };
}

function chooseChallengerFormat(
  creatives: Creative[],
  report: ReturnType<typeof buildAttributionReport>,
  plannedSlot?: ContentPlanSlot | null
): CreativeFormat {
  if (plannedSlot?.format === "reel" && /demo|how/i.test(plannedSlot.angle)) {
    return "product_demo";
  }
  const published = creatives.filter((creative) => creative.status === "published");
  const counts = new Map<CreativeFormat, number>(CREATIVE_FORMATS.map((f) => [f, 0]));
  for (const creative of published) {
    const format = creative.payload.creative_format as CreativeFormat | undefined;
    if (format && counts.has(format)) counts.set(format, (counts.get(format) ?? 0) + 1);
  }
  const leastTested = [...CREATIVE_FORMATS].sort(
    (a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0)
  )[0];
  if ((counts.get(leastTested) ?? 0) < 2) return leastTested;
  const winner = report.topFormat?.key as CreativeFormat | undefined;
  return report.topFormat && report.topFormat.creatives >= 2 && winner && CREATIVE_FORMATS.includes(winner)
    ? winner
    : leastTested;
}

function chooseChallengerFramework(
  creatives: Creative[],
  report: ReturnType<typeof buildAttributionReport>
): CopyFramework {
  const publishedCounts = new Map<CopyFramework, number>(FRAMEWORKS.map((f) => [f, 0]));
  const totalCounts = new Map<CopyFramework, number>(FRAMEWORKS.map((f) => [f, 0]));
  for (const creative of creatives) {
    const fw = String(creative.payload.framework ?? "").toUpperCase() as CopyFramework;
    if (!FRAMEWORKS.includes(fw)) continue;
    totalCounts.set(fw, (totalCounts.get(fw) ?? 0) + 1);
    if (creative.status === "published") {
      publishedCounts.set(fw, (publishedCounts.get(fw) ?? 0) + 1);
    }
  }
  const leastTested = [...FRAMEWORKS].sort(
    (a, b) =>
      (publishedCounts.get(a) ?? 0) - (publishedCounts.get(b) ?? 0) ||
      (totalCounts.get(a) ?? 0) - (totalCounts.get(b) ?? 0)
  )[0];
  if ((publishedCounts.get(leastTested) ?? 0) < 1) return leastTested;
  const winner = String(report.topFramework?.key ?? "").toUpperCase() as CopyFramework;
  if (report.topFramework && report.topFramework.creatives >= 2 && FRAMEWORKS.includes(winner)) {
    // Alternate between exploiting the measured winner and probing the least-tested challenger.
    return creatives.length % 2 === 0 ? winner : leastTested;
  }
  return leastTested;
}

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

function parseCachedVision(creatives: Creative[], campaign: Campaign): VisionNotes | null {
  for (const creative of creatives) {
    if (!creative.payload.vision_notes) continue;
    try {
      return JSON.parse(creative.payload.vision_notes) as VisionNotes;
    } catch {
      // Ignore malformed JSON.
    }
  }
  const match = campaign.notes?.match(/\[ROAM_VISION_JSON\]\s*([\s\S]*?)\s*\[\/ROAM_VISION_JSON\]/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]) as VisionNotes;
  } catch {
    return null;
  }
}

function effectiveNiche(settingsNiche: string, vision: VisionNotes | null, productName: string): string {
  const configured = settingsNiche.trim();
  const isLegacyCoffee = /indie coffee gear|home espresso rituals/i.test(configured);
  const cleanNiche = configured && !isLegacyCoffee ? configured : "";
  return [vision?.product_category, cleanNiche, productName].filter(Boolean).join(" ").slice(0, 400);
}

/**
 * Autonomous creative loop:
 * 1. Select campaign + active Content Plan slot (respecting draft backlog & token budget)
 * 2. Inspect all campaign media assets + research current trend signals
 * 3. Generate a challenger creative with an under-tested format & framework
 * 4. Render multi-asset / format-specific Remotion video (and optional generative motion clip)
 * 5. Run visual QA + creative director critique, and self-revise once if QA flags issues
 * 6. Save as a draft waiting for human approval
 */
export async function generateNextVariant(
  campaignId?: string
): Promise<VariantJobResult> {
  const [campaigns, allCreatives, metrics, settings, connections, toolResults, dailyTokensUsed] =
    await Promise.all([
      listCampaigns(),
      listCreatives(),
      listCreativeMetrics(),
      getSettings(),
      listPlatformConnections(),
      listToolResults(100),
      getDailyTokensUsed(),
    ]);

  if (campaigns.length === 0) {
    return { creative: null, reason: "No campaigns yet." };
  }

  const plannedSlot = findNextPlanSlot(toolResults, campaignId);
  const { campaign, backlogFull } = chooseTargetCampaign(
    campaigns,
    allCreatives,
    campaignId,
    plannedSlot
  );
  if (backlogFull) {
    return {
      creative: null,
      reason: `All campaigns already have ${MAX_PENDING_AUTONOMOUS_DRAFTS_PER_CAMPAIGN} unreviewed autonomous drafts awaiting approval.`,
    };
  }
  if (!campaign) {
    return { creative: null, reason: "Campaign not found." };
  }

  const run = await createRun(
    "autonomous_variant",
    `Generate and QA challenger variant for ${campaign.product_name}`
  );
  let tokensUsed = 0;

  try {
    const existing = allCreatives.filter((c) => c.campaign_id === campaign.id);
    const report = buildAttributionReport(existing, metrics);
    const connectedPlatforms = connections
      .filter((connection) => connection.metadata?.reauth_required !== true)
      .map((connection) => connection.platform);
    const { platform, isConnected } = chooseTargetPlatform(
      existing,
      report,
      connectedPlatforms,
      settings.brand_profile?.platforms,
      plannedSlot
    );
    const noConnectionNote = isConnected
      ? ""
      : ` No account is connected yet, so this is a ${platform} draft; connect an account in Settings > Platforms to publish it.`;
    const nextFramework = chooseChallengerFramework(existing, report);
    const nextFormat = chooseChallengerFormat(existing, report, plannedSlot);

    await logRunStep(run.id, "plan_selection", { campaign_id: campaign.id }, {
      platform,
      framework: nextFramework,
      creative_format: nextFormat,
      planned_slot_id: plannedSlot?.id ?? null,
      planned_pillar: plannedSlot?.pillar ?? null,
    });

    // Load all original campaign media assets (not previously rendered outputs).
    const campaignAssets = (await listAssets(campaign.id)).filter(
      (item) => !item.filename.startsWith("reel-") && !item.filename.startsWith("ad-")
    );
    if (campaignAssets.length === 0) {
      const linkedId = existing.find((c) => c.asset_id)?.asset_id ?? null;
      const fallbackAsset = linkedId ? await getAsset(linkedId) : null;
      if (fallbackAsset) campaignAssets.push(fallbackAsset);
    }
    const imageAssets = campaignAssets.filter((a) => a.kind === "image");
    const videoAssets = campaignAssets.filter((a) => a.kind === "video");
    const primaryAsset: Asset | null = videoAssets[0] ?? imageAssets[0] ?? campaignAssets[0] ?? null;

    let vision: VisionNotes | null = null;
    if (campaignAssets.length > 0) {
      try {
        vision = await analyzeAssets(campaignAssets);
      } catch (err) {
        vision = parseCachedVision(existing, campaign);
        await logRunStep(run.id, "asset_inspection", { asset_count: campaignAssets.length }, {
          fallback_to_cached_vision: Boolean(vision),
          error: err instanceof Error ? err.message : "Vision inspection failed",
        });
      }
    }
    if (vision) {
      await logRunStep(run.id, "asset_inspection", { asset_count: campaignAssets.length }, {
        product_name: vision.product_name ?? campaign.product_name,
        suggested_style: vision.suggested_style,
        dominant_colors: vision.dominant_colors ?? [],
      });
    }

    const nicheQuery = effectiveNiche(settings.niche, vision, campaign.product_name);
    const trendResearch = process.env.TAVILY_API_KEY
      ? await researchTrendSignals(nicheQuery, platform, campaign.product_name).catch(() => null)
      : null;
    const trendContext =
      trendResearch?.signals.slice(0, 5).map((signal) => ({
        title: signal.title,
        url: signal.url,
        published_at: signal.publishedAt,
        summary: signal.summary,
        priority_score: signal.priorityScore,
        priority_reasons: signal.priorityReasons,
        breakdown: signal.breakdown,
      })) ?? [];

    await logRunStep(run.id, "trend_research", { niche: nicheQuery, platform }, {
      signals_found: trendContext.length,
    });

    const trendBrief = trendContext.length
      ? [
          "Recent trend signals found through external search (not official platform trend rankings):",
          ...trendResearch!.signals
            .slice(0, 5)
            .map(
              (signal) =>
                `- ${signal.title} | ${signal.publishedAt ?? "date unknown"} | research priority ${signal.priorityScore}/100 | ${signal.summary} | creative breakdown: ${JSON.stringify(signal.breakdown)} | ${signal.url}`
            ),
          "Only use a trend mechanic if it fits the product and audience. Adapt the broad format, not another creator's exact script, footage, identity or edit.",
        ].join("\n")
      : "No verified trend sources were available. Do not claim that a concept is currently trending.";

    const planBrief = plannedSlot
      ? [
          `Active Content Plan slot (${plannedSlot.day} ${plannedSlot.time}):`,
          `- Content pillar: ${plannedSlot.pillar}`,
          `- Hook direction: ${plannedSlot.hook}`,
          `- Strategic angle: ${plannedSlot.angle}`,
          `- Target CTA: ${plannedSlot.cta}`,
          `- Why now: ${plannedSlot.why_now}`,
        ].join("\n")
      : "";

    const brief = [
      buildPerformanceBrief(existing, report, nextFramework),
      planBrief,
      `This challenger must use creative_format=${nextFormat}. Make it meaningfully different from previous published posts.`,
      "Treat the metrics as evidence, not certainty. Do not claim causation from one post. Preserve the winning elements while changing one major variable so the experiment teaches us something.",
      trendBrief,
    ]
      .filter(Boolean)
      .join("\n\n");

    const generated = await generateCreatives({
      campaign,
      asset: primaryAsset,
      platforms: [platform],
      variantsPerPlatform: 1,
      extraNotes: brief,
      vision,
      lockedStyle:
        (report.topStyle?.key as Creative["payload"]["visual_style"]) ??
        settings.brand_profile?.visual_style ??
        vision?.suggested_style,
      brandContext: brandBrief(settings.brand_profile),
      brand: settings.brand_profile,
      trendContext,
    });
    tokensUsed += generated.tokensUsed;

    const created = generated.creatives[0];
    if (!created) {
      await updateRun(run.id, {
        status: "failed",
        tokens_used: tokensUsed,
        summary: "The model returned no variant.",
        finished_at: new Date().toISOString(),
      });
      return { creative: null, reason: "The model returned no variant.", tokensUsed, runId: run.id };
    }

    await logRunStep(run.id, "copy_generation", { creative_id: created.id }, {
      hook: created.payload.hook,
      preflight_total: created.payload.preflight?.total ?? null,
      tokens_used: generated.tokensUsed,
    });

    // Optional generative video hero clip when enabled and no raw footage exists.
    let generatedMotionClip: Asset | null = null;
    if (
      videoAssets.length === 0 &&
      imageAssets[0] &&
      process.env.ROAM_GENERATIVE_VIDEO_ENABLED === "true" &&
      process.env.FAL_KEY?.trim()
    ) {
      try {
        generatedMotionClip = await generateProductMotionClip(
          created,
          campaign,
          imageAssets[0]
        );
      } catch (err) {
        await logRunStep(run.id, "generative_video", { asset_id: imageAssets[0].id }, {
          error: err instanceof Error ? err.message : "Generative clip failed",
        });
      }
    }

    const reelAssets = [
      ...(generatedMotionClip ? [generatedMotionClip] : []),
      ...campaignAssets,
    ];
    const renderReel = async (target: Creative) => {
      const reel = await renderCreativeReel(
        target,
        campaign,
        generatedMotionClip ?? primaryAsset,
        {
          format: target.platform === "youtube" ? "landscape" : "story",
          style: target.payload.visual_style,
          assets: reelAssets,
          brandColors: vision?.dominant_colors,
        }
      );
      return reel;
    };

    const runQaPass = async (target: Creative, videoAsset: Asset | null): Promise<Creative> => {
      let current = target;
      if (videoAsset) {
        const visualReview = await inspectRenderedCreativeVideo(videoAsset).catch(() => null);
        if (visualReview) {
          current = await updateCreative(current.id, {
            payload: { ...current.payload, rendered_visual_review: visualReview },
          });
          await logRunStep(run.id, "visual_qa", { video_asset_id: videoAsset.id }, {
            score: visualReview.score,
            product_visible: visualReview.product_visible,
            issues: visualReview.issues,
          });
        }
      }
      const reviewed = await reviewCreativeBatch([current], campaign);
      const afterReview = reviewed[0] ?? current;
      if (afterReview.payload.production_review) {
        await logRunStep(run.id, "creative_review", { creative_id: afterReview.id }, {
          score: afterReview.payload.production_review.score,
          verdict: afterReview.payload.production_review.verdict,
          issues: afterReview.payload.production_review.issues,
        });
      }
      return afterReview;
    };

    let rendered: Creative = created;
    let renderedVideoAsset: Asset | null = null;
    let reelError: string | null = null;
    try {
      const reel = await renderReel(created);
      rendered = reel.creative;
      renderedVideoAsset = reel.videoAsset;
      await logRunStep(run.id, "video_render", { creative_id: created.id }, {
        video_asset_id: reel.videoAsset.id,
        duration_sec: reel.durationSec,
        audio_mode: rendered.payload.rendered_audio_mode,
        qa_score: rendered.payload.production_qa?.score ?? null,
      });
    } catch (error) {
      reelError = error instanceof Error ? error.message : "Reel rendering failed.";
      console.error("[agent] reel render failed:", reelError);
      try {
        rendered = await renderCreativeAd(
          created,
          campaign,
          primaryAsset,
          formatForPlatform(created.platform),
          created.payload.visual_style
        );
      } catch {
        // Keep the text-only draft.
      }
    }

    // Visual QA + Creative Director critique.
    rendered = await runQaPass(rendered, renderedVideoAsset);

    // Self-critique revision loop: if QA flagged "revise" or visual score < 6 and
    // daily token budget allows, revise copy/storyboard and re-render once.
    const needsRevision =
      rendered.payload.production_review?.verdict === "revise" ||
      (rendered.payload.rendered_visual_review &&
        rendered.payload.rendered_visual_review.score < 6);
    const hasBudgetForRevision =
      dailyTokensUsed + tokensUsed < settings.daily_token_budget;

    let revisedOnce = false;
    if (needsRevision && hasBudgetForRevision) {
      try {
        const revision = await reviseCreative(rendered, campaign, {
          issues: rendered.payload.production_review?.issues ?? [],
          nextActions: rendered.payload.production_review?.next_actions ?? [],
          visualIssues: rendered.payload.rendered_visual_review?.issues ?? [],
          preflightFixes: rendered.payload.preflight?.fixes ?? [],
          brandContext: brandBrief(settings.brand_profile),
          brand: settings.brand_profile,
        });
        tokensUsed += revision.tokensUsed;
        rendered = revision.creative;
        revisedOnce = true;

        await logRunStep(run.id, "revision", { creative_id: rendered.id }, {
          tokens_used: revision.tokensUsed,
          new_hook: rendered.payload.hook,
          new_preflight: rendered.payload.preflight?.total ?? null,
        });

        if (!reelError) {
          const reRendered = await renderReel(rendered);
          rendered = reRendered.creative;
          renderedVideoAsset = reRendered.videoAsset;
          rendered = await runQaPass(rendered, renderedVideoAsset);
        }
      } catch (revErr) {
        await logRunStep(run.id, "revision", { creative_id: rendered.id }, {
          error: revErr instanceof Error ? revErr.message : "Revision failed",
        });
      }
    }

    const withNotes = await updateCreative(rendered.id, {
      payload: {
        ...rendered.payload,
        framework: rendered.payload.framework ?? nextFramework,
        ...(vision ? { vision_notes: JSON.stringify(vision) } : {}),
        autonomous_generated: true,
        autonomous_run_id: run.id,
        ...(plannedSlot ? { autonomous_plan_slot_id: plannedSlot.id } : {}),
      },
    });

    if (plannedSlot) {
      await saveToolResult("content_plan_consumption", {
        slot_id: plannedSlot.id,
        creative_id: withNotes.id,
        campaign_id: campaign.id,
      });
    }

    const reason = [
      `New ${platform} ${nextFormat} challenger (${nextFramework})`,
      plannedSlot ? `for plan pillar "${plannedSlot.pillar}"` : null,
      trendContext.length ? `informed by ${trendContext.length} trend sources` : null,
      revisedOnce ? "and refined after self-critique QA" : null,
    ]
      .filter(Boolean)
      .join(" ") +
      `.${noConnectionNote}${reelError ? ` The final video was not rendered, so nothing will be uploaded until it is: ${reelError}` : ""}`;

    await updateRun(run.id, {
      status: "done",
      tokens_used: tokensUsed,
      summary: reason,
      finished_at: new Date().toISOString(),
    });

    return {
      creative: withNotes,
      reason,
      tokensUsed,
      runId: run.id,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Autonomous variant generation failed";
    await updateRun(run.id, {
      status: "failed",
      tokens_used: tokensUsed,
      summary: message,
      finished_at: new Date().toISOString(),
    }).catch(() => undefined);
    throw err;
  }
}
