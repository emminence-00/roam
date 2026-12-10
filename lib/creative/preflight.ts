import type {
  BrandProfile,
  Campaign,
  CreativePayload,
  PreflightReport,
  SocialPlatform,
} from "@/lib/types";

/**
 * Deterministic pre-publish scoring.
 *
 * Adapted from OpenAdKit's Creative Score: five levers, each 1-10, plus named
 * fixes. The point is that the number is computed from the copy itself, so it
 * is stable across runs and can explain exactly what to change. It is a
 * preflight check, not a prediction of platform reach.
 */

export const PREFLIGHT_LABELS: Record<
  keyof PreflightReport["dimensions"],
  string
> = {
  hook_strength: "Hook",
  specificity: "Specificity",
  urgency: "Urgency",
  brand_fit: "Brand fit",
  conversion: "Conversion",
};

const WEIGHTS: Record<keyof PreflightReport["dimensions"], number> = {
  hook_strength: 0.3,
  specificity: 0.2,
  urgency: 0.15,
  brand_fit: 0.2,
  conversion: 0.15,
};

const GREETINGS = [
  "hey guys",
  "hey everyone",
  "hi guys",
  "check this out",
  "check out",
  "introducing",
  "we are excited",
  "i'm excited",
];

const GENERIC_WORDS = [
  "amazing",
  "revolutionary",
  "game-changer",
  "game changer",
  "best ever",
  "perfect",
  "ultimate",
  "must-have",
  "must have",
  "unlock",
  "elevate",
  "seamless",
];

const URGENCY_WORDS = [
  "today",
  "now",
  "tonight",
  "this week",
  "limited",
  "last chance",
  "before",
  "ends",
  "drop",
  "drops",
  "launch",
  "restock",
  "only",
  "few left",
  "while",
  "don't wait",
  "dont wait",
];

const CTA_WORDS = [
  "save",
  "share",
  "comment",
  "tap",
  "shop",
  "get",
  "grab",
  "try",
  "order",
  "buy",
  "link in bio",
  "follow",
  "send this",
  "watch",
  "learn more",
];

const CONCRETE_WORDS = [
  "inch",
  "inches",
  "cm",
  "mm",
  "gram",
  "grams",
  "oz",
  "lb",
  "minute",
  "minutes",
  "hour",
  "hours",
  "day",
  "days",
  "week",
  "weeks",
  "material",
  "steel",
  "leather",
  "cotton",
  "ceramic",
  "size",
  "fits",
  "ships",
  "includes",
  "made",
  "each",
  "per",
  "washable",
  "rechargeable",
  "waterproof",
];

