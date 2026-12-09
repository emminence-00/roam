import { NextResponse } from "next/server";
import { getAsset, getCampaign, getCreative } from "@/lib/db";
import {
  AD_FORMATS,
  AD_STYLES,
  renderCreativeAd,
  type AdFormat,
} from "@/lib/creative/render";
import type { AdStyle } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Renders the creative into a real ad image (product photo + generated hook,
 * CTA and branding) and stores it as an asset the user can publish.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const format = (body.format ?? "portrait") as AdFormat;
    if (!AD_FORMATS[format]) {
      return NextResponse.json(
        { error: `format must be one of ${Object.keys(AD_FORMATS).join(", ")}` },
        { status: 400 }
      );
    }

    const rawStyle = body.style ? String(body.style) : undefined;
    if (rawStyle && !AD_STYLES[rawStyle as AdStyle]) {
      return NextResponse.json(
        { error: `style must be one of ${Object.keys(AD_STYLES).join(", ")}` },
        { status: 400 }
      );
    }
    const style = rawStyle as AdStyle | undefined;

    const creative = await getCreative(id);
    if (!creative) {
      return NextResponse.json({ error: "Creative not found" }, { status: 404 });
    }

    const campaign = await getCampaign(creative.campaign_id);
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const sourceAssetId = body.asset_id ? String(body.asset_id) : creative.asset_id;
    const productAsset = sourceAssetId ? await getAsset(sourceAssetId) : null;

    const updated = await renderCreativeAd(
      creative,
      campaign,
      productAsset,
      format,
      style
    );

    return NextResponse.json({ creative: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to render ad image" },
      { status: 500 }
    );
  }
}
