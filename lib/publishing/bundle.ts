import { basename } from "node:path";
import { readMediaBytes } from "./http";

const API_BASE = "https://api.bundle.social/api/v1";
const VIDEO_PART_CONCURRENCY = 3;
const MAX_CAPTION_LENGTH = 2000;

type JsonRecord = Record<string, unknown>;

export interface BundleInstagramAccount {
  id: string;
  teamId: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

interface BundleTeam {
  id: string;
}

interface BundleUpload {
  id?: string;
  uploadId?: string;
}

interface BundlePost {
  id?: string;
  status?: string;
  error?: unknown;
  errors?: unknown;
  externalData?: unknown;
  [key: string]: unknown;
}

class BundleApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "BundleApiError";
  }
}

export function isBundleSocialConfigured(): boolean {
  return Boolean(process.env.BUNDLE_APIKEY?.trim());
}

function getApiKey(): string {
  const key = process.env.BUNDLE_APIKEY?.trim();
  if (!key) {
    throw new Error("Set BUNDLE_APIKEY on the server to use Bundle for Instagram.");
  }
  return key;
}

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function messageFromBody(body: unknown): string | null {
  const record = asRecord(body);
  const message = record?.message ?? record?.error;
  return typeof message === "string" && message.trim()
    ? message.trim().slice(0, 1000)
    : null;
}

async function bundleRequest<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 30_000
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("x-api-key", getApiKey());
  if (init.body && !(init.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!response.ok) {
    const message = messageFromBody(body) ?? response.statusText;
    throw new BundleApiError(
      `Bundle API error (${response.status}): ${message || "Request failed"}`,
      response.status
    );
  }

  return body as T;
}

function teamsFromResponse(value: unknown): BundleTeam[] {
  const record = asRecord(value);
  const rows = Array.isArray(value)
    ? value
    : Array.isArray(record?.items)
      ? record.items
      : Array.isArray(record?.teams)
        ? record.teams
        : [];
  return rows.flatMap((row) => {
    const id = asRecord(row)?.id;
    return typeof id === "string" && id.trim() ? [{ id: id.trim() }] : [];
  });
}

export async function resolveBundleTeamId(): Promise<string> {
  const configuredTeamId = process.env.BUNDLE_TEAM_ID?.trim();
  if (configuredTeamId) return configuredTeamId;

  const response = await bundleRequest<unknown>("/team?offset=0&limit=100");
  const teams = teamsFromResponse(response);
  if (teams.length === 1) return teams[0].id;
  if (teams.length === 0) {
    throw new Error(
      "No Bundle team was found for this API key. Create a team in Bundle or set BUNDLE_TEAM_ID."
    );
  }
  throw new Error(
    "This Bundle API key has access to multiple teams. Set BUNDLE_TEAM_ID on the server to select the Instagram team."
  );
}

export async function getBundleInstagramAccount(
  teamId?: string
): Promise<BundleInstagramAccount | null> {
  const resolvedTeamId = teamId ?? (await resolveBundleTeamId());
  const query = new URLSearchParams({
    type: "INSTAGRAM",
    teamId: resolvedTeamId,
  });

  let account: JsonRecord;
  try {
    account = await bundleRequest<JsonRecord>(
      `/social-account/by-type?${query.toString()}`
    );
  } catch (error) {
    if (error instanceof BundleApiError && error.status === 404) return null;
    throw error;
  }

  if (typeof account.id !== "string") {
    throw new Error("Bundle returned an invalid Instagram account response.");
  }

  return {
    id: account.id,
    teamId: typeof account.teamId === "string" ? account.teamId : resolvedTeamId,
    username:
      typeof account.username === "string"
        ? account.username
        : typeof account.userUsername === "string"
          ? account.userUsername
          : null,
    displayName:
      typeof account.displayName === "string"
        ? account.displayName
        : typeof account.userDisplayName === "string"
          ? account.userDisplayName
          : null,
    avatarUrl: typeof account.avatarUrl === "string" ? account.avatarUrl : null,
  };
}

