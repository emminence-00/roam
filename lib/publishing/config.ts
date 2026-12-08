import type { SocialPlatform } from "@/lib/types";

export const OAUTH_CALLBACK_PATH = "/api/platforms/callback";

/** Public base URL of the running app. OAuth redirects must use it. */
export function appBaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
  return raw.trim().replace(/\/+$/, "");
}

export function oauthRedirectUri(): string {
  return `${appBaseUrl()}${OAUTH_CALLBACK_PATH}`;
}

export interface PlatformCredentials {
  configured: boolean;
  missing: string[];
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

const ENV_NAMES: Record<
  SocialPlatform,
  { id: string; secret: string }
> = {
  instagram: { id: "INSTAGRAM_APP_ID", secret: "INSTAGRAM_APP_SECRET" },
  tiktok: { id: "TIKTOK_CLIENT_KEY", secret: "TIKTOK_CLIENT_SECRET" },
  youtube: { id: "GOOGLE_CLIENT_ID", secret: "GOOGLE_CLIENT_SECRET" },
};

export function getPlatformCredentials(
  platform: SocialPlatform
): PlatformCredentials {
  const names = ENV_NAMES[platform];
  const clientId = (process.env[names.id] ?? "").trim();
  const clientSecret = (process.env[names.secret] ?? "").trim();
  const missing: string[] = [];
  if (!clientId) missing.push(names.id);
  if (!clientSecret) missing.push(names.secret);
  if (!appBaseUrl()) missing.push("NEXT_PUBLIC_APP_URL");
  return {
    configured: missing.length === 0,
    missing,
    clientId,
    clientSecret,
    redirectUri: oauthRedirectUri(),
  };
}

/** True when at least one publishing provider has OAuth credentials. */
export function isPublishingConfigured(): boolean {
  return (["instagram", "tiktok", "youtube"] as SocialPlatform[]).some(
    (platform) => getPlatformCredentials(platform).configured
  );
}
