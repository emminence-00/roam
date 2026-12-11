import { analyzeImage, generateStrictJson } from "@/lib/llm";
import { createCreative } from "@/lib/db";
import {
  extractVideoContactSheet,
  readAssetBytes,
  resolveAssetUrl,
} from "@/lib/assets/storage";
import { scanOutboundContent } from "@/lib/creative/guard";
import { scoreCreative } from "@/lib/creative/preflight";
import { sanitizeSocialText, sanitizeYouTubeTitle } from "@/lib/publishing/validator";
import type {
  AdStyle,
  Asset,
  BrandProfile,
  Campaign,
  CopyFramework,
  Creative,
  CreativePayload,
  SocialPlatform,
} from "@/lib/types";

export interface VisionNotes {
  product_summary: string;
  visible_features: string[];
  hook_angles: string[];
  on_screen_text_suggestions: string[];
  image_quality: string;
  risks: string[];
  visual_mood?: string;
  dominant_colors?: string[];
  suggested_style?: AdStyle;
}

const AD_STYLES: AdStyle[] = ["editorial", "swiss", "noir", "bold"];
const COPY_FRAMEWORKS: CopyFramework[] = ["PAS", "AIDA", "BAB", "FAB", "SLAY"];

/** Turns a stored asset into a data URL (or public URL) the provider can read. */
async function toDataUrl(asset: Asset): Promise<string | null> {
  const buffer = await readAssetBytes(asset);
  if (buffer) {
    return `data:${asset.mime_type};base64,${buffer.toString("base64")}`;
  }
  const url = resolveAssetUrl(asset);
  return /^https?:\/\//i.test(url) ? url : null;
}

/**
 * Produces something the vision model can actually look at.
 *
 * Images are sent as-is. Videos get a representative frame extracted with
 * ffmpeg, so footage is analysed instead of silently skipped.
 */
async function toVisionInput(asset: Asset): Promise<{
  imageUrl: string | null;
  kind: "image" | "video_frame" | null;
}> {
  if (asset.kind === "image") {
    return { imageUrl: await toDataUrl(asset), kind: "image" };
  }

  const frame = await extractVideoContactSheet(asset.storage_path);
  if (frame) {
    return {
      imageUrl: `data:image/png;base64,${frame.toString("base64")}`,
      kind: "video_frame",
    };
  }

  return { imageUrl: null, kind: null };
}

const PLATFORM_BRIEFS: Record<SocialPlatform, string> = {
  instagram: [
    "Instagram:",
    "- hook: scroll-stopping opening line under 100 chars (must land before the '...more' fold).",
    "- caption: structured short paragraphs with line breaks, concrete benefit over hype, save/share CTA, max 2200 chars.",
    "- on_screen_text: 4-5 concise carousel/reel overlay lines (max 7 words each).",
    "- hashtags: 3-5 targeted niche + category tags (no spam walls).",
  ].join(" "),
  tiktok: [
    "TikTok:",
    "- hook: 0-2s pattern-break or curiosity gap (never open with 'Hey guys' or generic greetings).",
    "- caption: short, energetic, conversational, 2-4 niche hashtags (strictly NO #fyp #viral #foryou), max 2200 chars.",
    "- script: 15-30s retention beats with pattern interrupts every 2-3s (0-2s Hook + Cut, 2-6s Pain/Context, 6-15s Demo/Proof, 15-25s Payoff + Soft CTA).",
    "- on_screen_text: 3-5 punchy lines, max 6 words each.",
  ].join(" "),
  youtube: [
    "YouTube:",
    "- youtube_title: specific and searchable title under 100 chars; NEVER include '<' or '>'.",
    "- youtube_description: 2-4 plain-text sentences with core benefit, offer, and natural CTA (under 5000 bytes).",
    "- script: 30-60s retention script (0-5s Pattern Break + Promise, 5-20s Demo/Value, 20-40s Mid-video Embedded CTA + Proof, 40-60s Payoff + Final CTA).",
    "- thumbnail_text: 2-5 high-contrast words.",
    "- hashtags: 5-8 searchable topic tags.",
  ].join(" "),
};

function normalizeSuggestedStyle(raw: unknown): AdStyle {
  const value = String(raw ?? "").toLowerCase().trim();
  if (AD_STYLES.includes(value as AdStyle)) return value as AdStyle;
  return "editorial";
}

/**
 * Reads the uploaded product media with the vision model. Returns null when
 * the media cannot be inspected (no vision provider available, or a video
 * whose frame could not be extracted).
 */