export async function createBundleInstagramPortalLink(
  redirectUrl: string
): Promise<string> {
  const teamId = await resolveBundleTeamId();
  const response = await bundleRequest<JsonRecord>(
    "/social-account/create-portal-link",
    {
      method: "POST",
      body: JSON.stringify({
        teamId,
        redirectUrl,
        socialAccountTypes: ["INSTAGRAM"],
        instagramConnectionMethod: "FACEBOOK",
        disableAutoLogin: true,
        withBusinessScope: true,
        expiresIn: 30,
      }),
    }
  );

  const url = response.url ?? response.portalUrl;
  if (typeof url !== "string") {
    throw new Error("Bundle did not return an Instagram connection URL.");
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error("Bundle returned an invalid Instagram connection URL.");
  }
  if (parsedUrl.protocol !== "https:") {
    throw new Error("Bundle returned a non-HTTPS Instagram connection URL.");
  }
  return parsedUrl.toString();
}

export async function disconnectBundleInstagram(): Promise<void> {
  const teamId = await resolveBundleTeamId();
  await bundleRequest("/social-account/disconnect", {
    method: "DELETE",
    body: JSON.stringify({ teamId, type: "INSTAGRAM" }),
  });
}

async function uploadImage(
  bytes: Buffer,
  fileName: string,
  mimeType: string,
  teamId: string
): Promise<string> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(bytes)], { type: mimeType }),
    fileName
  );
  form.append("teamId", teamId);
  const response = await bundleRequest<BundleUpload>("/upload", {
    method: "POST",
    body: form,
  });
  const id = response.id ?? response.uploadId;
  if (typeof id !== "string" || !id) {
    throw new Error("Bundle did not return an uploaded media ID.");
  }
  return id;
}

async function uploadVideo(
  bytes: Buffer,
  fileName: string,
  mimeType: string,
  teamId: string
): Promise<string> {
  const init = await bundleRequest<{
    uploadId?: string;
    path?: string;
    partSize?: number;
    parts?: Array<{ partNumber: number; url: string }>;
  }>("/upload/multipart/init", {
    method: "POST",
    body: JSON.stringify({
      fileName,
      mimeType,
      fileSize: bytes.byteLength,
      teamId,
    }),
  });

  if (
    !init.uploadId ||
    !init.path ||
    !Number.isSafeInteger(init.partSize) ||
    !init.partSize ||
    !Array.isArray(init.parts) ||
    init.parts.length === 0
  ) {
    throw new Error("Bundle returned an invalid multipart upload response.");
  }

  const uploadedParts: Array<{ partNumber: number; etag: string }> = [];
  try {
    for (let offset = 0; offset < init.parts.length; offset += VIDEO_PART_CONCURRENCY) {
      const batch = init.parts.slice(offset, offset + VIDEO_PART_CONCURRENCY);
      const results = await Promise.allSettled(
        batch.map(async (part) => {
          if (
            !Number.isInteger(part.partNumber) ||
            typeof part.url !== "string"
          ) {
            throw new Error("Bundle returned an invalid multipart upload part.");
          }
          const start = (part.partNumber - 1) * init.partSize!;
          const end = Math.min(start + init.partSize!, bytes.byteLength);
          const response = await fetch(part.url, {
            method: "PUT",
            body: new Uint8Array(bytes.subarray(start, end)),
            signal: AbortSignal.timeout(120_000),
          });
          if (!response.ok) {
            throw new Error(
              `Bundle video upload failed for part ${part.partNumber} (${response.status}).`
            );
          }
          const etag = response.headers.get("etag");
          if (!etag) {
            throw new Error(
              `Bundle did not return an ETag for video part ${part.partNumber}.`
            );
          }
          return { partNumber: part.partNumber, etag };
        })
      );
      const failure = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      );
      if (failure) throw failure.reason;
      uploadedParts.push(
        ...results.flatMap((result) =>
          result.status === "fulfilled" ? [result.value] : []
        )
      );
    }
  } catch (error) {
    try {
      await bundleRequest("/upload/multipart/abort", {
        method: "POST",
        body: JSON.stringify({ path: init.path, uploadId: init.uploadId }),
      });
    } catch (cleanupError) {
      const cleanupMessage =
        cleanupError instanceof Error ? cleanupError.message : "unknown error";
      throw new Error(
        `${error instanceof Error ? error.message : "Bundle video upload failed"} Also failed to clean up its incomplete upload: ${cleanupMessage}`
      );
    }
    throw error;
  }

  const completionBody = {
    path: init.path,
    uploadId: init.uploadId,
    teamId,
    parts: uploadedParts.sort((a, b) => a.partNumber - b.partNumber),
  };

  let completedUpload: BundleUpload | null = null;
  let completionError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      completedUpload = await bundleRequest<BundleUpload>(
        "/upload/multipart/complete",
        {
          method: "POST",
          body: JSON.stringify(completionBody),
        }
      );
      break;
    } catch (error) {
      completionError = error;
      const canRetry =
        !(error instanceof BundleApiError) || error.status >= 500;
      if (!canRetry || attempt === 2) throw error;
    }
  }

  const uploadId = completedUpload?.id ?? completedUpload?.uploadId;
  if (!uploadId) {
    throw (
      completionError ??
      new Error("Bundle did not return an uploaded video ID.")
    );
  }
  return uploadId;
}

