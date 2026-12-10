import { NextResponse } from "next/server";
import { extractBrandProfileFromUrl } from "@/lib/creative/brand-extract";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Drafts a Brand Brain from a public website.
 *
 * The result is not saved here: the settings form shows it for review first,
 * so a bad extraction never silently rewrites the account voice.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { url?: unknown };
    const url = typeof body.url === "string" ? body.url.trim() : "";
    if (!url) {
      return NextResponse.json({ error: "A website URL is required." }, { status: 400 });
    }

    const { profile, sourceTitle } = await extractBrandProfileFromUrl(url);
    return NextResponse.json({ profile, source_title: sourceTitle });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Could not build a Brand Brain",
      },
      { status: 500 }
    );
  }
}
