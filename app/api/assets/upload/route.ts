import { NextResponse } from "next/server";
import { createAsset, getAsset } from "@/lib/db";
import {
  ACCEPTED_IMAGE_TYPES,
  ACCEPTED_VIDEO_TYPES,
  assetKindForMime,
  readImageDimensions,
  readVideoDuration,
  storeAssetFile,
} from "@/lib/assets/storage";

export const dynamic = "force-dynamic";

const MAX_BYTES = 200 * 1024 * 1024; // 200 MB

/**
 * Accepts a real product file (photo or raw footage) and stores it.
 * Multipart form: `file` (required), `campaign_id` (optional).
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    const campaignIdRaw = form.get("campaign_id");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "file is required" }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: "file is empty" }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: `File is larger than ${Math.round(MAX_BYTES / 1024 / 1024)} MB` },
        { status: 413 }
      );
    }

    const mimeType = (file.type || "application/octet-stream").toLowerCase();
    const kind = assetKindForMime(mimeType);
    if (!kind) {
      return NextResponse.json(
        {
          error: `Unsupported media type "${mimeType}". Upload one of: ${[
            ...ACCEPTED_IMAGE_TYPES,
            ...ACCEPTED_VIDEO_TYPES,
          ].join(", ")}`,
        },
        { status: 415 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const assetId = crypto.randomUUID();
    const stored = await storeAssetFile({
      id: assetId,
      buffer,
      filename: file.name || `upload${kind === "video" ? ".mp4" : ".jpg"}`,
      mimeType,
      kind,
    });

    const dimensions =
      kind === "image"
        ? await readImageDimensions(buffer)
        : { width: null, height: null };

    const duration = kind === "video" ? await readVideoDuration(stored.storage_path) : null;

    const asset = await createAsset({
      id: assetId,
      campaign_id:
        typeof campaignIdRaw === "string" && campaignIdRaw.trim()
          ? campaignIdRaw.trim()
          : null,
      kind,
      filename: file.name || "upload",
      mime_type: mimeType,
      bytes: file.size,
      width: dimensions.width,
      height: dimensions.height,
      storage_path: stored.storage_path,
      public_url: stored.public_url,
      provider: stored.provider,
    });

    return NextResponse.json({ asset: { ...asset, duration_sec: duration } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload failed" },
      { status: 500 }
    );
  }
}
