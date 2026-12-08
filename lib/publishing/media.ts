import sharp from "sharp";
import { storeAssetFile } from "@/lib/assets/storage";
import { createAsset } from "@/lib/db";
import { isPublicUrl, readMediaBytes, requirePublicUrl } from "./http";

/**
 * Returns a URL the platform can download.
 *
 * Instagram and TikTok photo posts only accept public URLs. When Roam only has
 * a local file (the default storage fallback), the bytes are copied into the
 * configured object store and served through `/api/assets/file/[id]`.
 *
 * Instagram also requires JPEG for photos, so `convertToJpeg` re-encodes PNG
 * and WebP creatives before publishing.
 */
export async function publishableMediaUrl(params: {
  media: string;
  mimeType: string;
  kind: "image" | "video";
  platform: string;
  convertToJpeg?: boolean;
}): Promise<string> {
  const shouldConvert =
    params.convertToJpeg === true &&
    params.kind === "image" &&
    params.mimeType !== "image/jpeg";

  if (isPublicUrl(params.media) && !shouldConvert) {
    return params.media;
  }

  const bytes = await readMediaBytes(params.media);
  let buffer = bytes;
  let mimeType = params.mimeType;
  let extension = params.kind === "video" ? "mp4" : "jpg";

  if (shouldConvert) {
    buffer = await sharp(bytes).jpeg({ quality: 90 }).toBuffer();
    mimeType = "image/jpeg";
    extension = "jpg";
  } else if (params.kind === "image" && mimeType === "image/png") {
    buffer = await sharp(bytes).jpeg({ quality: 90 }).toBuffer();
    mimeType = "image/jpeg";
    extension = "jpg";
  } else {
    extension = params.kind === "video" ? "mp4" : "jpg";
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

  return requirePublicUrl(stored.public_url, params.platform);
}
