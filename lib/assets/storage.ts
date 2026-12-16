import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import ffmpegStaticPath from "ffmpeg-static";
import sharp from "sharp";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { Asset, AssetKind } from "@/lib/types";

const DATA_DIR = process.env.ROAM_DATA_DIR ?? join(process.cwd(), "data");
export const LOCAL_UPLOAD_DIR = join(DATA_DIR, "uploads");
const BUCKET = process.env.SUPABASE_STORAGE_BUCKET ?? "roam-assets";
const bundledFfmpegPath =
  ffmpegStaticPath && existsSync(ffmpegStaticPath)
    ? ffmpegStaticPath
    : join(
        process.cwd(),
        "node_modules",
        "ffmpeg-static",
        process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"
      );
const FFMPEG_PATH =
  process.env.FFMPEG_PATH ||
  (existsSync(bundledFfmpegPath) ? bundledFfmpegPath : "ffmpeg");

/* ------------------------------------------------------ Cloudflare R2 (S3) */

const R2_BUCKET = process.env.R2_BUCKET ?? "roam";

/**
 * R2's S3 endpoint is account-scoped. Accept it with or without the bucket
 * suffix so both `https://<account>.r2.cloudflarestorage.com` and the copy
 * shown in the dashboard (`.../roam`) work.
 */
