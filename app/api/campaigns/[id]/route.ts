import { NextResponse } from "next/server";
import {
  deleteCampaign,
  getCampaign,
  listAssets,
  listCreatives,
  updateCampaign,
} from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const campaign = await getCampaign(id);
  if (!campaign) {
    return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
  }
  const [assets, creatives] = await Promise.all([
    listAssets(id),
    listCreatives(id),
  ]);
  return NextResponse.json({ campaign, assets, creatives });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const key of [
      "name",
      "product_name",
      "product_url",
      "offer",
      "price",
      "audience",
      "brand_voice",
      "goal",
      "notes",
    ]) {
      if (typeof body[key] === "string") patch[key] = body[key].trim();
    }
    const campaign = await updateCampaign(id, patch);
    return NextResponse.json({ campaign });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update campaign" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await deleteCampaign(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete campaign" },
      { status: 500 }
    );
  }
}
