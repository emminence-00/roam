import sharp, { type Sharp } from "sharp";
import { readAssetBytes, storeAssetFile } from "@/lib/assets/storage";
import { createAsset, updateCreative } from "@/lib/db";
import type { Asset, Campaign, Creative } from "@/lib/types";

export type AdFormat = "story" | "feed" | "landscape";

export const AD_FORMATS: Record<AdFormat, { width: number; height: number; label: string }> = {
  story: { width: 1080, height: 1920, label: "Story / Reel 9:16" },
  feed: { width: 1080, height: 1080, label: "Feed 1:1" },
  landscape: { width: 1280, height: 720, label: "YouTube thumbnail 16:9" },
};

function escapeXml(value: string): string {
  const amp = String.fromCharCode(38);
  return value
    .replace(/&/g, amp + "amp;")
    .replace(/</g, amp + "lt;")
    .replace(/>/g, amp + "gt;")
    .replace(/"/g, amp + "quot;")
    .replace(/'/g, amp + "apos;");
}

/** Greedy word wrap used to lay out headlines inside the canvas. */
export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && current) lines.push(current);
  if (lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (last && lines.join(" ").length < text.length) {
      lines[maxLines - 1] = `${last.slice(0, Math.max(0, maxChars - 1))}…`;
    }
  }
  return lines;
}

function svgTextLines(
  lines: string[],
  x: number,
  y: number,
  fontSize: number,
  lineHeight: number,
  options: { fill?: string; weight?: number; anchor?: string } = {}
): string {
  const { fill = "#ffffff", weight = 800, anchor = "start" } = options;
  return lines
    .map(
      (line, index) =>
        `<text x="${x}" y="${y + index * lineHeight}" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${escapeXml(line)}</text>`
    )
    .join("\n");
}

/**
 * Rough average glyph width as a fraction of the font size, used to keep
 * text inside the canvas instead of guessing a character count.
 */
const GLYPH_RATIO = 0.58;

export interface RenderAdOptions {
  campaign: Campaign;
  creative: Creative;
  productAsset: Asset | null;
  format: AdFormat;
  brandColor?: string;
}

export interface RenderedAd {
  buffer: Buffer;
  width: number;
  height: number;
  mimeType: string;
}

/**
 * Renders a real ad image: the uploaded product photo composited with the
 * generated hook, CTA and branding. This is the asset Roam publishes.
 */