function instagramPostUrl(post: BundlePost): string | null {
  const platformData = asRecord(asRecord(post.externalData)?.INSTAGRAM);
  for (const candidate of [
    platformData?.permalink,
    platformData?.url,
    post.url,
  ]) {
    if (typeof candidate === "string" && /^https?:\/\//i.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

function instagramExternalPostId(post: BundlePost): string | null {
  const platformData = asRecord(asRecord(post.externalData)?.INSTAGRAM);
  const id = platformData?.id;
  return typeof id === "string" || typeof id === "number" ? String(id) : null;
}

export async function publishToBundleInstagram(options: {
  media: string;
  mimeType: string;
  caption: string;
  title: string;
  isVideo: boolean;
  idempotencyKey?: string;
}): Promise<{
  postId: string;
  bundlePostId: string;
  url: string | null;
  status: string | null;
  warning: string | null;
}> {
  const teamId = await resolveBundleTeamId();
  const account = await getBundleInstagramAccount(teamId);
  if (!account) {
    throw new Error(
      "Connect an Instagram account to your Bundle team from Settings → Platforms before publishing."
    );
  }

  const bytes = await readMediaBytes(options.media);
  if (bytes.byteLength === 0) {
    throw new Error("The media file is empty.");
  }

  const fileName = basename(
    /^https?:\/\//i.test(options.media)
      ? new URL(options.media).pathname
      : options.media
  );
  const uploadId = options.isVideo
    ? await uploadVideo(bytes, fileName || "roam-video.mp4", options.mimeType, teamId)
    : await uploadImage(bytes, fileName || "roam-image.jpg", options.mimeType, teamId);

  const caption = options.caption.slice(0, MAX_CAPTION_LENGTH);
  const postDate = new Date().toISOString();
  const post = await bundleRequest<BundlePost>("/post", {
    method: "POST",
    body: JSON.stringify({
      teamId,
      title: options.title.trim() || "Roam Instagram post",
      status: "SCHEDULED",
      postDate,
      socialAccountTypes: ["INSTAGRAM"],
      ...(options.idempotencyKey
        ? { referenceKey: options.idempotencyKey.slice(0, 128) }
        : {}),
      data: {
        INSTAGRAM: {
          type: options.isVideo ? "REEL" : "POST",
          text: caption,
          uploadIds: [uploadId],
          ...(options.isVideo ? { shareToFeed: true } : {}),
        },
      },
    }),
  });

  if (typeof post.id !== "string" || !post.id) {
    throw new Error("Bundle did not return a post ID.");
  }
  if (post.status === "ERROR") {
    const failure = messageFromBody(post.error ?? post.errors);
    throw new Error(failure ?? "Bundle could not publish this Instagram post.");
  }

  return {
    postId: instagramExternalPostId(post) ?? post.id,
    bundlePostId: post.id,
    url: instagramPostUrl(post),
    status: typeof post.status === "string" ? post.status : null,
    warning:
      options.caption.length > MAX_CAPTION_LENGTH
        ? `Instagram caption was shortened to ${MAX_CAPTION_LENGTH} characters for Bundle.`
        : null,
  };
}
