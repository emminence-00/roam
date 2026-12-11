import { NextResponse } from "next/server";
import { getAsset, getCampaign, getCreative } from "@/lib/db";
import { renderCreativeReel, type VideoFormat } from "@/lib/creative/video";
import type { AdStyle } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Renders a 9:16 (or 16:9) MP4 video reel from the creative's product shot,
 * script beats, and word-burst ASS captions using local ffmpeg.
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

    const productAsset = creative.asset_id
      ? await getAsset(creative.asset_id)
      : null;

    const result = await renderCreativeReel(creative, campaign, productAsset, {
      format,
      style,
    });

    return NextResponse.json({
      creative: result.creative,
      video_asset: result.videoAsset,
      duration_sec: result.durationSec,
      audio_mode: result.audioMode,
      production_qa: result.qualityReport,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to render video reel. Ensure ffmpeg is available.",
      },
      { status: 500 }
    );
  }
}