function r2Endpoint(): string {
  const raw = (process.env.R2_ENDPOINT ?? "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  const suffix = `/${R2_BUCKET}`;
  return raw.endsWith(suffix) ? raw.slice(0, -suffix.length) : raw;
}

export function getR2Config() {
  return {
    endpoint: r2Endpoint(),
    bucket: R2_BUCKET,
    accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
    /** Optional public bucket / custom domain base (e.g. https://cdn.example.com). */
    publicBaseUrl: (process.env.R2_PUBLIC_BASE_URL ?? "").replace(/\/+$/, ""),
  };
}

export function isR2Configured(): boolean {
  const { endpoint, accessKeyId, secretAccessKey } = getR2Config();
  return Boolean(endpoint && accessKeyId && secretAccessKey);
}

let cachedR2Client: S3Client | null = null;

function getR2Client(): S3Client | null {
  if (cachedR2Client) return cachedR2Client;
  if (!isR2Configured()) return null;
  const { endpoint, accessKeyId, secretAccessKey } = getR2Config();
  cachedR2Client = new S3Client({
    region: process.env.R2_REGION ?? "auto",
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  return cachedR2Client;
}

/** Base URL the browser can use to reach this app (for proxied asset URLs). */
function appBaseUrl(): string {
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    // Same reasoning as the OAuth base URL: the per-deployment VERCEL_URL may
    // be protected, so prefer the project's production domain. Media platforms
    // must be able to download an asset from whatever URL we hand them.
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ]
    .map((value) => (value ?? "").trim().replace(/\/+$/, ""))
    .filter(Boolean);

  const publicUrl = candidates.find((url) => {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return !["localhost", "127.0.0.1", "0.0.0.0", "::1"].includes(host);
    } catch {
      return false;
    }
  });

  return publicUrl ?? candidates[0] ?? "";
}

/**
 * URL the browser can use to reach the proxied asset.
 *
 * Kept relative so it keeps working when the app runs on a different port
 * or domain than `NEXT_PUBLIC_APP_URL`. Server-side callers that need an
 * absolute URL go through `resolveAssetUrl`.
 */
function assetProxyUrl(id: string): string {
  return `/api/assets/file/${id}`;
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
};

export const ACCEPTED_IMAGE_TYPES = Object.keys(MIME_EXTENSIONS).filter((m) =>
  m.startsWith("image/")
);
export const ACCEPTED_VIDEO_TYPES = Object.keys(MIME_EXTENSIONS).filter((m) =>
  m.startsWith("video/")
);

export function assetKindForMime(mimeType: string): AssetKind | null {
  if (ACCEPTED_IMAGE_TYPES.includes(mimeType)) return "image";
  if (ACCEPTED_VIDEO_TYPES.includes(mimeType)) return "video";
  return null;
}

export function extensionForFile(filename: string, mimeType: string): string {
  const fromMime = MIME_EXTENSIONS[mimeType];
  if (fromMime) return fromMime;
  const ext = extname(filename).toLowerCase();
  return ext && ext.length <= 6 ? ext : ".bin";
}

export interface StoredAsset {
  storage_path: string;
  public_url: string;
  provider: "local" | "supabase" | "r2";
}

/** Reads intrinsic image dimensions (and a thumbnail-friendly ratio). */
export async function readImageDimensions(
  buffer: Buffer
): Promise<{ width: number | null; height: number | null }> {
  try {
    const meta = await sharp(buffer).metadata();
    return { width: meta.width ?? null, height: meta.height ?? null };
  } catch {
    return { width: null, height: null };
  }
}

/** Best-effort video duration via ffprobe when the binary is available. */
export async function readVideoDuration(
  filePath: string
): Promise<number | null> {
  try {
    const { stdout } = await runBinary("ffprobe", [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      filePath,
    ]);
    const parsed = JSON.parse(stdout.toString("utf8")) as {
      format?: { duration?: string };
    };
    const duration = Number(parsed.format?.duration);
    return Number.isFinite(duration) ? Math.round(duration * 10) / 10 : null;
  } catch {
    return null;
  }
}

/**
 * Runs `run` with a local path for a stored video. Remote (R2) objects are
 * downloaded to a temp file first; without this, vision analysis of uploaded
 * footage silently returned nothing whenever storage was Cloudflare R2.
 */
async function withLocalVideo<T>(
  filePath: string,
  run: (localPath: string) => Promise<T>
): Promise<T | null> {
  const local = localAssetPath(filePath) ?? (existsSync(filePath) ? filePath : null);
  if (local) return run(local);
  const remote = await readR2Object(filePath);
  if (!remote) return null;
  const tmp = join(
    tmpdir(),
    `roam-vid-${crypto.randomUUID()}${extname(filePath) || ".mp4"}`
  );
  await writeFile(tmp, remote);
  try {
    return await run(tmp);
  } finally {
    await rm(tmp, { force: true });
  }
}

async function ffmpegFrame(
  localPath: string,
  atSeconds: number
): Promise<Buffer | null> {
  try {
    const { stdout } = await runBinary("ffmpeg", [
      "-ss",
      String(Math.max(0, atSeconds)),
      "-i",
      localPath,
      "-frames:v",
      "1",
      "-f",
      "image2",
      "-vcodec",
      "png",
      "pipe:1",
    ]);
    return stdout.length > 0 ? Buffer.from(stdout) : null;
  } catch {
    return null;
  }
}

/** Runs the bundled ffmpeg with the given arguments (used by reel audio mixing). */
export async function runFfmpeg(
  args: string[]
): Promise<{ stdout: Buffer; stderr: string }> {
  return runBinary("ffmpeg", args);
}

/** Duration in seconds of an audio/video file, read through ffmpeg. */
export async function probeMediaDuration(
  filePath: string
): Promise<number | null> {
  const parse = (text: string): number | null => {
    const match = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    return match
      ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
      : null;
  };
  try {
    const { stderr } = await runBinary("ffmpeg", [
      "-hide_banner",
      "-i",
      filePath,
      "-f",
      "null",
      "-",
    ]);
    return parse(stderr);
  } catch (error) {
    const stderr =
      error && typeof error === "object" && "stderr" in error
        ? String((error as { stderr?: unknown }).stderr ?? "")
        : "";
    return parse(stderr);
  }
}

export async function videoHasAudibleAudio(filePath: string): Promise<boolean> {
  try {
    const { stderr } = await runBinary("ffmpeg", [
      "-hide_banner",
      "-i",
      filePath,
      "-map",
      "0:a:0",
      "-af",
      "volumedetect",
      "-f",
      "null",
      "-",
    ]);
    const match = stderr.match(/max_volume:\s*(-?inf|-?\d+(?:\.\d+)?)\s*dB/i);
    if (!match) {
      throw new Error("FFmpeg did not report the source audio level.");
    }
    return match[1].toLowerCase() !== "-inf" && Number(match[1]) > -90;
  } catch (error) {
    const stderr =
      error && typeof error === "object" && "stderr" in error
        ? String(error.stderr ?? "")
        : "";
    if (/matches no streams|does not contain any stream/i.test(stderr)) {
      return false;
    }
    throw new Error(
      `Could not inspect rendered source audio${stderr ? `: ${stderr.slice(-500)}` : "."}`,
      { cause: error }
    );
  }
}

/**
 * Grabs a representative frame from a video so the vision model can review
 * the footage. Returns null when ffmpeg is unavailable or the file is missing.
 */
export async function extractVideoFrame(
  filePath: string,
  atSeconds = 1
): Promise<Buffer | null> {
  return (await withLocalVideo(filePath, (p) => ffmpegFrame(p, atSeconds))) ?? null;
}

/**
 * Extracts up to 3 keyframes across a video and tiles them side-by-side into
 * a single contact sheet so the vision model can understand the full video.
 */
export async function extractVideoContactSheet(
  filePath: string,
  duration?: number | null
): Promise<Buffer | null> {
  const total = duration && duration > 1 ? duration : 6;
  const timestamps = [
    Math.min(0.5, total * 0.1),
    total * 0.45,
    Math.max(0.5, total * 0.8),
  ];

  const rawFrames = (
    (await withLocalVideo(filePath, (p) =>
      Promise.all(timestamps.map((t) => ffmpegFrame(p, t)))
    )) ?? []
  ).filter((b): b is Buffer => b !== null && b.length > 0);

  if (rawFrames.length === 0) return null;
  if (rawFrames.length === 1) return rawFrames[0];

  try {
    const tileW = 480;
    const tileH = 480;
    const resized = await Promise.all(
      rawFrames.map((buf) =>
        sharp(buf).resize(tileW, tileH, { fit: "cover" }).png().toBuffer()
      )
    );
    return await sharp({
      create: {
        width: tileW * resized.length,
        height: tileH,
        channels: 3,
        background: { r: 12, g: 12, b: 14 },
      },
    })
      .composite(
        resized.map((input, idx) => ({ input, left: idx * tileW, top: 0 }))
      )
      .png()
      .toBuffer();
  } catch {
    return rawFrames[0];
  }
}

/**
 * Persists an uploaded file.
 *
 * Cloudflare R2 is used when its credentials are configured, then Supabase
 * Storage when a service-role key is present; otherwise the file is written to
 * `data/uploads` and served by `/api/assets/file/[id]`.
 *
 * Pass `id` when the file will also become an `assets` row: the proxied
 * public URL is built from that id, so it has to match the row's primary key.
 */
export async function storeAssetFile(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  kind: AssetKind;
  /** Stable asset id (used for proxied URLs); generated when omitted. */
  id?: string;
  /** Fail instead of falling back to another storage provider. */
  requireR2?: boolean;
}): Promise<StoredAsset> {
  const id = params.id ?? crypto.randomUUID();
  const safeName = basename(params.filename).replace(/[^a-zA-Z0-9._-]/g, "_");
  const extension = extensionForFile(safeName, params.mimeType);
  const objectName = `${id}-${safeName.replace(/\.[^.]+$/, "")}${extension}`;

  const r2 = getR2Client();
  if (params.requireR2 && !r2) {
    throw new Error(
      "Cloudflare R2 is required for this upload. Configure R2_ENDPOINT, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY."
    );
  }
  if (r2) {
    const { bucket, publicBaseUrl } = getR2Config();
    const key = `assets/${objectName}`;
    try {
      await r2.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: params.buffer,
          ContentType: params.mimeType,
        })
      );
      return {
        storage_path: key,
        public_url: publicBaseUrl
          ? `${publicBaseUrl}/${key}`
          : assetProxyUrl(id),
        provider: "r2",
      };
    } catch (err) {
      if (params.requireR2) {
        throw new Error(
          `Cloudflare R2 upload failed: ${err instanceof Error ? err.message : "unknown error"}`,
          { cause: err }
        );
      }
      console.warn(
        `[assets] R2 upload failed, falling back: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      const { error: bucketError } = await admin.storage
        .createBucket(BUCKET, { public: true });
      if (bucketError && !/already exists/i.test(bucketError.message)) {
        throw bucketError;
      }
      const { error } = await admin.storage
        .from(BUCKET)
        .upload(objectName, params.buffer, {
          contentType: params.mimeType,
          upsert: false,
        });
      if (error) throw error;
      const { data } = admin.storage.from(BUCKET).getPublicUrl(objectName);
      return {
        storage_path: `${BUCKET}/${objectName}`,
        public_url: data.publicUrl,
        provider: "supabase",
      };
    } catch {
      // Storage unavailable -> local filesystem fallback below.
    }
  }

  await mkdirSync(LOCAL_UPLOAD_DIR, { recursive: true });
  const filePath = join(LOCAL_UPLOAD_DIR, objectName);
  await writeFile(filePath, params.buffer);
  return {
    storage_path: filePath,
    public_url: assetProxyUrl(id),
    provider: "local",
  };
}

/** Downloads an object from the configured R2 bucket. */
export async function readR2Object(key: string): Promise<Buffer | null> {
  const client = getR2Client();
  if (!client) return null;
  try {
    const { bucket } = getR2Config();
    const result = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: key })
    );
    if (!result.Body) return null;
    const bytes = await result.Body.transformToByteArray();
    return Buffer.from(bytes);
  } catch (err) {
    console.warn(
      `[assets] R2 read failed for ${key}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}

/**
 * Reads any asset into memory regardless of where it is stored. Used when a
 * creative needs the original bytes (vision review, compositing).
 */
export async function readAssetBytes(
  asset: Pick<Asset, "provider" | "storage_path" | "public_url">
): Promise<Buffer | null> {
  if (asset.provider === "r2") return readR2Object(asset.storage_path);
  if (asset.provider === "local") return readLocalAsset(asset.storage_path);
  if (/^https?:\/\//i.test(asset.public_url)) {
    try {
      const res = await fetch(asset.public_url);
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    } catch {
      return null;
    }
  }
  return null;
}

/** Turns a stored (possibly relative) public URL into an absolute one. */
export function resolveAssetUrl(
  asset: Pick<Asset, "public_url">
): string {
  if (/^https?:\/\//i.test(asset.public_url)) return asset.public_url;
  const base = appBaseUrl();
  if (base && asset.public_url.startsWith("/")) {
    return `${base}${asset.public_url}`;
  }
  return asset.public_url;
}

/** Reads a locally stored asset from disk. */
export async function readLocalAsset(
  storagePath: string
): Promise<Buffer | null> {
  if (!storagePath.startsWith(LOCAL_UPLOAD_DIR)) return null;
  if (!existsSync(storagePath)) return null;
  return readFile(storagePath);
}

/** Absolute path of a local asset, or null when it lives in remote storage. */
export function localAssetPath(storagePath: string): string | null {
  if (!storagePath.startsWith(LOCAL_UPLOAD_DIR)) return null;
  return existsSync(storagePath) ? storagePath : null;
}

/**
 * Runs a local binary (ffmpeg / ffprobe) and captures stdout as a buffer.
 * Returns empty output when the binary is missing or fails.
 */
async function runBinary(
  command: string,
  args: string[]
): Promise<{ stdout: Buffer; stderr: string }> {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const run = promisify(execFile);
  const executable = command === "ffmpeg" ? FFMPEG_PATH : command;
  const { stdout, stderr } = await run(executable, args, {
    encoding: "buffer",
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? []),
    stderr: String(stderr ?? ""),
  };
}

export { createReadStream, statSync };
