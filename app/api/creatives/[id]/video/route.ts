import { NextResponse } from "next/server";
import { getAsset, getCampaign, getCreative, listAssets } from "@/lib/db";
import { renderCreativeReel, type VideoFormat } from "@/lib/creative/video";
import type { AdStyle } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Renders a 9:16 (or 16:9) Remotion MP4 from the creative's script and product
 * assets, then persists it through the shared asset storage system.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const format: VideoFormat =
      body.format === "landscape" ? "landscape" : "story";
    const style =
      typeof body.style === "string" ? (body.style as AdStyle) : undefined;

    const creative = await getCreative(id);
    if (!creative) {
      return NextResponse.json({ error: "Creative not found" }, { status: 404 });
    }

    const campaign = await getCampaign(creative.campaign_id);
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const [productAsset, campaignAssets] = await Promise.all([
      creative.asset_id ? getAsset(creative.asset_id) : Promise.resolve(null),
      listAssets(campaign.id),
    ]);
    const sourceAssets = campaignAssets.filter(
      (item) => !item.filename.startsWith("reel-") && !item.filename.startsWith("ad-")
    );

    const result = await renderCreativeReel(creative, campaign, productAsset, {
      format,
      style,
      assets: sourceAssets,
      origin: new URL(req.url).origin,
    });

    return NextResponse.json({
      creative: result.creative,
      video_asset: result.videoAsset,
      duration_sec: result.durationSec,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to render video reel. Ensure the Remotion bundle and browser are available.",
      },
      { status: 500 }
    );
  }
}