export async function analyzeAsset(
  asset: Asset | null
): Promise<VisionNotes | null> {
  if (!asset) return null;

  const { imageUrl, kind } = await toVisionInput(asset);
  if (!imageUrl) return null;

  const mediaLabel =
    kind === "video_frame"
      ? "This is a multi-frame contact sheet extracted across a product video (left-to-right: opening, middle, ending)."
      : "This is a product photo.";

  try {
    const result = await analyzeImage<VisionNotes>({
      imageUrl,
      system: [
        "You are a creative director reviewing a product shot for organic social ads on Instagram, TikTok, and YouTube.",
        "Describe only what you can actually see. Never invent specs, prices, or results.",
        "Respond with ONLY valid JSON.",
      ].join(" "),
      userPrompt: [
        mediaLabel,
        "Inspect this product media and return JSON with:",
        "product_summary (what the product is and what the shot shows),",
        "visible_features (array of 3-6 concrete visible details),",
        "hook_angles (array of 3 distinct curiosity/benefit/contrast angles the shot supports),",
        "on_screen_text_suggestions (array of 4 short overlay lines <= 6 words each),",
        "image_quality (one short sentence: is it usable as an ad, and why),",
        "risks (array of anything that would get the ad rejected or underperform),",
        "visual_mood (e.g. 'warm minimal studio', 'dark luxury', 'bright lifestyle'),",
        "dominant_colors (array of 2-3 hex colors seen in the photo),",
        "suggested_style (one of 'editorial', 'swiss', 'noir', 'bold' matching the photo).",
      ].join(" "),
    });
    return {
      ...result.data,
      suggested_style: normalizeSuggestedStyle(result.data?.suggested_style),
    };
  } catch {
    return null;
  }
}

export interface GenerateCreativesInput {
  campaign: Campaign;
  asset: Asset | null;
  platforms: SocialPlatform[];
  variantsPerPlatform: number;
  extraNotes?: string;
  /** Reuse vision analysis from an earlier pipeline step to avoid a duplicate LLM call. */
  vision?: VisionNotes | null;
  /** Lock a visual style across the batch (Easel Campaign Style Lock). */
  lockedStyle?: AdStyle;
  /** Compact Brand Brain context (positioning, voice, pillars, guardrails). */
  brandContext?: string | null;
  /** Structured Brand Brain, used for the deterministic preflight score. */
  brand?: BrandProfile | null;
}

