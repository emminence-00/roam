import sharp, { type OverlayOptions, type Sharp } from "sharp";
import { readAssetBytes, storeAssetFile } from "@/lib/assets/storage";
import { createAsset, updateCreative } from "@/lib/db";
import type { AdStyle, Asset, Campaign, Creative } from "@/lib/types";

export type AdFormat = "story" | "portrait" | "feed" | "landscape";

export const AD_FORMATS: Record<
  AdFormat,
  { width: number; height: number; label: string }
> = {
  story: { width: 1080, height: 1920, label: "Story / Reel 9:16" },
  portrait: { width: 1080, height: 1350, label: "Feed 4:5" },
  feed: { width: 1080, height: 1080, label: "Feed 1:1" },
  landscape: { width: 1280, height: 720, label: "YouTube thumbnail 16:9" },
};

export const AD_STYLES: Record<
  AdStyle,
  {
    label: string;
    bg: string;
    text: string;
    muted: string;
    accent: string;
    accentText: string;
    hairline: string;
    radius: number;
    fullBleed: boolean;
  }
> = {
  editorial: {
    label: "Editorial",
    bg: "#f3f0e8",
    text: "#0a0a0b",
    muted: "#68625a",
    accent: "#315d93",
    accentText: "#fafaf8",
    hairline: "#d8d2c5",
    radius: 6,
    fullBleed: false,
  },
  swiss: {
    label: "Swiss",
    bg: "#fafaf8",
    text: "#0a0a0a",
    muted: "#737373",
    accent: "#002fa7",
    accentText: "#fafaf8",
    hairline: "#d8d8d4",
    radius: 0,
    fullBleed: false,
  },
  noir: {
    label: "Noir",
    bg: "#0e0d0c",
    text: "#ece2cf",
    muted: "#9a8c75",
    accent: "#d4a04a",
    accentText: "#0e0d0c",
    hairline: "#332d25",
    radius: 4,
    fullBleed: true,
  },
  bold: {
    label: "Bold",
    bg: "#111113",
    text: "#ffffff",
    muted: "#d4d4d8",
    accent: "#ff6b35",
    accentText: "#0a0a0a",
    hairline: "#27272a",
    radius: 999,
    fullBleed: true,
  },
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
export function wrapText(
  text: string,
  maxChars: number,
  maxLines: number
): string[] {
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
  options: {
    fill?: string;
    weight?: number;
    anchor?: string;
    family?: string;
    letterSpacing?: string;
  } = {}
): string {
  const {
    fill = "#ffffff",
    weight = 700,
    anchor = "start",
    family = "Helvetica Neue, Helvetica, Arial, sans-serif",
    letterSpacing,
  } = options;
  const lsAttr = letterSpacing ? ` letter-spacing="${letterSpacing}"` : "";
  return lines
    .map(
      (line, index) =>
        `<text x="${x}" y="${y + index * lineHeight}" font-family="${family}" font-size="${fontSize}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${lsAttr}>${escapeXml(line)}</text>`
    )
    .join("\n");
}

/** Rough average glyph width as a fraction of font size. */
const GLYPH_RATIO = 0.56;

export interface RenderAdOptions {
  campaign: Campaign;
  creative: Creative;
  productAsset: Asset | null;
  format: AdFormat;
  style?: AdStyle;
  brandColor?: string;
}

export interface RenderedAd {
  buffer: Buffer;
  width: number;
  height: number;
  mimeType: string;
  style: AdStyle;
}

function resolveStyle(options: RenderAdOptions): AdStyle {
  if (options.style && AD_STYLES[options.style]) return options.style;
  const fromPayload = options.creative.payload.rendered_style ?? options.creative.payload.visual_style;
  if (fromPayload && AD_STYLES[fromPayload]) return fromPayload;
  if (options.creative.platform === "youtube") return "noir";
  if (options.creative.platform === "tiktok") return "bold";
  return "editorial";
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 243, g: 240, b: 232 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

/**
 * Framed card composition (Editorial / Swiss) adapted from Easel's layout laws:
 * - Zero dead empty bands: top kicker + framed product shot + headline + subline + CTA
 * - Crisp hairlines and tabular metadata instead of blurry shadows or AI gradients
 * - Landscape 16:9 uses an asymmetric two-column editorial split
 */
async function renderFramedCard(
  options: RenderAdOptions,
  styleKey: AdStyle,
  productImage: Buffer | null
): Promise<RenderedAd> {
  const { campaign, creative, format } = options;
  const { width, height } = AD_FORMATS[format];
  const palette = AD_STYLES[styleKey];
  const accent = options.brandColor ?? palette.accent;
  const serifFamily = "Georgia, Times New Roman, serif";
  const sansFamily = "Helvetica Neue, Helvetica, Arial, sans-serif";
  const monoFamily = "Menlo, Monaco, Courier New, monospace";
  const headingFamily = styleKey === "editorial" ? serifFamily : sansFamily;

  const pad = Math.round(width * 0.068);
  const topSafe = format === "story" ? Math.round(height * 0.06) : pad;
  const bottomSafe = format === "story" ? Math.round(height * 0.14) : pad;
  const bgRgb = hexToRgb(palette.bg);

  const base: Sharp = sharp({
    create: { width, height, channels: 3, background: bgRgb },
  });

  const brandName = (campaign.name || campaign.product_name).trim();
  const hookText =
    (format === "landscape"
      ? creative.payload.thumbnail_text || creative.payload.hook
      : creative.payload.hook) || campaign.product_name;
  const subline =
    (creative.payload.on_screen_text?.[1] ??
      creative.payload.on_screen_text?.[0] ??
      campaign.offer ??
      "")
      .trim();
  const ctaText = (creative.payload.cta ?? "Learn more").trim();

  if (format === "landscape") {
    // 16:9 YouTube thumbnail split: left editorial typography, right framed photo
    const photoW = Math.round(width * 0.44);
    const photoH = height - pad * 2;
    const photoX = width - pad - photoW;
    const photoY = pad;
    const textColW = photoX - pad * 1.6;

    const composites: OverlayOptions[] = [];
    if (productImage) {
      const resized = await sharp(productImage)
        .resize(photoW, photoH, { fit: "cover" })
        .png()
        .toBuffer();
      composites.push({ input: resized, left: photoX, top: photoY });
    }

    const kickerY = pad + 26;
    const headlineSize = 60;
    const headlineLines = wrapText(
      hookText,
      Math.max(10, Math.floor(textColW / (headlineSize * GLYPH_RATIO))),
      4
    );
    const headlineLineH = Math.round(headlineSize * 1.12);
    const headlineY = kickerY + 72;

    const subLines = subline
      ? wrapText(subline, Math.max(14, Math.floor(textColW / (26 * GLYPH_RATIO))), 2)
      : [];
    const subY = headlineY + headlineLines.length * headlineLineH + 22;

    const ctaH = 54;
    const ctaY = height - pad - ctaH;
    const ctaW = Math.min(textColW, Math.round(ctaText.length * 24 * GLYPH_RATIO + 56));

    const svg = `
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  ${styleKey === "swiss" ? `<rect x="${pad}" y="${pad + 8}" width="16" height="16" fill="${accent}"/>` : ""}
  ${svgTextLines(
    [brandName.toUpperCase()],
    styleKey === "swiss" ? pad + 28 : pad,
    kickerY,
    22,
    28,
    { fill: palette.muted, weight: 600, family: monoFamily, letterSpacing: "2" }
  )}
  <line x1="${pad}" y1="${kickerY + 18}" x2="${pad + textColW}" y2="${kickerY + 18}" stroke="${palette.hairline}" stroke-width="2"/>
  ${svgTextLines(headlineLines, pad, headlineY, headlineSize, headlineLineH, {
    fill: palette.text,
    weight: styleKey === "editorial" ? 400 : 700,
    family: headingFamily,
  })}
  ${
    subLines.length > 0
      ? svgTextLines(subLines, pad, subY, 26, 34, {
          fill: palette.muted,
          weight: 400,
          family: sansFamily,
        })
      : ""
  }
  <rect x="${pad}" y="${ctaY}" width="${ctaW}" height="${ctaH}" rx="${palette.radius}" fill="${accent}"/>
  ${svgTextLines([ctaText], pad + 28, ctaY + Math.round(ctaH * 0.65), 24, 24, {
    fill: palette.accentText,
    weight: 700,
    family: sansFamily,
  })}
  ${!productImage ? `<rect x="${photoX}" y="${photoY}" width="${photoW}" height="${photoH}" fill="${palette.hairline}" rx="${palette.radius}"/>` : ""}
</svg>`;

    composites.push({ input: Buffer.from(svg), left: 0, top: 0 });
    const buffer = await base
      .composite(composites)
      .png({ compressionLevel: 9 })
      .toBuffer();

    return { buffer, width, height, mimeType: "image/png", style: styleKey };
  }

  // Vertical / Square framed layout (story 9:16, portrait 4:5, feed 1:1)
  const contentW = width - pad * 2;
  const headerH = 56;
  const headerTop = topSafe;

  // Measure headline + CTA heights first so photo cleanly fills remaining vertical space (no dead gap!)
  const headlineSize = format === "story" ? 74 : format === "portrait" ? 64 : 56;
  const headlineMaxChars = Math.max(
    10,
    Math.floor(contentW / (headlineSize * GLYPH_RATIO))
  );
  const headlineLines = wrapText(hookText, headlineMaxChars, 3);
  const headlineLineH = Math.round(headlineSize * 1.14);

  const subLines = subline
    ? wrapText(subline, Math.max(14, Math.floor(contentW / (28 * GLYPH_RATIO))), 2)
    : [];
  const subBlockH = subLines.length > 0 ? subLines.length * 36 + 14 : 0;

  const ctaH = 64;
  const ctaFontSize = 28;
  const ctaW = Math.min(
    contentW,
    Math.round(ctaText.length * ctaFontSize * GLYPH_RATIO + 64)
  );
  const ctaY = height - bottomSafe - ctaH;

  const textBlockH =
    headlineLines.length * headlineLineH + subBlockH + 28;
  const textTop = ctaY - textBlockH;

  const photoY = headerTop + headerH + 24;
  const photoH = Math.max(240, textTop - photoY - 32);

  const composites: OverlayOptions[] = [];
  if (productImage) {
    const resized = await sharp(productImage)
      .resize(contentW, photoH, { fit: "cover" })
      .png()
      .toBuffer();
    composites.push({ input: resized, left: pad, top: photoY });
  }

  const kickerText = `${brandName.slice(0, 26)}  ·  ${creative.platform.toUpperCase()}`;
  const headlineBaseline = textTop + headlineSize * 0.85;
  const subBaseline = headlineBaseline + headlineLines.length * headlineLineH + 4;

  const svg = `
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  ${styleKey === "swiss" ? `<rect x="${pad}" y="${headerTop + 6}" width="18" height="18" fill="${accent}"/>` : ""}
  ${svgTextLines(
    [kickerText],
    styleKey === "swiss" ? pad + 30 : pad,
    headerTop + 24,
    24,
    28,
    { fill: palette.muted, weight: 600, family: monoFamily, letterSpacing: "1.5" }
  )}
  <text x="${width - pad}" y="${headerTop + 24}" font-family="${monoFamily}" font-size="22" font-weight="600" fill="${accent}" text-anchor="end">${escapeXml(
    (creative.payload.framework ?? `V${creative.variant}`).toString()
  )}</text>
  <line x1="${pad}" y1="${headerTop + 42}" x2="${width - pad}" y2="${headerTop + 42}" stroke="${palette.hairline}" stroke-width="2"/>
  ${
    !productImage
      ? `<rect x="${pad}" y="${photoY}" width="${contentW}" height="${photoH}" rx="${palette.radius}" fill="${palette.hairline}"/>`
      : `<rect x="${pad}" y="${photoY}" width="${contentW}" height="${photoH}" rx="${palette.radius}" fill="none" stroke="${palette.hairline}" stroke-width="2"/>`
  }
  ${svgTextLines(headlineLines, pad, headlineBaseline, headlineSize, headlineLineH, {
    fill: palette.text,
    weight: styleKey === "editorial" ? 400 : 700,
    family: headingFamily,
  })}
  ${
    subLines.length > 0
      ? svgTextLines(subLines, pad, subBaseline, 28, 36, {
          fill: palette.muted,
          weight: 400,
          family: sansFamily,
        })
      : ""
  }
  <rect x="${pad}" y="${ctaY}" width="${ctaW}" height="${ctaH}" rx="${palette.radius}" fill="${accent}"/>
  ${svgTextLines([ctaText], pad + 32, ctaY + Math.round(ctaH * 0.65), ctaFontSize, ctaFontSize, {
    fill: palette.accentText,
    weight: 700,
    family: sansFamily,
  })}
</svg>`;

  composites.push({ input: Buffer.from(svg), left: 0, top: 0 });
  const buffer = await base
    .composite(composites)
    .png({ compressionLevel: 9 })
    .toBuffer();

  return { buffer, width, height, mimeType: "image/png", style: styleKey };
}

/**
 * Full-bleed composition (Noir / Bold) with TikTok/Reels safe-zone awareness
 * on 9:16 so hooks and CTAs stay clear of bottom captions and right-side icons.
 */
async function renderFullBleedCard(
  options: RenderAdOptions,
  styleKey: AdStyle,
  productImage: Buffer | null
): Promise<RenderedAd> {
  const { campaign, creative, format } = options;
  const { width, height } = AD_FORMATS[format];
  const palette = AD_STYLES[styleKey];
  const brandColor = options.brandColor ?? palette.accent;
  const serifFamily = "Georgia, Times New Roman, serif";
  const sansFamily = "Helvetica Neue, Helvetica, Arial, sans-serif";
  const monoFamily = "Menlo, Monaco, Courier New, monospace";
  const headingFamily = styleKey === "noir" ? serifFamily : sansFamily;

  let base: Sharp;
  if (productImage) {
    base = sharp(productImage).resize(width, height, { fit: "cover" });
  } else {
    base = sharp({
      create: {
        width,
        height,
        channels: 3,
        background: hexToRgb(palette.bg),
      },
    });
  }

  const padding = Math.round(width * 0.075);
  // Respect TikTok / IG Reels right-rail buttons on 9:16 stories.
  const rightSafe = format === "story" ? Math.round(width * 0.12) : padding;
  const available = width - padding - rightSafe;
  const bottomSafe =
    format === "story" ? height - Math.round(height * 0.16) : height - padding;
  const topSafe = format === "story" ? Math.round(height * 0.065) : padding;

  const brandFontSize = format === "landscape" ? 32 : 36;
  const brandMaxChars = Math.max(
    10,
    Math.floor(available / (brandFontSize * GLYPH_RATIO))
  );
  const brandLines = wrapText(
    campaign.name || campaign.product_name,
    brandMaxChars,
    2
  );

  const headlineRaw =
    (format === "landscape"
      ? creative.payload.thumbnail_text || creative.payload.hook
      : creative.payload.hook) || campaign.product_name;
  const headlineSize =
    format === "landscape" ? 84 : format === "feed" ? 78 : format === "portrait" ? 84 : 92;
  const headlineMaxChars = Math.max(
    8,
    Math.floor(available / (headlineSize * GLYPH_RATIO))
  );
  const headlineLines = wrapText(
    headlineRaw,
    headlineMaxChars,
    format === "landscape" ? 3 : 4
  );
  const lineHeight = Math.round(headlineSize * 1.14);

  const cta = (creative.payload.cta ?? "").trim();
  const ctaFontSize = format === "landscape" ? 32 : 36;
  const ctaMaxChars = Math.max(
    8,
    Math.floor((available - 80) / (ctaFontSize * GLYPH_RATIO))
  );
  const ctaLines = wrapText(cta, ctaMaxChars, 1);
  const ctaText = ctaLines.join(" ");
  const ctaHeight = ctaFontSize + 34;
  const ctaWidth = Math.min(
    available,
    Math.round(ctaText.length * ctaFontSize * GLYPH_RATIO + 68)
  );

  const ctaBlock = ctaText ? ctaHeight + Math.round(padding * 0.45) : 0;
  const headlineBottom = bottomSafe - ctaBlock - Math.round(padding * 0.3);
  const headlineBaseline =
    headlineBottom - (headlineLines.length - 1) * lineHeight;
  const minHeadlineBaseline =
    topSafe + brandLines.length * (brandFontSize + 8) + 28 + headlineSize;
  const headlineBaselineY = Math.max(headlineBaseline, minHeadlineBaseline);

  const brandBaseline = topSafe + brandFontSize;
  const ctaTop = bottomSafe - ctaHeight;

  const overlay = `
<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0a090c" stop-opacity="${format === "landscape" ? 0.48 : 0.36}"/>
      <stop offset="35%" stop-color="#0a090c" stop-opacity="0.05"/>
      <stop offset="62%" stop-color="#0a090c" stop-opacity="0.52"/>
      <stop offset="100%" stop-color="#0a090c" stop-opacity="0.94"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#scrim)"/>
  ${
    styleKey === "noir"
      ? `<line x1="${padding}" y1="${topSafe - 16}" x2="${width - rightSafe}" y2="${topSafe - 16}" stroke="${brandColor}" stroke-width="2"/>`
      : `<rect x="0" y="0" width="${width}" height="${Math.round(height * 0.01)}" fill="${brandColor}"/>`
  }
  ${svgTextLines(brandLines, padding, brandBaseline, brandFontSize, brandFontSize + 8, {
    fill: palette.text,
    weight: styleKey === "noir" ? 500 : 700,
    family: styleKey === "noir" ? monoFamily : sansFamily,
    letterSpacing: styleKey === "noir" ? "2" : undefined,
  })}
  ${svgTextLines(headlineLines, padding, headlineBaselineY, headlineSize, lineHeight, {
    fill: palette.text,
    weight: styleKey === "noir" ? 400 : 800,
    family: headingFamily,
  })}
  ${
    ctaText
      ? `<rect x="${padding}" y="${ctaTop}" width="${ctaWidth}" height="${ctaHeight}" rx="${
          palette.radius === 999 ? Math.round(ctaHeight / 2) : palette.radius
        }" fill="${brandColor}"/>
         ${svgTextLines(
           [ctaText],
           padding + 34,
           ctaTop + Math.round(ctaHeight * 0.65),
           ctaFontSize,
           ctaFontSize,
           { fill: palette.accentText, weight: 800, family: sansFamily }
         )}`
      : ""
  }
</svg>`;

  const buffer = await base
    .composite([{ input: Buffer.from(overlay), top: 0, left: 0 }])
    .png({ compressionLevel: 9 })
    .toBuffer();

  return { buffer, width, height, mimeType: "image/png", style: styleKey };
}

/**
 * Renders a real ad image: the uploaded product photo composited with the
 * generated hook, CTA and branding in the chosen visual system.
 */
export async function renderAdImage(
  options: RenderAdOptions
): Promise<RenderedAd> {
  const styleKey = resolveStyle(options);
  const productImage =
    options.productAsset && options.productAsset.kind === "image"
      ? await readAssetBytes(options.productAsset)
      : null;

  if (AD_STYLES[styleKey].fullBleed) {
    return renderFullBleedCard(options, styleKey, productImage);
  }
  return renderFramedCard(options, styleKey, productImage);
}

/**
 * Picks the ad format that fits a platform.
 *
 * Reels and TikTok want 9:16, Instagram feed wants 4:5 portrait, YouTube wants 16:9.
 */
export function formatForPlatform(platform: string): AdFormat {
  if (platform === "youtube") return "landscape";
  if (platform === "tiktok") return "story";
  return "portrait";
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
  format?: AdFormat,
  style?: AdStyle
): Promise<Creative> {
  const targetFormat = format ?? formatForPlatform(creative.platform);

  const rendered = await renderAdImage({
    campaign,
    creative,
    productAsset,
    format: targetFormat,
    style,
  });

  // The asset id has to be shared between storage and the database row,
  // otherwise the proxied public URL points at a row that does not exist.
  const assetId = crypto.randomUUID();

  const stored = await storeAssetFile({
    id: assetId,
    buffer: rendered.buffer,
    filename: `ad-${creative.id}-${targetFormat}-${rendered.style}.png`,
    mimeType: "image/png",
    kind: "image",
  });

  const asset = await createAsset({
    id: assetId,
    campaign_id: campaign.id,
    kind: "image",
    filename: `ad-${creative.id}-${targetFormat}-${rendered.style}.png`,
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
      rendered_style: rendered.style,
      visual_style: rendered.style,
    },
  });
}
