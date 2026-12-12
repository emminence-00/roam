import { cpus, tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { readAssetBytes, storeAssetFile } from "@/lib/assets/storage";
import { createAsset, updateCreative } from "@/lib/db";
import { renderAdImage, type AdFormat } from "@/lib/creative/render";
import { REEL_FPS } from "../../remotion/config";
import type { ReelProps, ReelScene } from "../../remotion/types";
import type { AdStyle, Asset, Campaign, Creative } from "@/lib/types";

export type VideoFormat = "story" | "landscape";

const REMOTION_BUNDLE_DIR = join(process.cwd(), ".remotion", "bundle");

function parseScript(script: string | undefined): string[] {
  if (!script) return [];
  return script
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((line) =>
      line
        .replace(/^\s*(?:\d+[.)]\s*|(?:hook|opening|reveal|detail|payoff|cta|voiceover|vo)\s*[:\-—]\s*)/i, "")
        .trim()
    )
    .filter(Boolean)
    .slice(0, 4);
}

function extractScenes(creative: Creative, campaign: Campaign): ReelScene[] {
  const payload = creative.payload;
  const script = parseScript(payload.script);
  const firstCaption = script[0];
  const secondCaption = script[1];
  const thirdCaption = script[2];
  const finalCaption = script[3];
  const hook = (
    payload.tease ||
    payload.hook ||
    firstCaption ||
    campaign.product_name
  ).trim();
  const reveal = (
    payload.reveal ||
    payload.on_screen_text?.[0] ||
    secondCaption ||
    payload.caption.split(/[.!?\n]/)[0] ||
    `Meet ${campaign.product_name}`
  ).trim();
  const detail = (
    payload.on_screen_text?.[1] ||
    campaign.offer ||
    payload.why_it_works ||
    thirdCaption ||
    "Built to notice in person"
  ).trim();
  const payoff = (
    payload.payoff ||
    payload.cta ||
    finalCaption ||
    `Try ${campaign.product_name}`
  ).trim();
  const accent = payload.accent_callout?.trim();
  const offer = campaign.offer?.trim();

  return [
    { headline: hook, caption: firstCaption || hook, accent: accent || offer || undefined },
    { headline: reveal, caption: secondCaption || reveal },
    { headline: detail, caption: thirdCaption || detail, accent: offer || undefined },
    {
      headline: payoff,
      caption: finalCaption || payoff,
      accent: (payload.cta || "SAVE THIS").toUpperCase().slice(0, 28),
      closing: true,
    },
  ];
}

function assetUrl(asset: Asset, origin: string): string {
  return new URL(`/api/assets/file/${encodeURIComponent(asset.id)}`, origin).toString();
}

function compositionId(creative: Creative, format: VideoFormat): string {
  if (format === "landscape") return "YouTubeLandscape";
  if (creative.platform === "instagram") return "InstagramReel";
  if (creative.platform === "tiktok") return "TikTokReel";
  return "YouTubeShort";
}

/**
 * Renders a platform-ready Remotion reel from the AI script and product asset,
 * then stores the MP4 through the same asset storage path as other creatives.
 */
export async function renderCreativeReel(
  creative: Creative,
  campaign: Campaign,
  productAsset: Asset | null,
  options: { format?: VideoFormat; style?: AdStyle; origin?: string } = {}
): Promise<{ creative: Creative; videoAsset: Asset; durationSec: number }> {
  const format: VideoFormat =
    options.format ?? (creative.platform === "youtube" ? "landscape" : "story");
  if (!existsSync(join(REMOTION_BUNDLE_DIR, "index.html"))) {
    throw new Error(
      "The Remotion reel bundle is missing. Run `npm run remotion:bundle` and restart the app."
    );
  }

  const origin =
    options.origin || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const workDir = await mkdtemp(join(tmpdir(), "roam-remotion-"));

  try {
    const adFrame = await renderAdImage({
      campaign,
      creative,
      productAsset,
      format: format as AdFormat,
      style: options.style,
    });
    const adCardSrc = `data:image/png;base64,${adFrame.buffer.toString("base64")}`;
    const productImage =
      productAsset?.kind === "image" ? await readAssetBytes(productAsset) : null;
    const productSrc =
      productAsset?.kind === "image" && productImage
        ? `data:${productAsset.mime_type};base64,${productImage.toString("base64")}`
        : productAsset
          ? assetUrl(productAsset, origin)
          : adCardSrc;
    const inputProps: ReelProps = {
      brandName: campaign.product_name,
      platform: creative.platform,
      productName: campaign.product_name,
      productSrc,
      productKind: productAsset?.kind ?? "image",
      adCardSrc,
      offer: campaign.offer,
      cta: creative.payload.cta || "Discover it",
      scenes: extractScenes(creative, campaign),
    };
    const serveUrl = REMOTION_BUNDLE_DIR;
    const id = compositionId(creative, format);
    const composition = await selectComposition({
      serveUrl,
      id,
      inputProps,
    });
    const outputPath = join(workDir, `reel-${creative.id}-${format}.mp4`);

    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      audioCodec: "aac",
      pixelFormat: "yuv420p",
      crf: 20,
      concurrency: Math.min(4, Math.max(1, cpus().length)),
      enforceAudioTrack: true,
      logLevel: "error",
      timeoutInMilliseconds: 120_000,
      outputLocation: outputPath,
      inputProps,
    });

    const mp4Buffer = await readFile(outputPath);
    const assetId = crypto.randomUUID();
    const filename = `reel-${creative.id}-${format}.mp4`;
    const stored = await storeAssetFile({
      id: assetId,
      buffer: mp4Buffer,
      filename,
      mimeType: "video/mp4",
      kind: "video",
    });
    const videoAsset = await createAsset({
      id: assetId,
      campaign_id: campaign.id,
      kind: "video",
      filename,
      mime_type: "video/mp4",
      bytes: mp4Buffer.length,
      width: composition.width,
      height: composition.height,
      storage_path: stored.storage_path,
      public_url: stored.public_url,
      provider: stored.provider,
    });
    const durationSec = composition.durationInFrames / REEL_FPS;
    const payload = { ...creative.payload };
    delete payload.rendered_audio_mode;
    delete payload.production_qa;
    const updated = await updateCreative(creative.id, {
      payload: {
        ...payload,
        rendered_video_id: videoAsset.id,
        rendered_video_url: videoAsset.public_url,
        rendered_video_format: format,
        rendered_video_duration: durationSec,
      },
    });

    return { creative: updated, videoAsset, durationSec };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
