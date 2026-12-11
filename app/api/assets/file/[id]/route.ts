import { NextResponse } from "next/server";
import { getAsset } from "@/lib/db";
import {
  localAssetPath,
  readLocalAsset,
  readR2Object,
} from "@/lib/assets/storage";

export const dynamic = "force-dynamic";

/**
 * Serves stored uploads that do not have their own public URL.
 * Supabase Storage returns a public URL, so we redirect to it; R2 objects are
 * streamed through this route unless R2_PUBLIC_BASE_URL is configured.
 * The asset id is the key, so URLs stay stable across restarts.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const asset = await getAsset(id);
  if (!asset) {
    return NextResponse.json({ error: "Asset not found" }, { status: 404 });
  }

  if (asset.provider === "supabase" && asset.public_url.startsWith("http")) {
    return NextResponse.redirect(asset.public_url);
  }

  let buffer: Buffer | null = null;
  if (asset.provider === "r2") {
    buffer = await readR2Object(asset.storage_path);
  } else {
    const localPath = localAssetPath(asset.storage_path);
    if (!localPath) {
      return NextResponse.json({ error: "Asset file is missing" }, { status: 404 });
    }
    buffer = await readLocalAsset(localPath);
  }

  if (!buffer) {
    return NextResponse.json({ error: "Asset file is missing" }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": asset.mime_type,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Length": String(buffer.length),
    },
  });
}
