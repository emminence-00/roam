import { NextResponse } from "next/server";
import { getSettings, saveToolResult } from "@/lib/db";
import {
  runAnalystJob,
  runPublisherJob,
  runVariantJob,
} from "@/inngest/jobs";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Triggers Roam's autonomous background loop on demand:
 * 1. Publish due scheduled posts
 * 2. Pull live metrics from Instagram / TikTok / YouTube
 * 3. Write & render the next challenger variant (saved as draft for approval)
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      campaign_id?: string;
    };
    const settings = await getSettings();
    if (settings.kill_switch) {
      return NextResponse.json(
        { error: "Global kill switch is active. Clear it before running autonomous jobs." },
        { status: 409 }
      );
    }

    const publisher = await runPublisherJob();
    const analyst = await runAnalystJob();
    const variant = await runVariantJob(body.campaign_id);
    const createdCreative = "creative" in variant ? variant.creative : null;

    await saveToolResult("autonomous_cycle", {
      publisher,
      analyst,
      variant_creative_id: createdCreative?.id ?? null,
      variant_reason: variant.reason,
    });

    return NextResponse.json({
      publisher,
      analyst,
      variant: {
        creative_id: createdCreative?.id ?? null,
        platform: createdCreative?.platform ?? null,
        reason: variant.reason,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Autonomous cycle failed",
      },
      { status: 500 }
    );
  }
}