interface CreativeDraft {
  platform?: string;
  framework?: string;
  hook_formula?: string;
  visual_style?: string;
  hook?: string;
  caption?: string;
  script?: string;
  tease?: string;
  reveal?: string;
  payoff?: string;
  accent_callout?: string;
  angle_score?: {
    novelty?: number;
    specificity?: number;
    hookability?: number;
    composite?: number;
  };
  on_screen_text?: string[];
  cta?: string;
  hashtags?: string[];
  youtube_title?: string;
  youtube_description?: string;
  thumbnail_text?: string;
  why_it_works?: string;
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(?:1[6-9]|2\d|3[01])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely fetches a public product/article/reference URL mentioned in the prompt
 * and strips HTML down to concise readable context (inspired by reels-af's URL intake).
 */
export async function extractSourceContextFromInstruction(
  instruction?: string
): Promise<{ url: string; title: string; summary: string } | null> {
  if (!instruction) return null;
  const match = instruction.match(/https?:\/\/[^\s<>)"']+/i);
  if (!match) return null;
  const url = match[0].replace(/[.,;!?]+$/, "");
  if (!isSafeExternalUrl(url)) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "RoamBot/1.0 (+https://roam.app)" },
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html") && !contentType.includes("text/plain")) {
      return null;
    }
    const html = (await res.text()).slice(0, 120_000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = sanitizeSocialText(titleMatch?.[1] ?? "").slice(0, 140);
    const text = sanitizeSocialText(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    )
      .replace(/\s+/g, " ")
      .slice(0, 2400);
    if (!text) return null;
    return { url, title, summary: text };
  } catch {
    return null;
  }
}

function buildFallbackDrafts(
  input: GenerateCreativesInput,
  styleLock: AdStyle
): CreativeDraft[] {
  const product = input.campaign.product_name.trim() || "this product";
  const offer = input.campaign.offer?.trim();
  const audience = input.campaign.audience?.trim();
  const voice = input.campaign.brand_voice?.trim();
  const tags = [product, "dailycarry", "productreview"]
    .map((tag) => `#${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}`)
    .filter((tag) => tag !== "#");

  return input.platforms.flatMap((platform) => {
    return Array.from({ length: input.variantsPerPlatform }, (_, index) => {
      const framework = COPY_FRAMEWORKS[index % COPY_FRAMEWORKS.length];
      const angle =
        index === 0
          ? "One detail that makes it practical every day"
          : "What changes after a week of using it";
      const hookFormula = index === 0 ? "specific-detail" : "before-after";
      const audienceLine = audience ? ` Built for ${audience}.` : "";
      const offerLine = offer ? ` ${offer}.` : "";
      const voiceLine = voice ? ` Tone: ${voice}.` : "";
      const tease =
        index === 0
          ? `Why do people notice ${product} in the first second?`
          : `Most buyers overlook one detail on ${product}.`;
      const reveal = `Instead of extra clutter, ${product} focuses on ${angle.toLowerCase()}.${audienceLine}${offerLine}`;
      const payoff = `${product} — built for every second you actually use it.`;

      if (platform === "youtube") {
        return {
          platform,
          framework,
          hook_formula: hookFormula,
          visual_style: styleLock,
          hook: sanitizeYouTubeTitle(`${product}: ${angle}`),
          caption: `A closer look at ${product}.${audienceLine}${offerLine}`,
          tease,
          reveal,
          payoff,
          accent_callout: offer ? offer.slice(0, 26) : product.slice(0, 24),
          angle_score: { novelty: 7, specificity: 7, hookability: 8, composite: 7.3 },
          script: [
            `0-5s: ${tease}`,
            `5-20s: ${reveal}`,
            `20-40s: Quick mid-video check-in + proof of how it holds up.`,
            `40-60s: ${payoff}`,
          ].join("\n"),
          on_screen_text: [product, angle, "See the detail"],
          cta: "Watch the full breakdown",
          hashtags: tags,
          youtube_title: sanitizeYouTubeTitle(`${product}: ${angle}`),
          youtube_description: `An honest look at ${product}.${audienceLine}${offerLine}${voiceLine}`,
          thumbnail_text: index === 0 ? "Worth it?" : "Real test",
          why_it_works: "Uses a delayed-reveal tease and places a mid-video check-in before viewer drop-off.",
        };
      }

      if (platform === "tiktok") {
        return {
          platform,
          framework,
          hook_formula: hookFormula,
          visual_style: styleLock,
          hook: tease,
          caption: `Tested ${product} up close.${audienceLine}${offerLine} Would you actually use this?`,
          tease,
          reveal,
          payoff,
          accent_callout: offer ? offer.slice(0, 26) : product.slice(0, 24),
          angle_score: { novelty: 8, specificity: 7, hookability: 8, composite: 7.7 },
          script: [
            `0-2s: ${tease}`,
            `2-6s: Name the everyday annoyance it removes.`,
            `6-15s: ${reveal}`,
            `15-22s: ${payoff}`,
          ].join("\n"),
          on_screen_text: [product, angle, "Look closely"],
          cta: "Save for later",
          hashtags: tags.slice(0, 3),
          why_it_works: "Opens with a 2-second delayed-reveal tease and loops back in the payoff.",
        };
      }

      return {
        platform,
        framework,
        hook_formula: hookFormula,
        visual_style: styleLock,
        hook: `${angle}: ${product}`,
        caption: `A closer look at ${product}.${audienceLine}${offerLine}\n\nWhat stands out most is what you notice in person rather than on a spec sheet.`,
        tease,
        reveal,
        payoff,
        accent_callout: offer ? offer.slice(0, 26) : product.slice(0, 24),
        angle_score: { novelty: 7, specificity: 8, hookability: 7, composite: 7.3 },
        on_screen_text: [product, angle, "Closer look"],
        cta: "Save this post",
        hashtags: tags,
        why_it_works: "Keeps the first line under the fold and focuses on one tangible detail.",
      };
    });
  });
}

function normalizePayload(
  draft: CreativeDraft,
  platform: SocialPlatform,
  styleLock: AdStyle
): CreativePayload {
  const hook = sanitizeSocialText(String(draft.hook ?? ""));
  const caption = sanitizeSocialText(String(draft.caption ?? ""));
  const cta = draft.cta ? sanitizeSocialText(String(draft.cta)) : undefined;
  const youtubeTitle =
    platform === "youtube" || draft.youtube_title
      ? sanitizeYouTubeTitle(String(draft.youtube_title || hook || "Untitled video"))
      : undefined;
  const youtubeDescription = draft.youtube_description
    ? sanitizeSocialText(String(draft.youtube_description))
    : undefined;

  const hashtags = Array.isArray(draft.hashtags)
    ? draft.hashtags
        .map((tag) => String(tag).trim().replace(/^#+/, ""))
        .filter(Boolean)
        .filter((tag) => !["fyp", "foryou", "foryoupage", "viral"].includes(tag.toLowerCase()))
        .map((tag) => `#${tag}`)
        .slice(0, platform === "tiktok" ? 5 : 12)
    : [];

  const guard = scanOutboundContent([
    hook,
    caption,
    cta,
    youtubeTitle,
    youtubeDescription,
  ]);

  const visualStyle = AD_STYLES.includes(draft.visual_style as AdStyle)
    ? (draft.visual_style as AdStyle)
    : styleLock;

  const tease = draft.tease ? sanitizeSocialText(String(draft.tease)) : undefined;
  const reveal = draft.reveal ? sanitizeSocialText(String(draft.reveal)) : undefined;
  const payoff = draft.payoff ? sanitizeSocialText(String(draft.payoff)) : undefined;
  const accentCallout = draft.accent_callout
    ? sanitizeSocialText(String(draft.accent_callout)).slice(0, 40)
    : undefined;

  const clamp10 = (v: unknown, fallback = 7) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(10, Math.max(1, Math.round(n * 10) / 10));
  };
  const angleScore = draft.angle_score
    ? {
        novelty: clamp10(draft.angle_score.novelty, 7),
        specificity: clamp10(draft.angle_score.specificity, 7),
        hookability: clamp10(draft.angle_score.hookability, 7),
        composite: clamp10(draft.angle_score.composite, 7),
      }
    : undefined;

  return {
    hook,
    caption,
    script: draft.script ? sanitizeSocialText(String(draft.script)) : undefined,
    tease,
    reveal,
    payoff,
    accent_callout: accentCallout,
    angle_score: angleScore,
    on_screen_text: Array.isArray(draft.on_screen_text)
      ? draft.on_screen_text.map((line) => sanitizeSocialText(String(line))).filter(Boolean).slice(0, 8)
      : [],
    cta,
    hashtags,
    youtube_title: youtubeTitle,
    youtube_description: youtubeDescription,
    thumbnail_text: draft.thumbnail_text
      ? sanitizeSocialText(String(draft.thumbnail_text)).slice(0, 60)
      : undefined,
    why_it_works: draft.why_it_works ? sanitizeSocialText(String(draft.why_it_works)) : undefined,
    framework: draft.framework ? String(draft.framework).trim().toUpperCase() : undefined,
    hook_formula: draft.hook_formula ? String(draft.hook_formula).trim() : undefined,
    visual_style: visualStyle,
    ...(guard.findings.length > 0
      ? { preflight_warnings: guard.findings.map((f) => f.hint) }
      : {}),
  };
}

/**
 * The core engine: vision reads the product media, the copy model turns that
 * into platform-native ad creatives using distinct persuasion frameworks, and
 * each variant is persisted.
 */
export async function generateCreatives(
  input: GenerateCreativesInput
): Promise<{ creatives: Creative[]; vision: VisionNotes | null; tokensUsed: number }> {
  const { campaign, asset, platforms, variantsPerPlatform } = input;
  if (platforms.length === 0) {
    throw new Error("Pick at least one platform.");
  }

  const vision =
    input.vision !== undefined ? input.vision : await analyzeAsset(asset);
  const styleLock: AdStyle =
    input.lockedStyle ?? vision?.suggested_style ?? "editorial";

  const brief = [
    `Product: ${campaign.product_name}`,
    campaign.offer ? `Offer: ${campaign.offer}` : null,
    campaign.price ? `Price: ${campaign.price}` : null,
    campaign.audience ? `Audience: ${campaign.audience}` : null,
    campaign.brand_voice ? `Brand voice: ${campaign.brand_voice}` : null,
    campaign.goal ? `Goal: ${campaign.goal}` : null,
    campaign.product_url ? `Product URL: ${campaign.product_url}` : null,
    campaign.notes ? `Notes: ${campaign.notes}` : null,
    input.extraNotes ? `User instruction: ${input.extraNotes}` : null,
    input.brandContext ? input.brandContext : null,
    vision
      ? `Vision analysis of the uploaded media: ${JSON.stringify(vision)}`
      : asset
        ? `No visual analysis available for this ${asset.kind}; write for a generic product shot.`
        : "No media uploaded; write for a generic product shot.",
    "Benefit-first reel copy: use the supplied product, audience, campaign notes, and visible evidence to explain a concrete customer benefit in the reveal or payoff and in at least one on-screen text line. Make the benefit clear without relying on the viewer to infer it. Never invent product features, results, or guarantees.",
    `Campaign Style Lock: "${styleLock}" (keep visual tone consistent across the batch).`,
    `Produce ${variantsPerPlatform} distinct variants for EACH of: ${platforms.join(", ")}.`,
    "Assign each variant a DIFFERENT copywriting framework from [PAS, AIDA, BAB, FAB, SLAY] and a distinct hook_formula from [pattern-break, pain-agitate, specific-outcome, curiosity-gap, myth-buster, before-after] so the batch tests genuinely different hypotheses.",
    "For reel/video beats (tease, reveal, payoff): use delayed-reveal scripting (the tease opens a curiosity gap without spoiling the answer; the reveal delivers concrete visible proof; the payoff loops back to echo a keyword from the tease). If the user asks to remix/copy a reference reel or URL, transfer its hook structure, pacing, and beat rhythm onto this product without copying text verbatim.",
  ]
    .filter(Boolean)
    .join("\n");

  let drafts: CreativeDraft[] = [];
  let tokensUsed = 0;

  try {
    const result = await generateStrictJson<{ variants: CreativeDraft[] }>({
      system: [
        "You are Roam's performance creative director writing organic (non-paid) ads for Instagram, TikTok, and YouTube.",
        "Writing rules: lead with specific visual proof from the product shot, speak in plain human language, make the customer benefit explicit in short on-screen copy, focus on outcomes over feature lists, and never invent specs, results, prices, or testimonials.",
        "Anti-slop rules: NEVER use hollow hype ('game-changer', 'elevate', 'unlock', 'revolutionize', 'seamless', 'leverage', 'AI-powered'), NEVER use em dashes or exclamation-mark spam, NEVER write '#fyp #viral #foryou', and NEVER disclose AI authorship.",
        "If a Brand Brain is supplied, every variant must sound like that account and must never use its banned words.",
        "Respond with ONLY valid JSON.",
      ].join(" "),
      userPrompt: [
        brief,
        "",
        "Return JSON: {\"variants\": [ ... ]}",
        "Each variant object:",
        "{ platform, framework, hook_formula, visual_style, hook, caption, script, tease, reveal, payoff, accent_callout (2-5 uppercase words or null), angle_score: { novelty, specificity, hookability, composite } (1-10), on_screen_text[], cta, hashtags[], youtube_title, youtube_description, thumbnail_text, why_it_works }",
        "Include platform-appropriate fields for that platform.",
        "",
        ...platforms.map((p) => PLATFORM_BRIEFS[p]),
      ].join("\n"),
      maxTokens: 4000,
    });
    drafts = Array.isArray(result.data.variants) ? result.data.variants : [];
    tokensUsed = result.tokensUsed;
  } catch {
    drafts = buildFallbackDrafts(input, styleLock);
  }
  if (drafts.length === 0) {
    drafts = buildFallbackDrafts(input, styleLock);
  }

  // Models occasionally return the same angle twice. Drop exact repeats so
  // the canvas does not show two identical ad cards for one idea.
  const seenDrafts = new Set<string>();
  drafts = drafts.filter((draft) => {
    const key = [
      String(draft.platform ?? "").toLowerCase(),
      String(draft.hook ?? "").trim().toLowerCase(),
      String(draft.caption ?? "").trim().toLowerCase().slice(0, 120),
    ].join("|");
    if (seenDrafts.has(key)) return false;
    seenDrafts.add(key);
    return true;
  });

  const created: Creative[] = [];
  const counters: Record<string, number> = {};

  for (const draft of drafts) {
    const platform = (
      platforms.includes(draft.platform as SocialPlatform)
        ? draft.platform
        : platforms[0]
    ) as SocialPlatform;
    counters[platform] = (counters[platform] ?? 0) + 1;

    const payload = normalizePayload(draft, platform, styleLock);
    payload.vision_notes = vision ? JSON.stringify(vision) : undefined;
    // Score the copy that actually ships (after sanitizing), not the raw model
    // draft, so the badge matches what the user reviews.
    payload.preflight = scoreCreative({
      platform,
      payload,
      campaign,
      brand: input.brand ?? null,
    });

    created.push(
      await createCreative({
        campaign_id: campaign.id,
        asset_id: asset?.id ?? null,
        platform,
        variant: counters[platform],
        payload,
        status: "draft",
      })
    );
  }

  return { creatives: created, vision, tokensUsed };
}
