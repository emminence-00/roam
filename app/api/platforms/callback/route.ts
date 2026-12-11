import { NextResponse } from "next/server";
import {
  completePlatformConnection,
  isAllowedPlatform,
} from "@/lib/publishing";
import { verifyState } from "@/lib/publishing/crypto";
import { resolveAppBaseUrl } from "@/lib/publishing/config";
import { answerMetaVerification } from "@/lib/publishing/webhook";

function requestAppBaseUrl(req: Request): string {
  const forwardedProto = req.headers.get("x-forwarded-proto");
  const forwardedHost = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (forwardedHost) {
    const proto = forwardedProto?.split(",")[0]?.trim() || "https";
    return `${proto}://${forwardedHost.split(",")[0]?.trim()}`;
  }
  try {
    return new URL(req.url).origin;
  } catch {
    return "";
  }
}

export const dynamic = "force-dynamic";

function redirectWith(base: string, params: Record<string, string>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

/**
 * Meta's webhook verification sometimes lands on this URL instead of the
 * dedicated webhook route — the redirect URI registered under Instagram →
 * Business login settings is often the one pasted into the App Dashboard's
 * webhook callback field too. A redirect here never satisfies that probe, so
 * answer it in place when the query is unmistakably a verification request.
 * OAuth callbacks never carry `hub.mode`, so this cannot shadow real logins.
 */
function metaVerificationResponse(req: Request): Response | null {
  const { searchParams } = new URL(req.url);
  const result = answerMetaVerification(searchParams);
  if (!result) return null;
  return new NextResponse(result.body, {
    status: result.status,
    headers: {
      "content-type": result.contentType,
      "cache-control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    },
  });
}

/**
 * OAuth callback for every platform. Verifies the signed state, exchanges the
 * authorization code server-side, stores the encrypted tokens and sends the
 * browser back to Roam with a status flag.
 */
export async function GET(req: Request) {
  const meta = metaVerificationResponse(req);
  if (meta) return meta;

  const { searchParams } = new URL(req.url);
  const state = searchParams.get("state") ?? "";
  const code = searchParams.get("code") ?? "";
  const oauthError =
    searchParams.get("error_description") ??
    searchParams.get("error") ??
    "";

  const payload = verifyState(state);
  const platform = payload && isAllowedPlatform(payload.platform)
    ? payload.platform
    : null;
  const fallback = `${(await resolveAppBaseUrl(requestAppBaseUrl(req))) || new URL(req.url).origin}/`;
  const destination = payload?.redirect ?? fallback;

  if (oauthError) {
    return NextResponse.redirect(
      redirectWith(destination, { connection_error: oauthError })
    );
  }

  if (!platform || !code) {
    return NextResponse.redirect(
      redirectWith(destination, {
        connection_error:
          "The connection request is missing its platform or authorization code. Try again.",
      })
    );
  }

  try {
    const completed = await completePlatformConnection(
      platform,
      state,
      code,
      requestAppBaseUrl(req)
    );
    return NextResponse.redirect(
      redirectWith(completed.redirect, {
        connected: platform,
        ...(completed.handle ? { handle: completed.handle } : {}),
      })
    );
  } catch (err) {
    return NextResponse.redirect(
      redirectWith(destination, {
        connection_error:
          err instanceof Error ? err.message : "Could not connect the account.",
      })
    );
  }
}
