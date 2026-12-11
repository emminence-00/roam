import { createAsset } from "@/lib/db";
import { readAssetBytes, resolveAssetUrl, storeAssetFile } from "@/lib/assets/storage";
import type { Asset, Campaign, Creative } from "@/lib/types";

const DEFAULT_MODEL = "fal-ai/kling-video/v2.6/pro/image-to-video";

/**
 * Optional image-to-video production via fal. This is deliberately opt-in because
 * generation is billed by the provider. Without ROAM_GENERATIVE_VIDEO_ENABLED=true,
 * Roam assembles the supplied footage locally instead of silently incurring cost.
 */
export async function generateProductMotionClip(
  creative: Creative,
  campaign: Campaign,
  imageAsset: Asset
): Promise<Asset | null> {
  const key = process.env.FAL_KEY?.trim();
  if (!key || process.env.ROAM_GENERATIVE_VIDEO_ENABLED !== "true") return null;

  let imageUrl = resolveAssetUrl(imageAsset);
  if (!/^https:\/\//i.test(imageUrl)) {
    const bytes = await readAssetBytes(imageAsset);
    if (!bytes) throw new Error(`Cannot read ${imageAsset.filename} for video generation.`);
    imageUrl = `data:${imageAsset.mime_type};base64,${bytes.toString("base64")}`;
  }

  const model = (process.env.FAL_VIDEO_MODEL?.trim() || DEFAULT_MODEL).replace(/^\/+|\/+$/g, "");
  const prompt = [
    `Create a realistic, premium product-commercial motion shot for ${campaign.product_name}.`,
    `Creative direction: ${creative.payload.production_notes || creative.payload.hook}.`,
    `Shot direction: ${creative.payload.scene_plan?.[0]?.shot || "A clean hero product shot"}.`,
    `Action: ${creative.payload.scene_plan?.[0]?.action || "Subtle camera movement that reveals the product's real visible details"}.`,
    "Preserve the product identity, proportions, labels, logo and physical details from the reference image. Do not invent extra parts, text, packaging or claims. No captions, no watermark, no additional logos.",
    "Natural realistic lighting, controlled camera movement, polished commercial cinematography.",
  ].join(" ").slice(0, 1800);

  const submit = await fetch(`https://queue.fal.run/${model}`, {
    method: "POST",
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      start_image_url: imageUrl,
      duration: "5",
      generate_audio: false,
      enable_safety_checker: true,
      negative_prompt: "distorted product, altered logo, misspelled text, extra objects, warped geometry, blurry, low quality, watermark",
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!submit.ok) throw new Error(`Video generation request failed (${submit.status}): ${(await submit.text()).slice(0, 400)}`);
  const queued = await submit.json() as { request_id?: string; status_url?: string; response_url?: string };
  if (!queued.request_id) throw new Error("Video provider did not return a request ID.");

  const statusUrl = queued.status_url || `https://queue.fal.run/${model}/requests/${queued.request_id}/status`;
  const resultUrl = queued.response_url || `https://queue.fal.run/${model}/requests/${queued.request_id}`;
  const deadline = Date.now() + 210_000;
  let completed = false;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const statusResponse = await fetch(statusUrl, {
      headers: { Authorization: `Key ${key}` },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (!statusResponse.ok) throw new Error(`Video provider status check failed (${statusResponse.status}).`);
    const status = await statusResponse.json() as { status?: string; error?: string };
    if (status.status === "COMPLETED") { completed = true; break; }
    if (status.status === "FAILED") throw new Error(status.error || "Video generation failed at the provider.");
  }
  if (!completed) throw new Error("Video generation timed out. The job may still be processing at the provider.");

  const resultResponse = await fetch(resultUrl, {
    headers: { Authorization: `Key ${key}` },
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  if (!resultResponse.ok) throw new Error(`Could not retrieve generated video (${resultResponse.status}).`);
  const result = await resultResponse.json() as { video?: { url?: string; content_type?: string } };
  const videoUrl = result.video?.url;
  if (!videoUrl) throw new Error("Video provider completed without returning a video URL.");
  const parsed = new URL(videoUrl);
  if (parsed.protocol !== "https:" || !(parsed.hostname === "fal.media" || parsed.hostname.endsWith(".fal.media"))) {
    throw new Error("Video provider returned an unexpected media host.");
  }
  const download = await fetch(videoUrl, { signal: AbortSignal.timeout(60_000), cache: "no-store" });
  if (!download.ok) throw new Error(`Generated video download failed (${download.status}).`);
  const buffer = Buffer.from(await download.arrayBuffer());
  if (buffer.length < 20_000 || buffer.length > 150 * 1024 * 1024) throw new Error("Generated video has an unexpected file size.");

  const id = crypto.randomUUID();
  const filename = `roam-generated-${creative.id}.mp4`;
  const stored = await storeAssetFile({ id, buffer, filename, mimeType: "video/mp4", kind: "video" });
  return createAsset({
    id,
    campaign_id: campaign.id,
    kind: "video",
    filename,
    mime_type: "video/mp4",
    bytes: buffer.length,
    width: null,
    height: null,
    storage_path: stored.storage_path,
    public_url: stored.public_url,
    provider: stored.provider,
  });
}