function clampScore(value: number): number {
  return Math.min(10, Math.max(1, Math.round(value * 10) / 10));
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/**
 * Normalizes loose input before scoring.
 *
 * The score is also recomputed after inline edits, where a PATCH body may have
 * merged partial or mistyped values into the payload. Coercing here keeps the
 * scorer total instead of throwing on a number where a string was expected.
 */
function normalizeScoringPayload(raw: PreflightPayload): Required<PreflightPayload> {
  return {
    hook: asString(raw.hook),
    caption: asString(raw.caption),
    cta: asString(raw.cta),
    hashtags: asList(raw.hashtags),
    on_screen_text: asList(raw.on_screen_text),
    script: asString(raw.script),
    youtube_title: asString(raw.youtube_title),
    youtube_description: asString(raw.youtube_description),
  };
}

function textOf(payload: PreflightPayload): string {
  return [
    payload.hook,
    payload.caption,
    payload.cta,
    payload.youtube_title,
    payload.youtube_description,
    payload.script,
    ...(payload.on_screen_text ?? []),
  ]
    .filter((part): part is string => Boolean(part && String(part).trim()))
    .join("\n")
    .toLowerCase();
}

function containsAny(text: string, words: string[]): string[] {
  return words.filter((word) => text.includes(word));
}

function countDigits(text: string): number {
  return (text.match(/\d/g) ?? []).length;
}

export type PreflightPayload = Pick<
  CreativePayload,
  | "hook"
  | "caption"
  | "cta"
  | "hashtags"
  | "on_screen_text"
  | "script"
  | "youtube_title"
  | "youtube_description"
>;

export interface PreflightInput {
  platform: SocialPlatform;
  payload: PreflightPayload;
  campaign?: Partial<Campaign> | null;
  brand?: BrandProfile | null;
}

function scoreHook(text: string, hook: string): number {
  let score = 5;
  const length = hook.trim().length;

  if (length >= 20 && length <= 100) score += 1;
  else if (length < 15) score -= 1;
  else if (length > 110) score -= 0.5;

  if (countDigits(hook) > 0) score += 1;
  if (hook.includes("?")) score += 1;
  if (/\b(you|your|you're)\b/i.test(hook)) score += 0.5;
  if (/^(stop|why|how|nobody|most|this|what|the|one|i)\b/i.test(hook.trim())) {
    score += 0.5;
  }
  if (containsAny(text, GREETINGS).length > 0) score -= 1.5;
  if (hook.length > 20) {
    const caps = (hook.match(/[A-Z]/g) ?? []).length;
    if (caps / hook.length > 0.45) score -= 1;
  }
  if (/[!]{2,}/.test(hook)) score -= 0.5;

  return clampScore(score);
}

function scoreSpecificity(
  text: string,
  payload: PreflightPayload,
  campaign?: Partial<Campaign> | null
): number {
  let score = 5;

  if (countDigits(text) > 0) score += 1.5;
  if (countDigits(text) >= 3) score += 0.5;
  if (containsAny(text, CONCRETE_WORDS).length > 0) score += 1;

  const product = campaign?.product_name?.toLowerCase();
  if (product && text.includes(product)) score += 0.75;

  if (campaign?.offer || campaign?.price) score += 0.75;
  if ((payload.caption ?? "").length >= 80) score += 0.5;

  const generic = containsAny(text, GENERIC_WORDS);
  score -= Math.min(2, generic.length * 0.75);

  return clampScore(score);
}

function scoreUrgency(text: string, payload: PreflightPayload): number {
  let score = 4;

  if (payload.cta?.trim() || containsAny(text, CTA_WORDS).length > 0) {
    score += 2;
  }
  const urgency = containsAny(text, URGENCY_WORDS);
  score += Math.min(2, urgency.length * 0.75);

  return clampScore(score);
}

function scoreBrandFit(
  text: string,
  payload: PreflightPayload,
  brand?: BrandProfile | null
): { score: number; bannedHits: string[] } {
  let score = 6;
  const bannedHits: string[] = [];

  if (brand) {
    const banned = (brand.banned_words ?? [])
      .map((word) => String(word).trim().toLowerCase())
      .filter(Boolean);
    for (const word of banned) {
      if (text.includes(word)) bannedHits.push(word);
    }
    if (bannedHits.length > 0) {
      score -= Math.min(5, bannedHits.length * 2.5);
    }

    const name = brand.name?.trim().toLowerCase();
    if (name && text.includes(name)) score += 0.75;

    const pillars = (brand.content_pillars ?? []).map((p) =>
      String(p).toLowerCase()
    );
    if (pillars.some((pillar) => pillar && text.includes(pillar))) score += 0.75;

    const voice = (brand.voice ?? "").toLowerCase();
    if (/\b(luxury|premium|refined)\b/.test(voice)) {
      if (/\b(cheap|discount|clearance|bargain)\b/.test(text)) score -= 1.5;
    }
    if (/\b(playful|fun|casual)\b/.test(voice)) {
      if (!/[!?]/.test(payload.hook ?? "")) score -= 0.5;
    }
    if (/\b(expert|authority|technical)\b/.test(voice)) {
      if (/\b(maybe|i think|kind of|sort of)\b/.test(text)) score -= 1;
    }

    const brandTags = (brand.hashtags ?? []).map((tag) =>
      String(tag).replace(/^#+/, "").toLowerCase()
    );
    const tags = (payload.hashtags ?? []).map((tag) =>
      String(tag).replace(/^#+/, "").toLowerCase()
    );
    if (brandTags.length > 0 && tags.some((tag) => brandTags.includes(tag))) {
      score += 1;
    }
  }

  return { score: clampScore(score), bannedHits };
}

function scoreConversion(
  text: string,
  payload: PreflightPayload
): number {
  let score = 4;

  if (payload.cta?.trim()) score += 2;
  if (containsAny(text, CTA_WORDS).length > 0) score += 1;

  if (/\b(link in bio|shop now|order|buy|product link)\b/.test(text)) {
    score += 1;
  }
  if (/\b(save|share|comment|send this)\b/.test(text)) score += 0.75;

  const hashtags = (payload.hashtags ?? []).length;
  if (hashtags >= 3 && hashtags <= 10) score += 0.75;
  if ((payload.caption ?? "").trim().split(/\s+/).length < 4) score -= 1;

  return clampScore(score);
}

function gradeFor(total: number): PreflightReport["grade"] {
  if (total >= 8.5) return "A";
  if (total >= 7) return "B";
  if (total >= 5.5) return "C";
  return "D";
}

/**
 * Scores one creative's copy. Pure and synchronous so it can run on every
 * generation and every inline edit.
 */
export function scoreCreative(input: PreflightInput): PreflightReport {
  const { campaign, brand } = input;
  const payload = normalizeScoringPayload(input.payload);
  const text = textOf(payload);

  const hook_strength = scoreHook(text, payload.hook ?? "");
  const specificity = scoreSpecificity(text, payload, campaign);
  const urgency = scoreUrgency(text, payload);
  const { score: brand_fit, bannedHits } = scoreBrandFit(text, payload, brand);
  const conversion = scoreConversion(text, payload);

  const dimensions = {
    hook_strength,
    specificity,
    urgency,
    brand_fit,
    conversion,
  };

  const total = clampScore(
    Object.entries(dimensions).reduce(
      (sum, [key, value]) =>
        sum + value * WEIGHTS[key as keyof typeof WEIGHTS],
      0
    )
  );

  const fixes: string[] = [];
  if (hook_strength < 7) {
    fixes.push(
      "Open with a concrete 0-2s hook: a number, a tension, or a question. Drop greetings."
    );
  }
  if (specificity < 7) {
    fixes.push(
      "Add one verifiable detail: a number, material, size, timeframe, or the price."
    );
  }
  if (urgency < 7) {
    fixes.push(
      "Give the CTA a reason to act now: this week, a limited run, or a restock."
    );
  }
  if (brand_fit < 7) {
    fixes.push(
      bannedHits.length > 0
        ? `Remove off-brand language: ${bannedHits.slice(0, 3).join(", ")}.`
        : "Use the account's voice, pillars and hashtags from Brand Brain."
    );
  }
  if (conversion < 7) {
    fixes.push(
      "Add one clear CTA and one path to buy (link in bio or the product URL)."
    );
  }

  return {
    total,
    grade: gradeFor(total),
    dimensions,
    fixes: fixes.slice(0, 3),
    scored_at: new Date().toISOString(),
  };
}

/** One-line summary used in step trails and logs. */
export function preflightSummary(report: PreflightReport): string {
  const weakest = (
    Object.entries(report.dimensions) as Array<
      [keyof PreflightReport["dimensions"], number]
    >
  ).sort((a, b) => a[1] - b[1])[0];
  return `Creative score ${report.total}/10 (${report.grade}), weakest: ${PREFLIGHT_LABELS[weakest[0]]} ${weakest[1]}.`;
}
