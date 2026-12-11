import { NextResponse } from "next/server";
import {
  completePlatformConnection,
  isAllowedPlatform,
} from "@/lib/publishing";
import { verifyState } from "@/lib/publishing/crypto";
import { resolveAppBaseUrl } from "@/lib/publishing/config";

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
 * OAuth callback for every platform. Verifies the signed state, exchanges the
 * authorization code server-side, stores the encrypted tokens and sends the
 * browser back to Roam with a status flag.
 */
export async function GET(req: Request) {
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
