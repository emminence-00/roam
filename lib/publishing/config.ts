import { getPublishingApp, getPublishingConfig } from "@/lib/db";
import type { SocialPlatform } from "@/lib/types";
import { decryptSecret } from "./crypto";

export const OAUTH_CALLBACK_PATH = "/api/platforms/callback";

function envAppBaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
  return raw.trim().replace(/\/+$/, "");
}

/** Env-only base URL. Kept for callers that cannot await the settings store. */
export function appBaseUrl(): string {
  return envAppBaseUrl();
}

/**
 * Public base URL of the running app. The value saved in Settings → Platforms
 * wins, then env vars, then a request-derived origin as a last-resort fallback
 * so local dev works without manual URL configuration.
 */
export async function resolveAppBaseUrl(requestOrigin?: string): Promise<string> {
  try {
    const config = await getPublishingConfig();
    const saved = (config.app_url ?? "").trim().replace(/\/+$/, "");
    if (saved) return saved;
  } catch {
    // Settings are unavailable; fall back to the environment.
  }
  const env = envAppBaseUrl();
  if (env) return env;
  return (requestOrigin ?? "").trim().replace(/\/+$/, "");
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
  /** Where the credentials came from (database = entered in the UI). */
  source: CredentialSource;
  /** True when a secret is stored, without revealing it. */
  hasSecret: boolean;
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
  try {
    const stored = await getPublishingApp(platform);
    storedClientId = (stored?.client_id ?? "").trim();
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

  const envId = (process.env[names.id] ?? "").trim();
  const envSecret = (process.env[names.secret] ?? "").trim();

  const clientId = storedClientId || envId;
  const clientSecret = storedSecret || envSecret;
  const source: CredentialSource = storedClientId
    ? "database"
    : envId || envSecret
      ? "env"
      : null;

  const missing: string[] = [];
  if (!clientId) missing.push("Client ID");
  if (!clientSecret) missing.push("Client secret");
  if (!baseUrl) missing.push("Public app URL");

  return {
    configured: missing.length === 0,
    missing,
    clientId,
    clientSecret,
    redirectUri: redirectUriFor(baseUrl),
    source,
    hasSecret: Boolean(clientSecret),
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
