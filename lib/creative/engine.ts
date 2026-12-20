import { analyzeImage, generateStrictJson } from "@/lib/llm";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { createCreative, updateCreative } from "@/lib/db";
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
  CreativeFormat,
  CreativeScene,
  SocialPlatform,
} from "@/lib/types";

export interface VisionNotes {
  product_summary: string;
  product_name?: string;
  product_category?: string;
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

function dedupeCreativeDrafts(drafts: CreativeDraft[]): CreativeDraft[] {
  const seen = new Set<string>();
  return drafts.filter((draft) => {
    const key = [
      String(draft.platform ?? "").toLowerCase(),
      String(draft.hook ?? "").trim().toLowerCase(),
      String(draft.caption ?? "").trim().toLowerCase().slice(0, 120),
    ].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function hasCompleteVideoScript(draft: CreativeDraft): boolean {
  return (
    typeof draft.script === "string" &&
    Boolean(draft.script.trim()) &&
    Array.isArray(draft.scene_plan) &&
    draft.scene_plan.length >= 3
  );
}

/** Models sometimes return a list or object where a string is expected. */
function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join("\n");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return textOf(
      record.text ?? record.line ?? record.content ?? record.voiceover ?? Object.values(record)
    );
  }
  return value == null ? "" : String(value);
}

/** Coerces loosely-shaped model output into the draft shape the rest of the engine expects. */
function coerceDraft(draft: CreativeDraft): CreativeDraft {
  const raw = (draft ?? {}) as unknown as Record<string, unknown>;
  const scenePlan = Array.isArray(raw.scene_plan)
    ? raw.scene_plan.flatMap((value) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) return [];
        const scene = value as Record<string, unknown>;
        const startSec = Number(scene.start_sec);
        const durationSec = Number(scene.duration_sec);
        return [{
          start_sec: Number.isFinite(startSec) ? startSec : undefined,
          duration_sec: Number.isFinite(durationSec) ? durationSec : undefined,
          shot: textOf(scene.shot),
          action: textOf(scene.action),
          overlay: textOf(scene.overlay),
          edit: textOf(scene.edit),
          audio_direction: textOf(scene.audio_direction),
          voiceover: textOf(scene.voiceover),
        }];
      })
    : undefined;
  return {
    ...(draft ?? {}),
    script: textOf(raw.script),
    voiceover: textOf(raw.voiceover) || undefined,
    scene_plan: scenePlan,
  };
}

const CREATIVE_FORMATS = [
  "direct_response",
  "ugc",
  "product_demo",
  "founder_story",
  "social_proof",
  "trend_remix",
  "educational",
] as const;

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
  if (!imageUrl) {
    throw new Error(
      `Roam could not read ${asset.filename}. The uploaded file exists, but its bytes could not be retrieved for vision analysis. Check the storage connection and try again.`
    );
  }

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
        "product_name (brand or product name only when visibly supported; otherwise an empty string),",
        "product_category (plain category such as SaaS social media tool, skincare, apparel, or consumer electronics; do not guess),",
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
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown vision provider error";
    throw new Error(`Vision analysis failed for ${asset.filename}: ${detail}`);
  }
}

/** Inspect every supplied asset and combine the observations into one grounded brief. */
export async function analyzeAssets(assets: Asset[]): Promise<VisionNotes | null> {
  if (!assets.length) return null;
  const results = await Promise.allSettled(assets.map(async (asset) => ({ asset, notes: await analyzeAsset(asset) })));
  const inspected = results
    .filter((item): item is PromiseFulfilledResult<{ asset: Asset; notes: VisionNotes | null }> => item.status === "fulfilled")
    .map((item) => item.value)
    .filter((item): item is { asset: Asset; notes: VisionNotes } => Boolean(item.notes));
  if (!inspected.length) {
    const failures = results
      .filter((item): item is PromiseRejectedResult => item.status === "rejected")
      .map((item) => item.reason instanceof Error ? item.reason.message : String(item.reason));
    throw new Error(failures.slice(0, 3).join(" ") || "No uploaded media could be analyzed.");
  }
  const unique = (values: string[], limit = 12) => [...new Set(values.map((v) => v.trim()).filter(Boolean))].slice(0, limit);
  const summaries = inspected.map(({ asset, notes }, index) => `${index + 1}. ${asset.filename} (${asset.kind}): ${notes.product_summary}`);
  const styles = inspected.map(({ notes }) => notes.suggested_style).filter(Boolean) as AdStyle[];
  const styleCounts = styles.reduce<Record<string, number>>((acc, style) => { acc[style] = (acc[style] ?? 0) + 1; return acc; }, {});
  const suggested_style = Object.entries(styleCounts).sort((a, b) => b[1] - a[1])[0]?.[0] as AdStyle | undefined;
  return {
    product_summary: summaries.join("\n").slice(0, 1800),
    product_name: inspected.map(({ notes }) => notes.product_name ?? "").find(Boolean) ?? "",
    product_category: unique(inspected.map(({ notes }) => notes.product_category ?? "")).join("; ").slice(0, 180),
    visible_features: unique(inspected.flatMap(({ notes }) => notes.visible_features)),
    hook_angles: unique(inspected.flatMap(({ notes }) => notes.hook_angles), 9),
    on_screen_text_suggestions: unique(inspected.flatMap(({ notes }) => notes.on_screen_text_suggestions), 8),
    image_quality: inspected.map(({ asset, notes }) => `${asset.filename}: ${notes.image_quality}`).join(" ").slice(0, 900),
    risks: unique(inspected.flatMap(({ notes }) => notes.risks), 10),
    visual_mood: unique(inspected.map(({ notes }) => notes.visual_mood ?? "")).join("; ").slice(0, 240),
    dominant_colors: unique(inspected.flatMap(({ notes }) => notes.dominant_colors ?? []), 6),
    suggested_style: suggested_style ?? "editorial",
  };
}


