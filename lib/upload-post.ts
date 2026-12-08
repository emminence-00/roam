import { UploadPost } from "upload-post";

export const ALLOWED_PLATFORMS = ["instagram", "tiktok"] as const;
export type AllowedPlatform = (typeof ALLOWED_PLATFORMS)[number];

export function validateAllowedPlatforms(platforms: unknown): AllowedPlatform[] {
  if (!Array.isArray(platforms) || platforms.length === 0) {
    throw new Error("platforms must be a non-empty array of ['instagram', 'tiktok'].");
  }
  const normalized: AllowedPlatform[] = [];
  for (const p of platforms) {
    if (p !== "instagram" && p !== "tiktok") {
      throw new Error(
        `Rejected unsupported platform "${String(p)}". Roam only supports "instagram" and "tiktok".`
      );
    }
    if (!normalized.includes(p)) normalized.push(p);
  }
  return normalized;
}

export function getUploadPostApiKey(): string {
  const key = process.env.UPLOAD_POST_API_KEY;
  if (!key) {
    throw new Error("Missing UPLOAD_POST_API_KEY in server environment variables.");
  }
  return key;
}

export function getUploadPostProfile(): string {
  return process.env.UPLOAD_POST_PROFILE ?? "roam-default";
}

export function createUploadPostClient(): UploadPost {
  return new UploadPost(getUploadPostApiKey(), {
    timeout: 30000,
    uploadTimeout: 120000,
  });
}

export async function uploadPostFetch<T = Record<string, unknown>>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const key = getUploadPostApiKey();
  const base = "https://api.upload-post.com/api";
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      Authorization: `Apikey ${key}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Upload-Post API error (${res.status}): ${body || res.statusText}`);
  }
  return (await res.json()) as T;
}
