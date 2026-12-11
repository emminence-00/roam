import type { SocialPlatform } from "@/lib/types";

/**
 * Text sanitization and pre-publish validation for Instagram, TikTok, and
 * YouTube (adapted from TryPost's ContentSanitizer, PublishContentValidator,
 * YouTubeMetadata, and YouTubeDescription).
 */

const PLATFORM_CAPTION_LIMITS: Record<SocialPlatform, number> = {
  instagram: 2200,
  tiktok: 2200,
  youtube: 5000,
};

/**
 * Strips stray HTML tags, decodes common entities, and normalizes excessive
 * blank lines so social platforms receive clean plain text.
 */
export function sanitizeSocialText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * YouTube rejects video titles containing `<` or `>` with `invalidTitle`, and
 * caps titles at 100 characters.
 */
export function sanitizeYouTubeTitle(raw: string): string {
  const cleaned = sanitizeSocialText(raw.replace(/[<>]/g, ""))
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "Untitled video").slice(0, 100);
}

/**
 * Truncates a string so its UTF-8 byte length stays within `maxBytes`
 * (YouTube descriptions are validated by byte length, max 5000 bytes).
 */
export function truncateUtf8Bytes(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= maxBytes) return text;
  let end = text.length;
  while (end > 0 && encoder.encode(text.slice(0, end)).length > maxBytes) {
    end -= Math.max(1, Math.floor((encoder.encode(text.slice(0, end)).length - maxBytes) / 3));
  }
  return text.slice(0, Math.max(0, end)).trimEnd();
}

export interface PlatformValidationInput {
  platform: SocialPlatform;
  title: string;
  description: string;
  isVideo: boolean;
  hashtags?: string[];
  width?: number | null;
  height?: number | null;
}

export interface PlatformValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateForPlatform(
  input: PlatformValidationInput
): PlatformValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { platform, title, description, isVideo, hashtags = [], width, height } = input;

  if (platform === "youtube") {
    if (!isVideo) {
      errors.push("YouTube only accepts video. Upload a video file or publish to Instagram/TikTok.");
    }
    const cleanTitle = title.replace(/[<>]/g, "").trim();
    if (!cleanTitle) {
      errors.push("YouTube requires a non-empty video title.");
    } else if (cleanTitle.length > 100) {
      warnings.push("YouTube title exceeds 100 characters and will be trimmed.");
    }
    if (/[<>]/.test(title)) {
      warnings.push("Removed '<' or '>' characters from YouTube title so YouTube accepts it.");
    }
    if (new TextEncoder().encode(description).length > 5000) {
      warnings.push("YouTube description exceeds 5,000 bytes and will be trimmed.");
    }
    return { valid: errors.length === 0, errors, warnings };
  }

  const limit = PLATFORM_CAPTION_LIMITS[platform];
  if (description.length > limit) {
    warnings.push(
      `${platform === "instagram" ? "Instagram" : "TikTok"} caption is ${description.length} chars (limit ${limit}); it will be trimmed.`
    );
  }

  if (platform === "instagram") {
    if (hashtags.length > 30) {
      warnings.push("Instagram allows at most 30 hashtags; extra tags will be trimmed.");
    }
    if (!isVideo && width && height) {
      const ratio = width / height;
      if (ratio < 0.79 || ratio > 1.92) {
        errors.push(
          `Instagram aspect ratio (${width}x${height}, ${ratio.toFixed(2)}) must be between 4:5 (0.80) and 1.91:1.`
        );
      }
    }
  }

  if (platform === "tiktok") {
    if (!isVideo && title.length > 90) {
      warnings.push("TikTok photo headline exceeds 90 characters and will be trimmed.");
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}
