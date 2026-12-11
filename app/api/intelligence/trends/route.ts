import { NextResponse } from "next/server";
import { getSettings } from "@/lib/db";
import { researchTrendSignals } from "@/lib/intelligence/trends";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    niche?: string;
    platform?: string;
    focus?: string;
  };
  const settings = await getSettings();
  const platform = ["instagram", "tiktok", "youtube"].includes(body.platform ?? "")
    ? body.platform!
    : "instagram";
  const niche = (body.niche?.trim() || settings.niche || "consumer products").slice(0, 240);
  const focus = body.focus?.trim().slice(0, 240);
  const result = await researchTrendSignals(niche, platform, focus);
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
