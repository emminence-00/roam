import { NextResponse } from "next/server";
import {
  getCreative,
  getSettings,
  listCreatives,
  saveToolResult,
} from "@/lib/db";
import { publishCreative } from "@/lib/creative/publisher";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

function startOfToday(): number {
  const now = new Date();
  now.setUTCHours(0, 0, 0, 0);
  return now.getTime();
}

/**
 * Publishes an approved creative to the connected social accounts.
 *
 * The route is the human-facing publish button, so it enforces the same
 * guards the agent loop does: kill switch, approval status and the daily
 * post cap.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const creative = await getCreative(id);
    if (!creative) {
      return NextResponse.json({ error: "Creative not found" }, { status: 404 });
    }

    const settings = await getSettings();
    if (settings.kill_switch) {
      return NextResponse.json(
        { error: "Global kill switch is active. Clear it before publishing." },
        { status: 409 }
      );
    }

    if (creative.status !== "approved" && creative.status !== "published") {
      return NextResponse.json(
        {
          error:
            "This creative is still a draft. Review it and approve it before publishing.",
        },
        { status: 409 }
      );
    }

    const publishedToday = (await listCreatives()).filter(
      (row) =>
        row.status === "published" &&
        row.published_at &&
        new Date(row.published_at).getTime() >= startOfToday()
    ).length;
    if (publishedToday >= settings.daily_post_cap) {
      return NextResponse.json(
        {
          error: `Daily post cap reached (${publishedToday}/${settings.daily_post_cap}). Raise the cap in Settings to publish more today.`,
        },
        { status: 409 }
      );
    }

    const platforms = Array.isArray(body.platforms)
      ? (body.platforms as string[])
      : undefined;

    const result = await publishCreative(id, {
      ...(platforms ? { platforms } : {}),
      ...(body.scheduled_for
        ? { scheduledFor: String(body.scheduled_for) }
        : {}),
      ...(body.asset_id ? { assetId: String(body.asset_id) } : {}),
    });

    const saved = await saveToolResult("publish_creative", {
      creative_id: id,
      platforms: result.platforms,
      request_id: result.requestId,
      warnings: result.warnings,
    });

    return NextResponse.json({
      creative: result.creative,
      upload_job_id: result.requestId,
      job_id: result.jobId,
      platforms: result.platforms,
      post_urls: result.postUrls,
      warnings: result.warnings,
      tool_result_id: saved.id,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Publishing failed" },
      { status: 500 }
    );
  }
}
