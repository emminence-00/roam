import { NextResponse } from "next/server";
import {
  createCampaign,
  listAssets,
  listCampaigns,
  listCreatives,
} from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const campaigns = await listCampaigns();
    const [assets, creatives] = await Promise.all([
      listAssets(),
      listCreatives(),
    ]);

    const enriched = campaigns.map((campaign) => ({
      ...campaign,
      asset_count: assets.filter((a) => a.campaign_id === campaign.id).length,
      creative_count: creatives.filter((c) => c.campaign_id === campaign.id).length,
      published_count: creatives.filter(
        (c) => c.campaign_id === campaign.id && c.status === "published"
      ).length,
    }));

    return NextResponse.json({ campaigns: enriched, assets, creatives });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load campaigns" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const name = String(body.name ?? "").trim();
    const productName = String(body.product_name ?? "").trim();

    if (!name) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }
    if (!productName) {
      return NextResponse.json(
        { error: "product_name is required" },
        { status: 400 }
      );
    }

    const str = (value: unknown) =>
      typeof value === "string" && value.trim() ? value.trim() : null;

    const campaign = await createCampaign({
      name,
      product_name: productName,
      product_url: str(body.product_url),
      offer: str(body.offer),
      price: str(body.price),
      audience: str(body.audience),
      brand_voice: str(body.brand_voice),
      goal: str(body.goal),
      notes: str(body.notes),
    });

    return NextResponse.json({ campaign }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create campaign" },
      { status: 500 }
    );
  }
}