export interface RenderedVisualReview {
  score: number;
  product_visible: boolean;
  composition: string;
  text_legibility: string;
  continuity: string;
  issues: string[];
  evidence: string;
  inspected_at: string;
}

/** Inspect a rendered MP4 contact sheet, not just the storyboard that was meant to render. */
export async function inspectRenderedCreativeVideo(asset: Asset): Promise<RenderedVisualReview | null> {
  const { imageUrl } = await toVisionInput(asset);
  if (!imageUrl) return null;
  try {
    const result = await analyzeImage<Omit<RenderedVisualReview, "inspected_at">>({
      imageUrl,
      system: [
        "You are a strict visual QA reviewer inspecting a contact sheet from a rendered short-form product video.",
        "Judge only what is visible in the frames. Do not infer sound, motion quality between frames, performance, or details outside the sampled frames.",
        "Check whether the product is visible and consistent, whether framing is composed for vertical social video, whether text is readable and safely placed, and whether the sequence looks visually coherent.",
        "Return valid JSON only. Be candid and specific; do not praise weak work.",
      ].join(" "),
      userPrompt: "Return JSON fields: score (1-10), product_visible (boolean), composition (short sentence), text_legibility (short sentence), continuity (short sentence), issues (array of concrete issues), evidence (what is visible in the contact sheet).",
    });
    return {
      score: Math.max(1, Math.min(10, Number(result.data.score) || 5)),
      product_visible: Boolean(result.data.product_visible),
      composition: String(result.data.composition ?? "Not assessed."),
      text_legibility: String(result.data.text_legibility ?? "Not assessed."),
      continuity: String(result.data.continuity ?? "Not assessed."),
      issues: Array.isArray(result.data.issues) ? result.data.issues.filter(Boolean).slice(0, 8) : [],
      evidence: String(result.data.evidence ?? "No visual evidence returned.").slice(0, 600),
      inspected_at: new Date().toISOString(),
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
  trendContext?: Array<{
    title: string;
    url: string;
    published_at?: string | null;
    summary?: string;
    priority_score?: number;
    priority_reasons?: string[];
    breakdown?: {
      hook: string; format: string; story: string; pacing: string;
      visualApproach: string; editing: string; audio: string; payoff: string;
      reusablePrinciple: string; confidence: "high" | "medium" | "low"; evidence: string;
    } | null;
  }>;
}

interface CreativeDraft {
  platform?: string;
  concept_name?: string;
  strategic_angle?: string;
  audience_tension?: string;
  opening_visual?: string;
  proof_required?: string[];
  production_requirements?: string[];
  experiment_hypothesis?: string;
  framework?: string;
  hook_formula?: string;
  visual_style?: string;
  hook?: string;
  caption?: string;
  script?: string;
  voiceover?: string;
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
  creative_format?: string;
  production_notes?: string;
  scene_plan?: Array<{
    start_sec?: number; duration_sec?: number; shot?: string; action?: string;
    overlay?: string; edit?: string; audio_direction?: string; voiceover?: string;
  }>;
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

function campaignCategoryHint(input: GenerateCreativesInput): string {
  return (input.vision?.product_category ?? input.campaign.name ?? "product").toString();
}
function payloadCta(offer: string | undefined, product: string): string {
  const clean = (offer ?? "").trim();
  if (clean && clean.length <= 28) return clean;
  return `Shop ${product}`.slice(0, 28);
}

function buildFallbackDrafts(
  input: GenerateCreativesInput,
  styleLock: AdStyle
): CreativeDraft[] {
  const product = input.campaign.product_name.trim() || "this product";
  const offer = input.campaign.offer?.trim();
  const audience = input.campaign.audience?.trim();
  const voice = input.campaign.brand_voice?.trim();
  const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24);
  const tags = [product, input.vision?.product_category ?? campaignCategoryHint(input), "newfind"]
    .map((tag) => `#${slug(String(tag))}`)
    .filter((tag) => tag.length > 2);

  return input.platforms.flatMap((platform) => {
    return Array.from({ length: input.variantsPerPlatform }, (_, index) => {
      const framework = COPY_FRAMEWORKS[index % COPY_FRAMEWORKS.length];
      const visibleDetail =
        input.vision?.visible_features?.[index % Math.max(1, input.vision?.visible_features?.length ?? 0)] ??
        input.vision?.visible_features?.[0] ??
        offer ??
        "the detail people notice first";
      const angle = index === 0
        ? `${visibleDetail}`
        : `Why ${product} fits ${audience || "real life"}`;
      const hookFormula = index === 0 ? "specific-detail" : "use-case";
      const creativeFormat = index === 0 ? "product_demo" : "ugc";
      const audienceLine = audience ? ` Made for ${audience}.` : "";
      const offerLine = offer ? ` ${offer}.` : "";
      const voiceLine = voice ? ` Tone: ${voice}.` : "";
      const tease = index === 0
        ? `The ${visibleDetail.toLowerCase()} is the point`
        : `${product}, in real use`;
      const reveal = `${product} puts ${visibleDetail.toLowerCase()} front and center.${audienceLine}${offerLine}`;
      const payoff = index === 0
        ? `${offer || `See ${product} up close`}`
        : `See if ${product} fits your day-to-day.`;
      const scenePlan = index === 0
        ? [
            { start_sec: 0, duration_sec: 3, shot: "Tight opening product shot", action: `Open on ${visibleDetail.toLowerCase()} so the viewer knows what this is instantly`, overlay: tease, edit: "Fast push-in, hard cut" , voiceover: `This is ${product}. The first thing you notice is ${visibleDetail.toLowerCase()}.`},
            { start_sec: 3, duration_sec: 4, shot: "Feature demonstration", action: `Show ${visibleDetail.toLowerCase()} in a real, practical way`, overlay: angle, edit: "Match cut to detail", voiceover: reveal },
            { start_sec: 7, duration_sec: 4, shot: "Product in context", action: "Show the product being used or placed in context", overlay: payoff, edit: "Hold on a clean end frame", voiceover: payoff },
            { start_sec: 11, duration_sec: 3, shot: "Branded end card", action: "Clean product frame with clear CTA", overlay: payloadCta(offer, product), edit: "Soft settle", voiceover: `${payloadCta(offer, product)}.` },
          ]
        : [
            { start_sec: 0, duration_sec: 3, shot: "Creator-style opening", action: "Start with a specific question or moment the product solves", overlay: tease, edit: "Handheld opening, direct cut", voiceover: `If you've been looking at ${product}, here's what actually matters.` },
            { start_sec: 3, duration_sec: 4, shot: "Product detail in hand", action: `Show ${visibleDetail.toLowerCase()} up close`, overlay: angle, edit: "Cut between face and product", voiceover: reveal },
            { start_sec: 7, duration_sec: 4, shot: "Real-life context", action: "Place the product in the moment it's made for", overlay: payoff, edit: "Quick context cut", voiceover: `${audience ? `It makes sense for ${audience}.` : `It fits into real life without trying too hard.`}` },
            { start_sec: 11, duration_sec: 3, shot: "Clear end card", action: "End on product with CTA", overlay: payloadCta(offer, product), edit: "Clean end frame", voiceover: `${payloadCta(offer, product)}.` },
          ];

      if (platform === "youtube") {
        return {
          platform,
          framework,
          hook_formula: hookFormula,
          visual_style: styleLock,
          creative_format: creativeFormat,
          production_notes: index === 0
            ? "Product-demo concept. Film a close-up, one real demonstration and a contextual final shot. Do not add claims not present in the product brief."
            : "UGC-style creator concept, not a real testimonial. Use natural delivery and handheld framing; the creator should not claim to have used the product unless that is true and supplied by the brand.",
          scene_plan: scenePlan,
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
            `20-40s: Show one additional supplied product detail or demonstration.`,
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
          creative_format: creativeFormat,
          production_notes: index === 0
            ? "Product-demo concept. Capture a clear close-up, a real demonstration and a practical context shot."
            : "UGC-style creator concept, not a real testimonial. Natural delivery, handheld framing, and no invented personal-use claims.",
          scene_plan: scenePlan,
          hook: tease,
          caption: `A closer look at ${product}.${audienceLine}${offerLine} What would you want to know before choosing it?`,
          tease,
          reveal,
          payoff,
          accent_callout: offer ? offer.slice(0, 26) : product.slice(0, 24),
          angle_score: { novelty: 8, specificity: 7, hookability: 8, composite: 7.7 },
          script: [
            `0-2s: ${tease}`,
            `2-6s: State the problem it is designed to address, only if the brief confirms it.`,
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
        creative_format: creativeFormat,
        production_notes: index === 0
          ? "Product-demo concept. Use a close-up, a real demonstration and a practical context shot."
          : "UGC-style creator concept, not a real testimonial. Natural delivery, handheld framing, and no invented personal-use claims.",
        scene_plan: scenePlan,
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
  const maxSceneDuration = platform === "youtube" ? 60 : 30;
  const rawScenes = Array.isArray(draft.scene_plan) ? draft.scene_plan.slice(0, 12) : [];
  const sceneDurations = rawScenes.map((scene) => Math.max(0.5, Math.min(12, Number(scene.duration_sec ?? 3) || 3)));
  const rawSceneTotal = sceneDurations.reduce((sum, duration) => sum + duration, 0);
  const sceneScale = rawSceneTotal > maxSceneDuration ? maxSceneDuration / rawSceneTotal : 1;
  let sceneCursor = 0;
  const normalizedScenes = rawScenes.map((scene, index) => {
    const duration = sceneDurations[index] * sceneScale;
    const normalized = {
      start_sec: Math.round(sceneCursor * 100) / 100,
      duration_sec: Math.round(duration * 100) / 100,
      shot: sanitizeSocialText(String(scene.shot ?? "Product detail shot")).slice(0, 180),
      action: sanitizeSocialText(String(scene.action ?? "Show the product clearly")).slice(0, 240),
      overlay: sanitizeSocialText(String(scene.overlay ?? "")).slice(0, 90),
      edit: sanitizeSocialText(String(scene.edit ?? "Clean cut")).slice(0, 120),
      ...(scene.audio_direction ? { audio_direction: sanitizeSocialText(String(scene.audio_direction)).slice(0, 180) } : {}),
      ...(scene.voiceover ? { voiceover: sanitizeSocialText(String(scene.voiceover)).slice(0, 320) } : {}),
    };
    sceneCursor += duration;
    return normalized;
  });

  return {
    hook,
    caption,
    concept_name: draft.concept_name ? sanitizeSocialText(String(draft.concept_name)).slice(0, 100) : undefined,
    strategic_angle: draft.strategic_angle ? sanitizeSocialText(String(draft.strategic_angle)).slice(0, 500) : undefined,
    audience_tension: draft.audience_tension ? sanitizeSocialText(String(draft.audience_tension)).slice(0, 300) : undefined,
    opening_visual: draft.opening_visual ? sanitizeSocialText(String(draft.opening_visual)).slice(0, 300) : undefined,
    proof_required: Array.isArray(draft.proof_required) ? draft.proof_required.map((v) => sanitizeSocialText(String(v))).filter(Boolean).slice(0, 8) : [],
    production_requirements: Array.isArray(draft.production_requirements) ? draft.production_requirements.map((v) => sanitizeSocialText(String(v))).filter(Boolean).slice(0, 8) : [],
    experiment_hypothesis: draft.experiment_hypothesis ? sanitizeSocialText(String(draft.experiment_hypothesis)).slice(0, 300) : undefined,
    script: draft.script ? sanitizeSocialText(String(draft.script)) : undefined,
    voiceover: draft.voiceover ? sanitizeSocialText(String(draft.voiceover)).slice(0, 2400) : undefined,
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
    creative_format: (["direct_response", "ugc", "product_demo", "founder_story", "social_proof", "trend_remix", "educational"] as string[]).includes(String(draft.creative_format))
      ? (String(draft.creative_format) as CreativeFormat)
      : "direct_response",
    production_notes: draft.production_notes ? sanitizeSocialText(String(draft.production_notes)).slice(0, 1200) : undefined,
    scene_plan: normalizedScenes.length ? normalizedScenes as CreativeScene[] : undefined,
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
    vision?.product_name ? `Detected product/brand name (from supplied media): ${vision.product_name}` : null,
    vision?.product_category ? `Detected product category (from supplied media): ${vision.product_category}` : null,
    campaign.offer ? `Offer: ${campaign.offer}` : null,
    campaign.price ? `Price: ${campaign.price}` : null,
    campaign.audience ? `Audience: ${campaign.audience}` : null,
    campaign.brand_voice ? `Brand voice: ${campaign.brand_voice}` : null,
    campaign.goal ? `Goal: ${campaign.goal}` : null,
    campaign.product_url ? `Product URL: ${campaign.product_url}` : null,
    campaign.notes ? `Notes: ${campaign.notes}` : null,
    input.extraNotes ? `User instruction: ${input.extraNotes}` : null,
    input.trendContext?.length
      ? `TREND RESEARCH TO ADAPT (source-backed leads, not proof of causation):\n${input.trendContext.slice(0, 6).map((trend) => [
          `Reference: ${trend.title} (${trend.url})`,
          trend.summary ? `Indexed source summary: ${trend.summary}` : "",
          trend.breakdown ? `Creative breakdown: ${JSON.stringify(trend.breakdown)}` : "",
          `Research priority: ${trend.priority_score ?? "not scored"}/100 (not a virality prediction).`,
        ].filter(Boolean).join("\n")).join("\n\n")}\nUse only details with evidence. If audio, editing, pacing, or visual details are marked unobservable, do not invent them. Adapt the general mechanic into original work.`
      : null,
    input.brandContext ? input.brandContext : null,
    vision
      ? `VISION IS THE PRIMARY SOURCE OF TRUTH FOR THE UPLOADED PRODUCT. Use only the product identity, category, features and claims supported by this analysis. Ignore unrelated demo defaults, stale workspace niche values, and competitor results that do not match this category. Do not reinterpret the product as another category because of a brand-name collision. Vision analysis: ${JSON.stringify(vision)}`
      : asset
        ? `No visual analysis available for this ${asset.kind}; write for a generic product shot.`
        : "No media uploaded; write for a generic product shot.",
    "Benefit-first reel copy: use the supplied product, audience, campaign notes, and visible evidence to explain a concrete customer benefit in the reveal or payoff and in at least one on-screen text line. Make the benefit clear without relying on the viewer to infer it. Never invent product features, results, or guarantees.",
    `Campaign Style Lock: "${styleLock}" (keep visual tone consistent across the batch).`,
    `Produce ${variantsPerPlatform} distinct variants for EACH of: ${platforms.join(", ")}.`,
    "Every requested variant must be strategically different, not merely reworded. Across a batch, vary the audience tension, opening visual, narrative mechanism, creator/production treatment, and payoff. Do not assign the same creative_format twice unless the number of variants exceeds the available formats. Never invent testimonials, product capabilities, statistics, or outcomes.",
    "Make concept_name a clear, literal working title that describes the actual video and its product; avoid vague, poetic, or unrelated titles. For each concept include strategic_angle, audience_tension, opening_visual, proof_required, production_requirements, and a clear experiment_hypothesis. A concept must be executable with the supplied assets or explicitly list the missing footage to capture.",
    "UGC means a believable creator-style concept with natural spoken language, handheld framing, lived-in setting and specific demonstrations. Do not claim a real person used or endorsed the product unless that testimony was supplied. Label invented creator dialogue as a script/concept, never as a real testimonial.",
    "A social-proof concept may only use reviews, ratings, customer quotes or results explicitly present in the supplied brief/assets. If no proof exists, create a demonstration or educational concept instead.",
    "A trend_remix must be based on a source-backed trend in the user brief. Adapt the broad format, pacing, or storytelling mechanic to this brand; do not reproduce another creator's script, exact shot sequence, likeness, watermark, or distinctive edit. If no verified trend source exists, do not pretend a trend is current.",
    "For every video variant, return between 3 and 6 timed storyboard scenes. The renderer follows your storyboard length instead of forcing a fixed four-beat template. Choose the beat count that fits the concept: a simple product question may need 3 beats, a demo or story may need 5-6. Build a coherent arc that opens on a specific question/problem, reveals the relevant product detail, demonstrates or explains the evidence-backed benefit, and lands a concise payoff with a natural CTA. Each scene needs start_sec, duration_sec, a filmable shot, a visible action, a short overlay of 2-6 words, an edit direction, a restrained audio_direction for one sound effect, and a natural spoken voiceover line. Do not repeat the same shot or copy in different scenes. Also return one complete voiceover string containing ONLY the spoken lines in order (no timestamps, scene labels, or stage directions), paced naturally to finish within about 13 seconds. Make scenes executable with supplied assets or explicitly say what new footage must be captured; never imply missing footage already exists.",
    "Use distinct opening visuals and narrative structures between variants. Do not use generic text beats over the same still image as if they were separate product demonstrations. The overlay and voiceover must work together: the overlay is a short visual anchor, while the voiceover answers the viewer's question with supported specifics.",
  ]
    .filter(Boolean)
    .join("\n");

  let drafts: CreativeDraft[] = [];
  let tokensUsed = 0;

  try {
    const result = await generateStrictJson<{ variants: CreativeDraft[] }>({
      system: [
        "You are Roam's senior performance creative director and short-form video producer. You create platform-native organic content and direct-response ads for Instagram, TikTok, and YouTube.",
        "Think in concepts, not caption templates. Each variant needs a different reason to watch, opening image, story structure and production treatment. Prioritize retention, clarity, credibility and conversion.",
        "Writing rules: lead with specific visual proof from the product media, speak in plain human language, make the customer benefit explicit in short on-screen copy, focus on customer benefit over feature lists, and never invent specs, prices, reviews, customer results or testimonials.",
        "Anti-slop rules: NEVER use hollow hype ('game-changer', 'elevate', 'unlock', 'revolutionize', 'seamless', 'leverage', 'AI-powered'), NEVER use em dashes or exclamation-mark spam, NEVER write '#fyp #viral #foryou', and NEVER disclose AI authorship.",
        "If a Brand Brain is supplied, every variant must sound like that account and must never use its banned words.",
        "Respond with ONLY valid JSON.",
      ].join(" "),
      userPrompt: [
        brief.replace(
          `Produce ${variantsPerPlatform} distinct variants for EACH of: ${platforms.join(", ")}.`,
          "Produce only the missing concepts requested below."
        ),
        "",
        "Return JSON: {\"variants\": [ ... ]}",
        "Each variant object:",
        "{ platform, concept_name, strategic_angle, audience_tension, opening_visual, proof_required, production_requirements, experiment_hypothesis, creative_format, framework, hook_formula, visual_style, hook, caption, script, tease, reveal, payoff, production_notes, voiceover, scene_plan: [{ start_sec, duration_sec, shot, action, overlay, edit, audio_direction, voiceover }], accent_callout, angle_score: { novelty, specificity, hookability, composite } (1-10), on_screen_text[], cta, hashtags[], youtube_title, youtube_description, thumbnail_text, why_it_works }",
        "production_notes must cover creator/casting style, location, props, delivery, pacing and sound. Scene plans must total the script duration and be realistic for a small brand to shoot.",
        "For UGC concepts, write dialogue that sounds spontaneous rather than like an ad read. For product demos, show the product solving one specific problem. For founder stories, use first-person claims only if supplied by the user; otherwise write a fill-in prompt, not a fabricated biography.",
        "Include platform-appropriate fields for that platform.",
        "",
        ...platforms.map((p) => PLATFORM_BRIEFS[p]),
      ].join("\n"),
      maxTokens: 7000,
    });
    drafts = Array.isArray(result.data.variants)
      ? result.data.variants.map(coerceDraft)
      : [];
    tokensUsed = result.tokensUsed;
  } catch (error) {
    // Never silently substitute generic template ads for failed model output.
    // That made the product look like it had generated creative when it had
    // actually fallen back to repetitive placeholder copy. Surface the real
    // failure so the user can fix the provider/model configuration.
    const detail = error instanceof Error ? error.message : "Unknown model error";
    throw new Error(`Creative generation failed. No placeholder ads were created. ${detail}`);
  }
  const requiredCount = variantsPerPlatform * platforms.length;
  // Models can return enough concepts but repeat the same format. Keep the
  // distinct formats and ask the model to replace only the missing slots.
  drafts = dedupeCreativeDrafts(drafts).filter(hasCompleteVideoScript);
  const platformForDraft = (draft: CreativeDraft) =>
    platforms.includes(draft.platform as SocialPlatform)
      ? draft.platform as SocialPlatform
      : platforms[0];
  const selectDiverseDrafts = (platform: SocialPlatform) => {
    const platformDrafts = drafts.filter((draft) => platformForDraft(draft) === platform);
    const uniqueFormats = new Set<string>();
    const distinct: CreativeDraft[] = [];
    const remaining: CreativeDraft[] = [];

    for (const draft of platformDrafts) {
      const format = String(draft.creative_format ?? "").toLowerCase();
      if (CREATIVE_FORMATS.includes(format as (typeof CREATIVE_FORMATS)[number]) && !uniqueFormats.has(format)) {
        uniqueFormats.add(format);
        distinct.push(draft);
      } else {
        remaining.push(draft);
      }
    }

    const distinctRequired = Math.min(variantsPerPlatform, CREATIVE_FORMATS.length);
    if (uniqueFormats.size < distinctRequired) {
      if (variantsPerPlatform === 1 && platformDrafts.length > 0) {
        return platformDrafts.slice(0, 1);
      }
      return distinct.slice(0, variantsPerPlatform);
    }
    return [...distinct, ...remaining].slice(0, variantsPerPlatform);
  };
  const getPlatformNeeds = () =>
    platforms.map((platform) => {
      const selected = selectDiverseDrafts(platform);
      const usedFormats = new Set(
        selected.map((draft) => String(draft.creative_format ?? "").toLowerCase())
      );
      const missing = Math.max(0, variantsPerPlatform - selected.length);
      return {
        platform,
        selected,
        missing,
        formats: CREATIVE_FORMATS.filter((format) => !usedFormats.has(format)).slice(0, missing),
      };
    });

  for (let pass = 0; pass < 2; pass += 1) {
    const missingByPlatform = getPlatformNeeds().filter((need) => need.missing > 0);
    if (missingByPlatform.length === 0) break;

    let completion: Awaited<
      ReturnType<typeof generateStrictJson<{ variants: CreativeDraft[] }>>
    >;
    try {
      completion = await generateStrictJson<{ variants: CreativeDraft[] }>({
        system: [
          "You are Roam's senior performance creative director and short-form video producer.",
          "Create only the missing concepts and use the exact creative_format requested for each slot.",
          "Make every concept distinct from the existing concepts and each other.",
          "Never invent product capabilities, statistics, outcomes, or testimonials. Respond with ONLY valid JSON.",
        ].join(" "),
        userPrompt: [
          brief.replace(
            `Produce ${variantsPerPlatform} distinct variants for EACH of: ${platforms.join(", ")}.`,
            "Produce only the missing concepts requested below."
          ),
          "",
          "The prior pass did not fill all required distinct creative-format slots. Complete these exact platform slots:",
          ...missingByPlatform.map(({ platform, missing, formats: missingFormats }) =>
            `- ${platform}: ${missing} additional distinct video concept${missing === 1 ? "" : "s"}${missingFormats.length ? `; use these creative_format values once each: ${missingFormats.join(", ")}` : ""}`
          ),
          `Allowed creative_format values: ${CREATIVE_FORMATS.join(", ")}.`,
          "Do not repeat or closely paraphrase these existing concepts:",
          ...drafts.map((draft) => `- ${draft.platform ?? platforms[0]} | ${draft.concept_name ?? ""} | ${draft.hook ?? ""} | ${draft.creative_format ?? ""}`),
          "",
          "Return JSON: {\"variants\": [ ... ]}",
          "Each variant must include platform, concept_name, strategic_angle, audience_tension, opening_visual, proof_required, production_requirements, experiment_hypothesis, creative_format, framework, visual_style, hook, caption, script, production_notes, voiceover, scene_plan with at least 3 timed shots, on_screen_text, cta, hashtags, and why_it_works.",
          ...missingByPlatform.map(({ platform }) => PLATFORM_BRIEFS[platform]),
        ].join("\n"),
        maxTokens: 7000,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown model error";
      throw new Error(`The model returned an incomplete batch and could not fill the missing concepts. No videos were rendered. ${detail}`);
    }
    drafts = dedupeCreativeDrafts([
      ...drafts,
      ...(Array.isArray(completion.data.variants)
        ? completion.data.variants.map(coerceDraft)
        : []),
    ]).filter(hasCompleteVideoScript);
    tokensUsed += completion.tokensUsed;
    if (!Array.isArray(completion.data.variants) || completion.data.variants.length === 0) break;
  }

  const finalPlatformNeeds = getPlatformNeeds();
  drafts = finalPlatformNeeds.flatMap((need) => need.selected);

  const underproduced = drafts.filter((draft) => !hasCompleteVideoScript(draft));
  if (underproduced.length) {
    throw new Error(`Creative generation returned ${underproduced.length} concept(s) without a complete script and at least 3 storyboard shots. No incomplete concepts were saved.`);
  }
  if (drafts.length < requiredCount) {
    const unresolvedFormats = finalPlatformNeeds
      .filter((need) => need.missing > 0)
      .map((need) => `${need.platform}: ${need.missing} distinct concept${need.missing === 1 ? "" : "s"}`)
      .join("; ");
    throw new Error(
      `The model could not produce the requested number of complete, distinct video concepts after two completion attempts (${unresolvedFormats}). No concepts were saved and video rendering did not start. Try a different model or request fewer concepts.`
    );
  }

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
    if (input.trendContext?.length) {
      payload.trend_context = input.trendContext.slice(0, 8).map((trend) => ({
        title: trend.title,
        url: trend.url,
        published_at: trend.published_at ?? null,
        summary: trend.summary?.slice(0, 900),
        priority_score: trend.priority_score,
        priority_reasons: trend.priority_reasons?.slice(0, 4),
        breakdown: trend.breakdown ?? null,
      }));
    }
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


/** Independent post-render review. It scores the work and names concrete fixes; it never predicts virality. */
export async function reviewCreativeBatch(
  creatives: Creative[],
  campaign: Campaign
): Promise<Creative[]> {
  if (!creatives.length) return [];
  let reviews: Array<{
    creative_id: string; score: number; verdict: "ready" | "revise" | "manual_review";
    strengths: string[]; issues: string[]; next_actions: string[]; evidence: string;
  }> = [];
  try {
    const result = await generateStrictJson<{ reviews: typeof reviews }>({
      system: [
        "You are a skeptical senior creative QA reviewer for short-form social video.",
        "Review the actual concept, storyboard, script, rendered technical report and available media notes.",
        "Do not predict views or call anything viral. Penalize generic hooks, unsupported claims, repeated concepts, impossible shots, weak product integration, fake testimonials, pacing gaps and missing proof.",
        "For video, check that the four beats form one clear story, each overlay matches its spoken line, shot/action directions are visibly distinct and executable with the supplied media, and audio claims match rendered_audio_mode. Penalize repeated framing and any promise of a demonstration the available media cannot show.",
        "A technical export pass does not mean the ad is creatively good. A photo-only render must not be described as generated live-action footage.",
        "Return strict JSON only. Use verdict ready only when the concept is specific, credible and executable; otherwise revise.",
      ].join(" "),
      userPrompt: JSON.stringify({
        campaign: { product: campaign.product_name, offer: campaign.offer, audience: campaign.audience, goal: campaign.goal },
        creatives: creatives.map((creative) => ({
          id: creative.id, platform: creative.platform, payload: {
            concept_name: creative.payload.concept_name,
            strategic_angle: creative.payload.strategic_angle,
            creative_format: creative.payload.creative_format,
            hook: creative.payload.hook,
            script: creative.payload.script,
            voiceover: creative.payload.voiceover,
            scene_plan: creative.payload.scene_plan,
            production_notes: creative.payload.production_notes,
            why_it_works: creative.payload.why_it_works,
            vision_notes: creative.payload.vision_notes,
            preflight: creative.payload.preflight,
            production_qa: creative.payload.production_qa,
            rendered_audio_mode: creative.payload.rendered_audio_mode,
            rendered_visual_review: creative.payload.rendered_visual_review,
          },
        })),
        expected: "Return {reviews:[{creative_id,score (1-10),verdict, strengths[], issues[], next_actions[], evidence}]} with exactly one review per creative.",
      }),
      maxTokens: 2400,
    });
    reviews = Array.isArray(result.data.reviews) ? result.data.reviews : [];
  } catch {
    // The deterministic fallback is intentionally conservative and clearly labeled.
    reviews = creatives.map((creative) => ({
      creative_id: creative.id,
      score: creative.payload.production_qa?.score && creative.payload.preflight
        ? Math.min(7, Math.round((creative.payload.production_qa.score / 100 * 5 + creative.payload.preflight.total / 10 * 5) * 10) / 10)
        : 5,
      verdict: "manual_review" as const,
      strengths: ["Storyboard and technical export metadata are available."],
      issues: ["AI creative review was unavailable; a human should inspect the actual video."],
      next_actions: ["Watch the complete export with sound before approving."],
      evidence: "Deterministic fallback only; no semantic model review completed.",
    }));
  }
  const byId = new Map(reviews.map((review) => [review.creative_id, review]));
  const output: Creative[] = [];
  for (const creative of creatives) {
    const review = byId.get(creative.id);
    const normalized = review ? {
      score: Math.max(1, Math.min(10, Number(review.score) || 5)),
      verdict: (review.verdict === "ready" || review.verdict === "revise" || review.verdict === "manual_review" ? review.verdict : "manual_review") as "ready" | "revise" | "manual_review",
      strengths: Array.isArray(review.strengths) ? review.strengths.filter(Boolean).slice(0, 5) : [],
      issues: Array.isArray(review.issues) ? review.issues.filter(Boolean).slice(0, 6) : [],
      next_actions: Array.isArray(review.next_actions) ? review.next_actions.filter(Boolean).slice(0, 6) : [],
      evidence: String(review.evidence || "Review evidence was not supplied.").slice(0, 500),
      reviewed_at: new Date().toISOString(),
    } : {
      score: 5, verdict: "manual_review" as const, strengths: [],
      issues: ["Reviewer did not return a result for this creative."],
      next_actions: ["Watch the complete export before approval."],
      evidence: "Missing reviewer result.", reviewed_at: new Date().toISOString(),
    };
    output.push(await updateCreative(creative.id, {
      payload: { ...creative.payload, production_review: normalized },
    }));
  }
  return output;
}

export interface CreativeRevisionFeedback {
  issues: string[];
  nextActions: string[];
  visualIssues?: string[];
  preflightFixes?: string[];
  brandContext?: string | null;
  brand?: BrandProfile | null;
}

/**
 * Revises an existing creative draft using concrete QA/visual/preflight issues,
 * returning the updated creative and token spend for autonomous self-critique.
 */
export async function reviseCreative(
  creative: Creative,
  campaign: Campaign,
  feedback: CreativeRevisionFeedback
): Promise<{ creative: Creative; tokensUsed: number }> {
  const result = await generateStrictJson<{ variant: CreativeDraft }>({
    system: [
      "You are Roam's senior creative director revising a short-form ad draft after QA review.",
      "Fix every named issue directly while keeping the product identity, format, and truthful claims intact.",
      "Never invent testimonials, metrics, or unverified specs. Avoid hype filler ('game-changer', 'elevate', 'unlock', 'seamless') and em dashes.",
      "Respond with ONLY valid JSON.",
    ].join(" "),
    userPrompt: JSON.stringify({
      campaign: {
        product_name: campaign.product_name,
        offer: campaign.offer,
        audience: campaign.audience,
        goal: campaign.goal,
      },
      brand_context: feedback.brandContext ?? null,
      platform: creative.platform,
      current_draft: {
        concept_name: creative.payload.concept_name,
        strategic_angle: creative.payload.strategic_angle,
        creative_format: creative.payload.creative_format,
        framework: creative.payload.framework,
        visual_style: creative.payload.visual_style,
        hook: creative.payload.hook,
        caption: creative.payload.caption,
        script: creative.payload.script,
        voiceover: creative.payload.voiceover,
        tease: creative.payload.tease,
        reveal: creative.payload.reveal,
        payoff: creative.payload.payoff,
        on_screen_text: creative.payload.on_screen_text,
        cta: creative.payload.cta,
        hashtags: creative.payload.hashtags,
        youtube_title: creative.payload.youtube_title,
        youtube_description: creative.payload.youtube_description,
        thumbnail_text: creative.payload.thumbnail_text,
        production_notes: creative.payload.production_notes,
        scene_plan: creative.payload.scene_plan,
      },
      qa_feedback: {
        creative_issues: feedback.issues,
        required_actions: feedback.nextActions,
        visual_issues: feedback.visualIssues ?? [],
        preflight_fixes: feedback.preflightFixes ?? [],
      },
      instructions:
        "Return {\"variant\": { ... }} with an improved hook, caption, script, voiceover, 4-beat scene_plan (each with start_sec, duration_sec, shot, action, overlay, edit, audio_direction, voiceover), on_screen_text, and cta. Keep overlays 2-6 words and make every scene visibly distinct.",
    }),
    maxTokens: 4500,
  });

  const revisedDraft = coerceDraft(result.data?.variant ?? {});
  if (!hasCompleteVideoScript(revisedDraft)) {
    return { creative, tokensUsed: result.tokensUsed };
  }

  const styleLock: AdStyle =
    creative.payload.visual_style ?? "editorial";
  const nextPayload = normalizePayload(
    {
      ...revisedDraft,
      platform: creative.platform,
      creative_format: revisedDraft.creative_format || creative.payload.creative_format,
      framework: revisedDraft.framework || creative.payload.framework,
      visual_style: creative.payload.visual_style,
    },
    creative.platform,
    styleLock
  );
  nextPayload.vision_notes = creative.payload.vision_notes;
  nextPayload.trend_context = creative.payload.trend_context;
  nextPayload.preflight = scoreCreative({
    platform: creative.platform,
    payload: nextPayload,
    campaign,
    brand: feedback.brand ?? null,
  });

  const updated = await updateCreative(creative.id, { payload: nextPayload });
  return { creative: updated, tokensUsed: result.tokensUsed };
}