export async function renderAdImage(options: RenderAdOptions): Promise<RenderedAd> {
  const { campaign, creative, productAsset, format } = options;
  const { width, height } = AD_FORMATS[format];
  const brandColor = options.brandColor ?? "#f97316";

  let base: Sharp;
  const productImage =
    productAsset && productAsset.kind === "image"
      ? await readAssetBytes(productAsset)
      : null;
  if (productImage) {
    base = sharp(productImage).resize(width, height, { fit: "cover" });
  } else {
    base = sharp({
      create: {
        width,
        height,
        channels: 3,
        background: { r: 17, g: 17, b: 19 },
      },
    });
  }

  const padding = Math.round(width * 0.075);
  const available = width - padding * 2;

  /* ------------------------------------------------------------ brand line */

  const brandFontSize = isSmall(format) ? 34 : 42;
  const brandMaxChars = Math.max(10, Math.floor(available / (brandFontSize * GLYPH_RATIO)));
  const brandLines = wrapText(
    campaign.name || campaign.product_name,
    brandMaxChars,
    2
  );

  /* -------------------------------------------------------------- headline */

  const headlineSize = format === "landscape" ? 88 : format === "feed" ? 84 : 104;
  const headlineMaxChars = Math.max(
    8,
    Math.floor(available / (headlineSize * GLYPH_RATIO))
  );
  const headlineLines = wrapText(
    creative.payload.hook || campaign.product_name,
    headlineMaxChars,
    format === "landscape" ? 3 : 4
  );
  const lineHeight = Math.round(headlineSize * 1.14);

  /* ------------------------------------------------------------------- cta */

  const cta = (creative.payload.cta ?? "").trim();
  const ctaFontSize = format === "landscape" ? 34 : 40;
  const ctaMaxChars = Math.max(
    8,
    Math.floor((available - 96) / (ctaFontSize * GLYPH_RATIO))
  );
  const ctaLines = wrapText(cta, ctaMaxChars, 2);
  const ctaText = ctaLines.join(" ");
  const ctaHeight = ctaFontSize + 36;
  const ctaWidth = Math.min(
    available,
    Math.round(ctaText.length * ctaFontSize * GLYPH_RATIO + 72)
  );

  /* -------------------------------------------------------- vertical layout */

  const ctaBlock = ctaText ? ctaHeight + Math.round(padding * 0.5) : 0;

  // The headline block sits above the CTA, anchored to the bottom of the
  // safe area. `headlineBottom` is the baseline of the LAST line.
  const bottomSafe = height - padding;
  const headlineBottom = bottomSafe - ctaBlock - Math.round(padding * 0.35);
  const headlineBaseline =
    headlineBottom - (headlineLines.length - 1) * lineHeight;

  // Keep the headline inside the canvas even when it is very long.
  const minHeadlineBaseline =
    padding +
    brandLines.length * (brandFontSize + 8) +
    24 +
    headlineSize;
  const headlineBaselineY = Math.max(headlineBaseline, minHeadlineBaseline);

  const brandBaseline = padding + brandFontSize;
  const ctaTop = bottomSafe - ctaHeight;

  const overlay = `
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="${format === "landscape" ? 0.4 : 0.28}"/>
      <stop offset="35%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="70%" stop-color="#000000" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.94"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#scrim)"/>
  <rect x="0" y="0" width="${width}" height="${Math.round(height * 0.012)}" fill="${brandColor}"/>
  ${svgTextLines(brandLines, padding, brandBaseline, brandFontSize, brandFontSize + 8, {
    fill: "#ffffff",
    weight: 700,
  })}
  ${svgTextLines(headlineLines, padding, headlineBaselineY, headlineSize, lineHeight, {
    fill: "#ffffff",
    weight: 800,
  })}
  ${
    ctaText
      ? `<rect x="${padding}" y="${ctaTop}" width="${ctaWidth}" height="${ctaHeight}" rx="${Math.round(
          ctaHeight / 2
        )}" fill="${brandColor}"/>
         ${svgTextLines(
           [ctaText],
           padding + 36,
           ctaTop + Math.round(ctaHeight * 0.64),
           ctaFontSize,
           ctaFontSize,
           { fill: "#0a0a0a", weight: 800 }
         )}`
      : ""
  }
</svg>`;

  const buffer = await base
    .composite([{ input: Buffer.from(overlay), top: 0, left: 0 }])
    .png({ compressionLevel: 9 })
    .toBuffer();

  return { buffer, width, height, mimeType: "image/png" };
}

function isSmall(format: AdFormat): boolean {
  return format === "landscape";
}

/**
 * Picks the ad format that fits a platform.
 *
 * Reels and Shorts want vertical, the feed wants square, YouTube wants wide.
 */
export function formatForPlatform(
  platform: string
): AdFormat {
  if (platform === "youtube") return "landscape";
  if (platform === "tiktok") return "story";
  return "feed";
}

/**
 * Renders the ad image for a creative, stores it as an asset and points the
 * creative at it.
 *
 * Both the interactive canvas and the background publisher use this, so the
 * image that goes live is always the one the user reviewed.
 */
export async function renderCreativeAd(
  creative: Creative,
  campaign: Campaign,
  productAsset: Asset | null,
  format?: AdFormat
): Promise<Creative> {
  const targetFormat = format ?? formatForPlatform(creative.platform);

  const rendered = await renderAdImage({
    campaign,
    creative,
    productAsset,
    format: targetFormat,
  });

  // The asset id has to be shared between storage and the database row,
  // otherwise the proxied public URL points at a row that does not exist.
  const assetId = crypto.randomUUID();

  const stored = await storeAssetFile({
    id: assetId,
    buffer: rendered.buffer,
    filename: `ad-${creative.id}-${targetFormat}.png`,
    mimeType: "image/png",
    kind: "image",
  });

  const asset = await createAsset({
    id: assetId,
    campaign_id: campaign.id,
    kind: "image",
    filename: `ad-${creative.id}-${targetFormat}.png`,
    mime_type: "image/png",
    bytes: rendered.buffer.length,
    width: rendered.width,
    height: rendered.height,
    storage_path: stored.storage_path,
    public_url: stored.public_url,
    provider: stored.provider,
  });

  return updateCreative(creative.id, {
    payload: {
      ...creative.payload,
      rendered_asset_id: asset.id,
      rendered_url: asset.public_url,
      rendered_format: targetFormat,
    },
  });
}
