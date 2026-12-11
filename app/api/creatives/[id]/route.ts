import { NextResponse } from "next/server";
import {
  deleteCreative,
  getCampaign,
  getCreative,
  getSettings,
  updateCreative,
} from "@/lib/db";
import { scoreCreative } from "@/lib/creative/preflight";
import type { CreativeStatus, SocialPlatform } from "@/lib/types";

export const dynamic = "force-dynamic";

const STATUSES: CreativeStatus[] = ["draft", "approved", "published", "failed"];
const PLATFORMS: SocialPlatform[] = ["instagram", "tiktok", "youtube"];

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const creative = await getCreative(id);
  if (!creative) {
    return NextResponse.json({ error: "Creative not found" }, { status: 404 });
  }
  return NextResponse.json({ creative });
}

/** Edits the copy or the status of a creative. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const creative = await getCreative(id);
    if (!creative) {
      return NextResponse.json({ error: "Creative not found" }, { status: 404 });
    }

    const patch: Record<string, unknown> = {};

    if (body.status && STATUSES.includes(body.status as CreativeStatus)) {
      patch.status = body.status;
    }
    if (
      body.platform &&
      PLATFORMS.includes(body.platform as SocialPlatform)
    ) {
      patch.platform = body.platform;
    }
    if (body.payload && typeof body.payload === "object") {
      const merged = {
        ...creative.payload,
        ...(body.payload as Record<string, unknown>),
      };
      // Keep the preflight score honest after inline edits: it must reflect the
      // copy that will actually publish, not the earlier generation.
      const [campaign, settings] = await Promise.all([
        getCampaign(creative.campaign_id),
        getSettings(),
      ]);
      patch.payload = {
        ...merged,
        preflight: scoreCreative({
          platform: (patch.platform as SocialPlatform | undefined) ?? creative.platform,
          payload: merged,
          campaign,
          brand: settings.brand_profile,
        }),
      };
    }
    if (body.asset_id === null || typeof body.asset_id === "string") {
      patch.asset_id = body.asset_id;
    }

    const updated = await updateCreative(id, patch);
    return NextResponse.json({ creative: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update creative" },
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
    await deleteCreative(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete creative" },
      { status: 500 }
    );
  }
}
