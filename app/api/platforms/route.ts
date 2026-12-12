import { NextResponse } from "next/server";
import {
  deletePublishingApp,
  getPublishingApp,
  savePublishingApp,
} from "@/lib/db";
import {
  ALLOWED_PLATFORMS,
  PLATFORM_META,
  disconnectPlatform,
  getPlatformSetupStatus,
  getProfileSnapshot,
  getTikTokPublishingSettings,
  startPlatformConnection,
  type AllowedPlatform,
} from "@/lib/publishing";
import { encryptSecret } from "@/lib/publishing/crypto";
import { clientIdProblem, resolveAppBaseUrl } from "@/lib/publishing/config";
import { isInstagramPublisherConfigured } from "@/lib/publishing/instagram-publisher";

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

function platformFrom(value: unknown): AllowedPlatform | null {
  return (ALLOWED_PLATFORMS as readonly string[]).includes(String(value))
    ? (value as AllowedPlatform)
    : null;
}

/**
 * Connection status for every publishing platform, the OAuth app setup state
 * and the settings the user needs (TikTok privacy levels, YouTube visibility).
 */
export async function GET(req: Request) {
  const origin = requestAppBaseUrl(req);
  const [setup, appUrl] = await Promise.all([
    getPlatformSetupStatus(origin),
    resolveAppBaseUrl(origin),
  ]);
  const instagramPublisherConfigured = isInstagramPublisherConfigured();
  const configured =
    setup.some((status) => status.configured) || instagramPublisherConfigured;

  if (!configured) {
    return NextResponse.json({
      configured: false,
      backend: "self-hosted",
      app_url: appUrl,
      setup,
      profile: null,
      platforms: ALLOWED_PLATFORMS.map((id) => ({
        ...PLATFORM_META[id],
        connected: false,
        account: null,
        setup: setup.find((item) => item.platform === id) ?? null,
      })),
    });
  }

  try {
    const snapshot = await getProfileSnapshot();

    let tiktokSettings = null;
    const tiktokAccount = snapshot.accounts.find((a) => a.platform === "tiktok");
    if (tiktokAccount?.connected && !tiktokAccount.reauthRequired) {
      try {
        tiktokSettings = await getTikTokPublishingSettings();
      } catch {
        tiktokSettings = null;
      }
    }

    return NextResponse.json({
      configured: true,
      backend: "self-hosted",
      app_url: appUrl,
      setup,
      profile: {
        username: snapshot.username,
        display_name: snapshot.displayName,
      },
      platforms: ALLOWED_PLATFORMS.map((id) => {
        const account = snapshot.accounts.find((a) => a.platform === id) ?? null;
        const usingInstagramPublisher =
          id === "instagram" && instagramPublisherConfigured;
        return {
          ...PLATFORM_META[id],
          connected: usingInstagramPublisher || (account?.connected ?? false),
          account: usingInstagramPublisher ? null : account,
          publisher: usingInstagramPublisher
            ? "instagram-publisher"
            : account?.connected
              ? "meta-oauth"
              : null,
          ...(usingInstagramPublisher
            ? {
                connectHint:
                  "Using the server-side instagram-publisher login. This is an unofficial integration; set both Instagram Publisher environment variables on the server.",
              }
            : {}),
          setup: setup.find((item) => item.platform === id) ?? null,
          ...(id === "tiktok" ? { tiktok_settings: tiktokSettings } : {}),
        };
      }),
    });
  } catch (err) {
    return NextResponse.json(
      {
        configured: true,
        backend: "self-hosted",
        app_url: appUrl,
        setup,
        error:
          err instanceof Error
            ? err.message
            : "Could not read the stored platform connections",
        platforms: ALLOWED_PLATFORMS.map((id) => ({
          ...PLATFORM_META[id],
          connected: false,
          account: null,
          setup: setup.find((item) => item.platform === id) ?? null,
        })),
      },
      { status: 502 }
    );
  }
}

/**
 * Starts a self-hosted OAuth connection, disconnects a platform, or saves the
 * OAuth app credentials the user pastes into Settings → Platforms.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action ?? "connect");
    const platform = platformFrom(body.platform);

    if (!platform) {
      return NextResponse.json(
        { error: `platform must be one of ${ALLOWED_PLATFORMS.join(", ")}` },
        { status: 400 }
      );
    }

    if (action === "connect") {
      const origin = requestAppBaseUrl(req);
      const baseUrl =
        body.redirect_url && typeof body.redirect_url === "string"
          ? body.redirect_url
          : origin
            ? `${origin}/?connected=${platform}`
            : undefined;
      const link = await startPlatformConnection(platform, baseUrl || undefined, origin);
      return NextResponse.json({
        platform,
        url: link.url,
        expires_in: link.expiresIn,
        is_connect_page: link.isConnectPage,
      });
    }

    if (action === "disconnect") {
      await disconnectPlatform(platform);
      return NextResponse.json({ platform, disconnected: true });
    }

    if (action === "save_credentials") {
      const clientId = String(body.client_id ?? "").trim();
      const clientSecret = String(body.client_secret ?? "").trim();
      const loginConfigId =
        platform === "instagram"
          ? String(body.login_config_id ?? "").trim() || null
          : null;
      if (!clientId) {
        return NextResponse.json(
          { error: "Enter the app's client id first." },
          { status: 400 }
        );
      }

      const problem = clientIdProblem(platform, clientId);
      if (problem) {
        return NextResponse.json({ error: problem }, { status: 400 });
      }

      const existing = await getPublishingApp(platform);
      if (!clientSecret && !existing?.client_secret) {
        return NextResponse.json(
          { error: "Enter the app's client secret." },
          { status: 400 }
        );
      }

      // An empty secret keeps the one already stored (write-only field).
      await savePublishingApp({
        platform,
        client_id: clientId,
        client_secret: clientSecret
          ? encryptSecret(clientSecret)
          : existing!.client_secret,
        login_config_id: loginConfigId,
      });

      // Resolve the redirect URI against the origin the browser is on, so the
      // value returned for the setup guide matches what OAuth will use.
      const setup = await getPlatformSetupStatus(requestAppBaseUrl(req));
      return NextResponse.json({
        platform,
        saved: true,
        setup: setup.find((item) => item.platform === platform) ?? null,
      });
    }

    if (action === "delete_credentials") {
      await deletePublishingApp(platform);
      return NextResponse.json({ platform, deleted: true });
    }

    return NextResponse.json(
      {
        error:
          "action must be 'connect', 'disconnect', 'save_credentials' or 'delete_credentials'",
      },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Publishing request failed" },
      { status: 500 }
    );
  }
}
