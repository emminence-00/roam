import { NextResponse } from "next/server";
import {
  getAsset,
  getCampaign,
  getSettings,
  listCreatives,
  saveToolResult,
} from "@/lib/db";
import { generateCreatives } from "@/lib/creative/engine";
import { brandBrief } from "@/lib/creative/brand";
import type { SocialPlatform } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const campaignId = searchParams.get("campaign_id");
  try {
    const creatives = await listCreatives(campaignId ?? undefined);
    return NextResponse.json({ creatives });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load creatives" },
      { status: 500 }
    );
  }
}

/** Generates new ad creatives for a campaign with the AI engine. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const campaignId = String(body.campaign_id ?? "").trim();
    if (!campaignId) {
      return NextResponse.json({ error: "campaign_id is required" }, { status: 400 });
    }

    const campaign = await getCampaign(campaignId);
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const assetId = body.asset_id ? String(body.asset_id).trim() : "";
    const asset = assetId ? await getAsset(assetId) : null;
    if (assetId && !asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    const platforms = (
      Array.isArray(body.platforms) && body.platforms.length
        ? body.platforms
        : ["instagram", "tiktok"]
    ) as SocialPlatform[];
    const variants = Math.min(
      4,
      Math.max(1, Math.round(Number(body.variants ?? 2) || 2))
    );

    const settings = await getSettings();
    const { creatives, vision, tokensUsed } = await generateCreatives({
      campaign,
      asset,
      platforms,
      variantsPerPlatform: variants,
      extraNotes: body.notes ? String(body.notes) : undefined,
      brandContext: brandBrief(settings.brand_profile),
      brand: settings.brand_profile,
    });

    const saved = await saveToolResult("create_ad_creative", {
      campaign_id: campaign.id,
      asset_id: asset?.id ?? null,
      platforms,
      variants,
      creative_ids: creatives.map((c) => c.id),
    });

    return NextResponse.json(
      { creatives, vision_analysis: vision, tokens_used: tokensUsed, tool_result_id: saved.id },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Creative generation failed. Check that an LLM provider is configured (Settings -> Models).",
      },
      { status: 500 }
    );
  }
}
