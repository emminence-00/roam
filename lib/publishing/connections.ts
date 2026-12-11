import {
  deletePlatformConnection,
  getPlatformConnection,
  savePlatformConnection,
  updatePlatformConnection,
} from "@/lib/db";
import type { SocialPlatform } from "@/lib/types";
import { resolvePlatformCredentials } from "./config";
import { decryptSecret, encryptSecret } from "./crypto";
import { jsonFetch, urlencoded } from "./http";

export interface ConnectionInput {
  platform: SocialPlatform;
  accountId: string;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: string | null;
  refreshExpiresAt: string | null;
  scopes: string[];
  metadata?: Record<string, unknown>;
}

export interface DecryptedConnection {
  id: string;
  platform: SocialPlatform;
  accountId: string;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: string | null;
  refreshExpiresAt: string | null;
  scopes: string[];
  metadata: Record<string, unknown>;
}

function expiresIn(seconds: number | string | undefined | null): string | null {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return null;
  return new Date(Date.now() + value * 1000).toISOString();
}

export function tokenExpiry(
  seconds: number | string | undefined | null
): string | null {
  return expiresIn(seconds);
}

/** Persists a fresh OAuth connection, encrypting the tokens. */
export async function storeConnection(input: ConnectionInput) {
  return savePlatformConnection({
    platform: input.platform,
    account_id: input.accountId,
    handle: input.handle,
    display_name: input.displayName,
    avatar_url: input.avatarUrl,
    access_token: encryptSecret(input.accessToken),
    refresh_token: input.refreshToken
      ? encryptSecret(input.refreshToken)
      : null,
    token_expires_at: input.tokenExpiresAt,
    refresh_expires_at: input.refreshExpiresAt,
    scopes: input.scopes,
    metadata: input.metadata ?? {},
  });
}

export async function removeConnection(platform: SocialPlatform): Promise<void> {
  await deletePlatformConnection(platform);
}

export async function loadConnection(
  platform: SocialPlatform
): Promise<DecryptedConnection | null> {
  const row = await getPlatformConnection(platform);
  if (!row) return null;
  return {
    id: row.id,
    platform,
    accountId: row.account_id,
    handle: row.handle,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    accessToken: decryptSecret(row.access_token),
    refreshToken: row.refresh_token ? decryptSecret(row.refresh_token) : null,
    tokenExpiresAt: row.token_expires_at,
    refreshExpiresAt: row.refresh_expires_at,
    scopes: row.scopes ?? [],
    metadata: row.metadata ?? {},
  };
}

export async function markReauth(
  platform: SocialPlatform,
  reason: string
): Promise<void> {
  const row = await getPlatformConnection(platform);
  if (!row) return;
  await updatePlatformConnection(platform, {
    metadata: {
      ...(row.metadata ?? {}),
      reauth_required: true,
      reauth_reason: reason,
    },
  });
}

interface RefreshedTokens {
  accessToken: string;
  refreshToken?: string | null;
  tokenExpiresAt: string | null;
  refreshExpiresAt?: string | null;
}

async function refreshInstagram(
  connection: DecryptedConnection
): Promise<RefreshedTokens> {
  if (connection.metadata.auth_mode === "unified_login") {
    throw new Error(
      "This Instagram Unified Login token cannot be refreshed automatically. Reconnect the account in Settings → Platforms."
    );
  }
  // Long-lived Instagram tokens are refreshed with the same token.
  const data = await jsonFetch<{
    access_token?: string;
    expires_in?: number;
  }>(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(
      connection.accessToken
    )}`,
    { label: "Instagram", method: "GET" }
  );
  if (!data.access_token) {
    throw new Error("Instagram did not return a refreshed access token.");
  }
  return {
    accessToken: data.access_token,
    tokenExpiresAt: expiresIn(data.expires_in),
  };
}

async function refreshTikTok(
  refreshToken: string
): Promise<RefreshedTokens> {
  const credentials = await resolvePlatformCredentials("tiktok");
  const data = await jsonFetch<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    refresh_expires_in?: number;
    error?: string;
    error_description?: string;
  }>("https://open.tiktokapis.com/v2/oauth/token/", {
    label: "TikTok",
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: urlencoded({
      client_key: credentials.clientId,
      client_secret: credentials.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  });
  if (!data.access_token) {
    throw new Error(
      data.error_description ?? "TikTok did not return a refreshed access token."
    );
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? refreshToken,
    tokenExpiresAt: expiresIn(data.expires_in),
    refreshExpiresAt: expiresIn(data.refresh_expires_in),
  };
}

async function refreshYouTube(
  refreshToken: string
): Promise<RefreshedTokens> {
  const credentials = await resolvePlatformCredentials("youtube");
  const data = await jsonFetch<{
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
  }>("https://oauth2.googleapis.com/token", {
    label: "Google",
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: urlencoded({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  });
  if (!data.access_token) {
    throw new Error(
      data.error_description ?? "Google did not return a refreshed access token."
    );
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? refreshToken,
    tokenExpiresAt: expiresIn(data.expires_in),
  };
}

async function refresh(
  connection: DecryptedConnection
): Promise<DecryptedConnection> {
  let next: RefreshedTokens;
  if (connection.platform === "instagram") {
    next = await refreshInstagram(connection);
  } else if (connection.platform === "tiktok" && connection.refreshToken) {
    next = await refreshTikTok(connection.refreshToken);
  } else if (connection.platform === "youtube" && connection.refreshToken) {
    next = await refreshYouTube(connection.refreshToken);
  } else {
    throw new Error(
      `The ${connection.platform} connection has expired and cannot be refreshed automatically. Reconnect the account.`
    );
  }

  await storeConnection({
    platform: connection.platform,
    accountId: connection.accountId,
    handle: connection.handle,
    displayName: connection.displayName,
    avatarUrl: connection.avatarUrl,
    accessToken: next.accessToken,
    refreshToken: next.refreshToken ?? connection.refreshToken,
    tokenExpiresAt: next.tokenExpiresAt,
    refreshExpiresAt:
      next.refreshExpiresAt ?? connection.refreshExpiresAt,
    scopes: connection.scopes,
    metadata: { ...connection.metadata, reauth_required: false },
  });

  return {
    ...connection,
    accessToken: next.accessToken,
    refreshToken: next.refreshToken ?? connection.refreshToken,
    tokenExpiresAt: next.tokenExpiresAt,
    refreshExpiresAt: next.refreshExpiresAt ?? connection.refreshExpiresAt,
    metadata: { ...connection.metadata, reauth_required: false },
  };
}

/**
 * Returns a connection whose access token is safe to use. Refreshes it when
 * it is about to expire. Instagram tokens are refreshed a week early; TikTok
 * and Google tokens five minutes early.
 */
export async function getValidConnection(
  platform: SocialPlatform
): Promise<DecryptedConnection> {
  const connection = await loadConnection(platform);
  if (!connection) {
    throw new Error(
      `No ${platform} account is connected. Open Settings → Platforms and connect it.`
    );
  }

  const expiry = connection.tokenExpiresAt
    ? new Date(connection.tokenExpiresAt).getTime()
    : null;
  const bufferMs =
    platform === "instagram" ? 7 * 24 * 60 * 60 * 1000 : 5 * 60 * 1000;

  if (expiry !== null && expiry - Date.now() < bufferMs) {
    try {
      return await refresh(connection);
    } catch (err) {
      await markReauth(
        platform,
        err instanceof Error ? err.message : "Token refresh failed"
      );
      throw new Error(
        `The ${platform} connection expired and could not be refreshed. Reconnect the account in Settings → Platforms.`
      );
    }
  }

  return connection;
}
