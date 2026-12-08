import { NextResponse } from "next/server";
import { createAsset, getAsset, getCreative, updateCreative } from "@/lib/db";
import { renderAdImage, AD_FORMATS, type AdFormat } from "@/lib/creative/render";
import { storeAssetFile } from "@/lib/assets/storage";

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
    const format = (body.format ?? "story") as AdFormat;
    if (!AD_FORMATS[format]) {
      return NextResponse.json(
        { error: `format must be one of ${Object.keys(AD_FORMATS).join(", ")}` },
        { status: 400 }
      );
    }

    const creative = await getCreative(id);
    if (!creative) {
      return NextResponse.json({ error: "Creative not found" }, { status: 404 });
    }

    const { getCampaign } = await import("@/lib/db");
    const campaign = await getCampaign(creative.campaign_id);
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    const assetId = body.asset_id ? String(body.asset_id) : creative.asset_id;
    const productAsset = assetId ? await getAsset(assetId) : null;

    const rendered = await renderAdImage({
      campaign,
      creative,
      productAsset,
      format,
    });

    const stored = await storeAssetFile({
      buffer: rendered.buffer,
      filename: `ad-${creative.id}-${format}.png`,
      mimeType: "image/png",
      kind: "image",
    });

    const asset = await createAsset({
      campaign_id: creative.campaign_id,
      kind: "image",
      filename: `ad-${creative.id}-${format}.png`,
      mime_type: "image/png",
      bytes: rendered.buffer.length,
      width: rendered.width,
      height: rendered.height,
      storage_path: stored.storage_path,
      public_url: stored.public_url,
      provider: stored.provider,
    });

    const updated = await updateCreative(creative.id, {
      payload: {
        ...creative.payload,
        rendered_asset_id: asset.id,
        rendered_url: asset.public_url,
        rendered_format: format,
      },
    });

    return NextResponse.json({ creative: updated, asset });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to render ad image" },
      { status: 500 }
    );
  }
}
