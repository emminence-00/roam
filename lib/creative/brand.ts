import type { AdStyle, BrandProfile, SocialPlatform } from "@/lib/types";

/**
 * Brand Brain helpers.
 *
 * The profile is deliberately small and human-readable: positioning, audience,
 * voice, pillars, hashtags, guardrails and a default CTA. That is enough to
 * keep every campaign on-brand without shipping a heavy "brand OS".
 */

const AD_STYLES: AdStyle[] = ["editorial", "swiss", "noir", "bold"];
const PLATFORMS: SocialPlatform[] = ["instagram", "tiktok", "youtube"];

function cleanString(value: unknown, max = 400): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, max);
}

function cleanList(value: unknown, maxItems: number, maxLength = 60): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const cleaned = cleanString(item, maxLength);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Hashtags are stored without the leading `#` and lowercase, so
 * `#HomeEspresso` and `homeespresso` cannot both be stored as duplicates.
 */
function normalizeHashtags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const cleaned = cleanString(item, 40);
    if (!cleaned) continue;
    const tag = cleaned.replace(/^#+/, "").toLowerCase();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 15) break;
  }
  return out;
}

/** Caps and normalizes whatever the settings form or a model returned. */export function sanitizeBrandProfile(input: unknown): BrandProfile {
  if (!input || typeof input !== "object") return {};
  const raw = input as Record<string, unknown>;

  const style = String(raw.visual_style ?? "").toLowerCase().trim();
  const platforms = Array.isArray(raw.platforms)
    ? raw.platforms.filter((p): p is SocialPlatform =>
        PLATFORMS.includes(p as SocialPlatform)
      )
    : [];

  return {
    name: cleanString(raw.name, 80),
    positioning: cleanString(raw.positioning, 320),
    audience: cleanString(raw.audience, 240),
    voice: cleanString(raw.voice, 240),
    website: cleanString(raw.website, 300) ?? null,
    offer_url: cleanString(raw.offer_url, 300),
    content_pillars: cleanList(raw.content_pillars, 6, 80),
    hashtags: normalizeHashtags(raw.hashtags),
    banned_words: cleanList(raw.banned_words, 20, 40),
    primary_cta: cleanString(raw.primary_cta, 120),
    visual_style: AD_STYLES.includes(style as AdStyle)
      ? (style as AdStyle)
      : undefined,
    platforms,
  };
}

/**
 * Compact context injected into every copy prompt.
 *
 * Empty fields are dropped so the model never receives "unknown" placeholders
 * it might echo back into the caption.
 */
export function brandBrief(profile?: BrandProfile | null): string {
  if (!profile) return "";
  const lines: string[] = [];

  if (profile.name) lines.push(`Brand/account: ${profile.name}`);
  if (profile.positioning) lines.push(`Positioning: ${profile.positioning}`);
  if (profile.audience) lines.push(`Audience: ${profile.audience}`);
  if (profile.voice) lines.push(`Voice: ${profile.voice}`);
  if (profile.content_pillars?.length) {
    lines.push(`Content pillars to draw from: ${profile.content_pillars.join(", ")}`);
  }
  if (profile.hashtags?.length) {
    lines.push(
      `Preferred hashtags (use a few, no #): ${profile.hashtags.slice(0, 10).join(", ")}`
    );
  }
  if (profile.banned_words?.length) {
    lines.push(
      `NEVER use these words/phrases: ${profile.banned_words.slice(0, 12).join(", ")}`
    );
  }
  if (profile.primary_cta) lines.push(`Default CTA: ${profile.primary_cta}`);
  if (profile.website) lines.push(`Website: ${profile.website}`);
  if (profile.visual_style) lines.push(`Default visual style: ${profile.visual_style}`);

  if (lines.length === 0) return "";
  return `Brand Brain (keep every ad consistent with this):\n${lines.join("\n")}`;
}
