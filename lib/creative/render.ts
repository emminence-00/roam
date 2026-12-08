import sharp, { type Sharp } from "sharp";
import { readAssetBytes } from "@/lib/assets/storage";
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

  const hook = creative.payload.hook || campaign.product_name;
  const isLandscape = format === "landscape";
  const headlineSize = isLandscape ? 92 : 104;
  const maxChars = isLandscape ? 26 : 22;
  const headline = wrapText(hook, maxChars, isLandscape ? 3 : 4);

  const brand = campaign.name || campaign.product_name;
  const cta = creative.payload.cta ?? "";

  const padding = Math.round(width * 0.075);
  const headlineY = isLandscape ? height * 0.56 : height * 0.66;
  const lineHeight = Math.round(headlineSize * 1.14);

  const overlay = `
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000000" stop-opacity="${isLandscape ? 0.35 : 0.25}"/>
      <stop offset="40%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.92"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#scrim)"/>
  <rect x="0" y="0" width="${width}" height="${Math.round(height * 0.012)}" fill="${brandColor}"/>
  ${svgTextLines([brand], padding, padding + 44, 42, 48, {
    fill: "#ffffff",
    weight: 700,
  })}
  ${svgTextLines(headline, padding, headlineY, headlineSize, lineHeight, {
    fill: "#ffffff",
    weight: 800,
  })}
  ${
    cta
      ? `<rect x="${padding}" y="${height - padding - 96}" width="${Math.min(
          width - padding * 2,
          Math.round(cta.length * 30 + 80)
        )}" height="96" rx="48" fill="${brandColor}"/>
         ${svgTextLines([cta], padding + 40, height - padding - 30, 42, 48, {
           fill: "#0a0a0a",
           weight: 800,
         })}`
      : ""
  }
</svg>`;

  const buffer = await base
    .composite([{ input: Buffer.from(overlay), top: 0, left: 0 }])
    .png({ compressionLevel: 9 })
    .toBuffer();

  return { buffer, width, height, mimeType: "image/png" };
}
