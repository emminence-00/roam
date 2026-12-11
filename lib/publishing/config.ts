import { getPublishingApp, getPublishingConfig } from "@/lib/db";
import type { SocialPlatform } from "@/lib/types";
import { decryptSecret } from "./crypto";

export const OAUTH_CALLBACK_PATH = "/api/platforms/callback";

function envAppBaseUrl(): string {
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    // On Vercel, VERCEL_URL is the per-deployment host (roam-abc123.vercel.app),
    // which is not the domain registered as the OAuth redirect. The project's
    // production domain is the stable one, so prefer it for real deployments.
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ]
    .map((value) => (value ?? "").trim().replace(/\/+$/, ""))
    .filter(Boolean);

  // An env var can exist but hold `http://localhost:3000` (a value copied from
  // local development). On a deployed host that URL can never work, so prefer
  // any non-loopback candidate.
  return candidates.find((url) => !isLocalBaseUrl(url)) ?? candidates[0] ?? "";
}

/** True for URLs that can only work on the developer's own machine. */
export function isLocalBaseUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

/**
 * Public base URL of the running app.
 *
 * Precedence: the URL saved in Settings → Platforms, then the origin of the
 * current request, then an environment variable. A loopback URL (localhost)
 * is ignored while the app is being used from a public host: a localhost
 * `redirect_uri` sent from production is exactly what makes providers answer
 * "URL not found". The request origin is preferred over env vars so the OAuth
 * redirect comes back to the host the user is actually on.
 */
export async function resolveAppBaseUrl(requestOrigin?: string): Promise<string> {
  const origin = (requestOrigin ?? "").trim().replace(/\/+$/, "");

  let saved = "";
  try {
    const config = await getPublishingConfig();
    saved = (config.app_url ?? "").trim().replace(/\/+$/, "");
  } catch {
    // Settings are unavailable; fall back to the environment.
  }

  const env = envAppBaseUrl();
  const candidates = [saved, origin, env].filter(Boolean);
  return candidates.find((url) => !isLocalBaseUrl(url)) ?? candidates[0] ?? "";
}

export function redirectUriFor(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return base ? `${base}${OAUTH_CALLBACK_PATH}` : OAUTH_CALLBACK_PATH;
}

export function oauthRedirectUri(): string {
  return redirectUriFor(envAppBaseUrl());
}

export type CredentialSource = "database" | "env" | null;

export interface PlatformCredentials {
  configured: boolean;
  /** Human-readable list of what is still missing. */
  missing: string[];
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Meta Login for Business configuration ID; Instagram only. */
  loginConfigId: string | null;
  /** Where the credentials came from (database = entered in the UI). */
  source: CredentialSource;
  /** True when a secret is stored, without revealing it. */
  hasSecret: boolean;
  /**
   * Set when the stored client id cannot work (for example a value copied from
   * the provider's docs). Connect is blocked and the UI shows this instead.
   */
  problem: string | null;
}

/** Values that appear in provider documentation and are never real app ids. */
const PLACEHOLDER_CLIENT_IDS = new Set(["123456789012345"]);

/**
 * Catches app ids that will always fail at the provider.
 *
 * The most common case is pasting the sample id from Meta's docs
 * (`123456789012345`) into Instagram app setup: the connect flow then opens
 * Instagram's login/error page instead of the consent screen, which looks like
 * a broken OAuth redirect.
 */
export function clientIdProblem(
  platform: SocialPlatform,
  value: string
): string | null {
  const id = value.trim();
  if (!id) return null; // Reported through `missing` instead.

  if (PLACEHOLDER_CLIENT_IDS.has(id) || /^(\d)\1{5,}$/.test(id)) {
    return "This is the example client ID from the provider's documentation, not a real app. Replace it with your app's own client ID.";
  }

  if (platform === "instagram" && !/^\d{10,}$/.test(id)) {
    return "The Instagram or Meta App ID is a long numeric string from the Meta dashboard. This value does not look like one.";
  }

  return null;
}

const ENV_NAMES: Record<SocialPlatform, { id: string; secret: string }> = {
  instagram: { id: "INSTAGRAM_APP_ID", secret: "INSTAGRAM_APP_SECRET" },
  tiktok: { id: "TIKTOK_CLIENT_KEY", secret: "TIKTOK_CLIENT_SECRET" },
  youtube: { id: "GOOGLE_CLIENT_ID", secret: "GOOGLE_CLIENT_SECRET" },
};

export const REQUIRED_ENV = ENV_NAMES;

/**
 * Resolves a platform's OAuth app credentials. Credentials saved in the UI
 * (table `publishing_apps`) take precedence over `.env.local`.
 */
export async function resolvePlatformCredentials(
  platform: SocialPlatform,
  baseUrlOverride?: string
): Promise<PlatformCredentials> {
  const names = ENV_NAMES[platform];
  const baseUrl = await resolveAppBaseUrl(baseUrlOverride);

  let storedClientId = "";
  let storedSecret = "";
  let storedLoginConfigId = "";
  try {
    const stored = await getPublishingApp(platform);
    storedClientId = (stored?.client_id ?? "").trim();
    storedLoginConfigId = (stored?.login_config_id ?? "").trim();
    if (stored?.client_secret) {
      try {
        storedSecret = decryptSecret(stored.client_secret);
      } catch {
        // The encryption secret changed; the user must re-save the app.
        storedSecret = "";
      }
    }
  } catch {
    // publishing_apps table missing (older database) — env vars still work.
  }

  const loginConfigId =
    platform === "instagram"
      ? storedLoginConfigId ||
        (process.env.INSTAGRAM_LOGIN_CONFIG_ID ?? "").trim() ||
        null
      : null;
  const envId = (process.env[names.id] ?? "").trim();
  const envSecret = (process.env[names.secret] ?? "").trim();
  const metaAppId =
    platform === "instagram" ? (process.env.META_APP_ID ?? "").trim() : "";
  const metaAppSecret =
    platform === "instagram" ? (process.env.META_APP_SECRET ?? "").trim() : "";

  const clientId =
    storedClientId ||
    (loginConfigId ? metaAppId || envId : envId || metaAppId);
  const clientSecret =
    storedSecret ||
    (loginConfigId ? metaAppSecret || envSecret : envSecret || metaAppSecret);
  const source: CredentialSource = storedClientId
    ? "database"
    : envId || envSecret || metaAppId || metaAppSecret
      ? "env"
      : null;

  const missing: string[] = [];
  if (!clientId) missing.push("Client ID");
  if (!clientSecret) missing.push("Client secret");
  if (!baseUrl) missing.push("Public app URL");

  const problem = clientIdProblem(platform, clientId);

  return {
    configured: missing.length === 0 && !problem,
    missing,
    clientId,
    clientSecret,
    redirectUri: redirectUriFor(baseUrl),
    loginConfigId,
    source,
    hasSecret: Boolean(clientSecret),
    problem,
  };
}

/** True when at least one publishing provider has OAuth credentials. */
export async function isPublishingConfigured(): Promise<boolean> {
  for (const platform of ["instagram", "tiktok", "youtube"] as SocialPlatform[]) {
    const credentials = await resolvePlatformCredentials(platform);
    if (credentials.configured) return true;
  }
  return false;
}
