import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * TikTok webhook callback. TikTok delivers event notifications as HTTPS POSTs
 * and retries deliveries when the callback does not return a 200 response.
 */
export async function POST(req: Request) {
  const raw = await req.text();

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Malformed payload." }, { status: 400 });
  }

  const event = isRecord(payload)
    ? payload.event ?? payload.event_type
    : null;

  console.info(
    `[tiktok-webhook] ${typeof event === "string" ? event : "event"} (${raw.length} bytes)`
  );

  return NextResponse.json({ status: "ok" });
}
