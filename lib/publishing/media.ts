import sharp from "sharp";
import { resolveAssetUrl, storeAssetFile } from "@/lib/assets/storage";
import { createAsset } from "@/lib/db";
import { isPublicUrl, readMediaBytes, requirePublicUrl } from "./http";

const PLATFORM_IMAGE_SPECS: Record<
  string,
  { maxWidth: number; maxBytes: number; minRatio?: number; maxRatio?: number }
> = {
  instagram: {
    maxWidth: 1440,
    maxBytes: 8 * 1024 * 1024,
    minRatio: 0.8, // 4:5 portrait feed minimum
    maxRatio: 1.91, // 1.91:1 landscape maximum
  },
  tiktok: {
    // TikTok rejects PULL_FROM_URL photos wider than 1080px with picture_size_check_failed.
    maxWidth: 1080,
    maxBytes: 20 * 1024 * 1024,
  },
};

/**
 * Optimizes an image for a target platform (inspired by TryPost's MediaOptimizer):
 * - Re-encodes to JPEG
 * - Fits out-of-range Instagram feed aspect ratios onto a 4:5 blurred canvas
 * - Caps width (1080px TikTok, 1440px Instagram)
 * - Iteratively scales down dimensions by 10% if over byte budget
 */
async function optimizeImageForPlatform(
  bytes: Buffer,
  platform: string
): Promise<{ buffer: Buffer; mimeType: string; extension: string }> {
  const spec = PLATFORM_IMAGE_SPECS[platform.toLowerCase()];
  const meta = await sharp(bytes).metadata();
  let working = bytes;

  // If Instagram receives a portrait photo taller than 4:5 (e.g. 9:16),
  // fit it onto a 1080x1350 (4:5) blurred canvas so Graph API doesn't reject with 2207009.
  if (
    spec?.minRatio &&
    spec?.maxRatio &&
    meta.width &&
    meta.height
  ) {
    const ratio = meta.width / meta.height;
    if (ratio < spec.minRatio || ratio > spec.maxRatio) {
      const targetW = 1080;
      const targetH = ratio < spec.minRatio ? 1350 : 1080;
      const bg = await sharp(working)
        .resize(targetW, targetH, { fit: "cover" })
        .blur(32)
        .modulate({ brightness: 0.72 })
        .toBuffer();
      const fg = await sharp(working)
        .resize(targetW, targetH, { fit: "inside" })
        .toBuffer();
      working = await sharp(bg)
        .composite([{ input: fg, gravity: "center" }])
        .jpeg({ quality: 92 })
        .toBuffer();
    }
  }

  const currentMeta = await sharp(working).metadata();
  let width = currentMeta.width ?? spec?.maxWidth ?? 1080;
  let height = currentMeta.height ?? 1080;

  if (spec?.maxWidth && width > spec.maxWidth) {
    const scale = spec.maxWidth / width;
    width = spec.maxWidth;
    height = Math.max(1, Math.round(height * scale));
    working = await sharp(working)
      .resize(width, height, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 92 })
      .toBuffer();
  } else {
    working = await sharp(working).jpeg({ quality: 92 }).toBuffer();
  }

  if (spec?.maxBytes) {
    while (working.length > spec.maxBytes && width >= 200 && height >= 200) {
      width = Math.max(100, Math.round(width * 0.9));
      height = Math.max(100, Math.round(height * 0.9));
      working = await sharp(working)
        .resize(width, height, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 90 })
        .toBuffer();
    }
  }

  return { buffer: working, mimeType: "image/jpeg", extension: "jpg" };
}

/**
 * Returns a URL the platform can download.
 *
 * Instagram and TikTok photo posts only accept public URLs. When Roam only has
 * a local file (the default storage fallback), the bytes are copied into the
 * configured object store and served through `/api/assets/file/[id]`.
 *
 * Images are always normalized (JPEG, max width, aspect-ratio guard, byte budget)
 * before publishing so provider rejections like TikTok's `picture_size_check_failed`
 * or Instagram's `2207004` / `2207009` are avoided.
 */
export async function publishableMediaUrl(params: {
  media: string;
  mimeType: string;
  kind: "image" | "video";
  platform: string;
  convertToJpeg?: boolean;
}): Promise<string> {
  const needsImageOptimization =
    params.kind === "image" &&
    (params.convertToJpeg === true ||
      Boolean(PLATFORM_IMAGE_SPECS[params.platform.toLowerCase()]));

  if (isPublicUrl(params.media) && !needsImageOptimization) {
    return params.media;
  }

  const bytes = await readMediaBytes(params.media);
  let buffer = bytes;
  let mimeType = params.mimeType;
  let extension = params.kind === "video" ? "mp4" : "jpg";

  if (params.kind === "image") {
    const optimized = await optimizeImageForPlatform(bytes, params.platform);
    buffer = optimized.buffer;
    mimeType = optimized.mimeType;
    extension = optimized.extension;
  }

  const id = crypto.randomUUID();
  const filename = `publish-${Date.now()}.${extension}`;
  const stored = await storeAssetFile({
    id,
    buffer,
    filename,
    mimeType,
    kind: params.kind,
  });

  // When object storage has no public base URL the asset is served through
  // `/api/assets/file/[id]`, which needs a matching `assets` row. Persisting it
  // keeps that URL resolvable for the provider.
  await createAsset({
    id,
    campaign_id: null,
    kind: params.kind,
    filename,
    mime_type: mimeType,
    bytes: buffer.length,
    width: null,
    height: null,
    storage_path: stored.storage_path,
    public_url: stored.public_url,
    provider: stored.provider,
  });

  return requirePublicUrl(
    // Object storage without a public base returns a relative proxy path.
    // Make it absolute before validating, so providers can download it.
    resolveAssetUrl({ public_url: stored.public_url }),
    params.platform
  );
}
