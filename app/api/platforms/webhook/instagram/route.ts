import { NextResponse } from "next/server";
import { resolvePlatformCredentials } from "@/lib/publishing/config";
import {
  answerMetaVerification,
  verifyWebhookSignature,
} from "@/lib/publishing/webhook";

export const dynamic = "force-dynamic";

/**
 * Instagram webhook endpoint (Meta app dashboard → Webhooks).
 *
 * Meta first sends a GET with `hub.mode`, `hub.verify_token` and
 * `hub.challenge`; answering the challenge as plain text is exactly what makes
 * Meta save the callback URL and show "Completed". Afterwards POSTs are signed
 * with the Instagram App secret, so every payload is verified before Roam
 * looks at it.
 *
 * Register this route, not the OAuth callback:
 * https://<your-domain>/api/platforms/webhook/instagram
 */

interface WebhookEntry {
  id?: string;
  field?: string;
  value?: string;
  changes?: unknown;
}

/** Probe that did not include `hub.mode` — tell Meta what a valid probe is. */
function defaultVerification(params: URLSearchParams) {
  if (params.get("hub.challenge") || params.get("hub.verify_token")) {
    return answerMetaVerification(
      new URLSearchParams([
        ["hub.mode", params.get("hub.mode") ?? "subscribe"],
        ["hub.verify_token", params.get("hub.verify_token") ?? ""],
        ["hub.challenge", params.get("hub.challenge") ?? ""],
      ])
    );
  }
  return null;
}

function summarize(entry: WebhookEntry, object: string): string {
  const field = entry.field ?? "unknown";
  const change = Array.isArray(entry.changes)
    ? entry.changes.map((item) => (item as { field?: string }).field).filter(Boolean)
    : [];
  return `${object}.${field}${change.length ? ` → ${change.join(", ")}` : ""}`;
}

/**
 * Meta's one-time callback verification.
 *
 * 200 + the raw challenge echoes back; anything else (403/400/503) is what
 * makes Meta refuse to save the URL, so the failure reasons are explicit.
 * Shared with the OAuth callback route so either URL registered in the Meta
 * dashboard passes the same probe.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const result =
    answerMetaVerification(searchParams) ??
    defaultVerification(searchParams);

  if (!result) {
    return NextResponse.json(
      { error: "Meta did not send a verification request." },
      { status: 400 }
    );
  }

  return new NextResponse(result.body, {
    status: result.status,
    headers: {
      "content-type": result.contentType,
      "cache-control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    },
  });
}

/**
 * Event delivery. Always answers fast (Meta retries on 5xx and disables the
 * webhook after repeated failures), so the work here stays cheap: verify the
 * signature, log what happened, acknowledge.
 */
export async function POST(req: Request) {
  const raw = await req.text();

  const credentials = await resolvePlatformCredentials(
    "instagram",
    new URL(req.url).origin
  );
  const appSecret = credentials.clientSecret;

  if (!appSecret) {
    return NextResponse.json(
      { error: "Instagram App secret is not configured." },
      { status: 503 }
    );
  }

  if (!verifyWebhookSignature(raw, req.headers.get("x-hub-signature-256"), appSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  let payload: { object?: string; entry?: WebhookEntry[] };
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Malformed payload." }, { status: 400 });
  }

  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  const summary = entries
    .map((entry) => summarize(entry, payload.object ?? "instagram"))
    .join(", ");

  if (summary) {
    console.info(`[instagram-webhook] ${summary} (${raw.length} bytes)`);
  }

  // Meta ignores the body; this text is the documented success reply.
  return new NextResponse("EVENT_RECEIVED", {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}