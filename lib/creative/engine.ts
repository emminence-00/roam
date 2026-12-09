import { analyzeImage, generateStrictJson } from "@/lib/llm";
import { createCreative } from "@/lib/db";
import {
  extractVideoFrame,
  readAssetBytes,
  resolveAssetUrl,
} from "@/lib/assets/storage";
import type {
  Asset,
  Campaign,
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
}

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

  const frame = await extractVideoFrame(asset.storage_path);
  if (frame) {
    return {
      imageUrl: `data:image/png;base64,${frame.toString("base64")}`,
      kind: "video_frame",
    };
  }

  return { imageUrl: null, kind: null };
}

const PLATFORM_BRIEFS: Record<SocialPlatform, string> = {
  tiktok: [
    "TikTok: hook must land in the first 2 seconds.",
    "caption: max 2200 characters, conversational, 3-6 hashtags, no emoji spam.",
    "script: timestamped beats (0-3s, 3-8s, 8-15s...) for a 15-30s video.",
    "on_screen_text: 3-5 short punchy lines, max 6 words each.",
  ].join(" "),
  instagram: [
    "Instagram: caption max 2200 characters, first line must be a scroll-stopper.",
    "on_screen_text: carousel slides, 4-6 lines, max 7 words each.",
    "hashtags: 5-10, mix broad and niche.",
  ].join(" "),
  youtube: [
    "YouTube: youtube_title max 100 characters, specific and searchable, no clickbait lies.",
    "youtube_description: 2-4 sentences, include the offer and a natural CTA, 5-10 tags.",
    "script: 30-60 second structure (0-5s hook, problem, demo, proof, CTA).",
    "thumbnail_text: max 5 words, high contrast.",
  ].join(" "),
};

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
      ? "This is a still frame taken from a product video."
      : "This is a product photo.";

  try {
    const result = await analyzeImage<VisionNotes>({
      imageUrl,
      system: [
        "You are a creative director reviewing a product photo for organic social ads.",
        "Describe only what you can actually see. Never invent specs, prices or results.",
        "Respond with ONLY valid JSON.",
      ].join(" "),
      userPrompt: [
        mediaLabel,
        "Inspect this product media and return JSON with:",
        "product_summary (what the product is and what the shot shows),",
        "visible_features (array of concrete visible details),",
        "hook_angles (array of 3 curiosity/benefit angles the shot supports),",
        "on_screen_text_suggestions (array of 4 short overlay lines that fit this image),",
        "image_quality (one short sentence: is it usable as an ad, and why),",
        "risks (array of anything that would get the ad rejected or underperform).",
      ].join(" "),
    });
    return result.data;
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
}

interface CreativeDraft {
  platform?: string;
  hook?: string;
  caption?: string;
  script?: string;
  on_screen_text?: string[];
  cta?: string;
  hashtags?: string[];
  youtube_title?: string;
  youtube_description?: string;
  thumbnail_text?: string;
  why_it_works?: string;
}

function buildFallbackDrafts(
  input: GenerateCreativesInput
): CreativeDraft[] {
  const product = input.campaign.product_name.trim() || "this product";
  const offer = input.campaign.offer?.trim();
  const audience = input.campaign.audience?.trim();
  const voice = input.campaign.brand_voice?.trim();
  const tags = [
    product,
    "new",
    "discover",
  ].map((tag) => `#${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}`).filter((tag) => tag !== "#");

  return input.platforms.flatMap((platform) => {
    return Array.from({ length: input.variantsPerPlatform }, (_, index) => {
      const angle = index === 0 ? "One detail that makes it useful" : "Why it deserves a closer look";
      const audienceLine = audience ? ` Made for ${audience}.` : "";
      const offerLine = offer ? ` ${offer}.` : "";
      const voiceLine = voice ? ` Tone: ${voice}.` : "";

      if (platform === "youtube") {
        return {
          platform,
          hook: `${product}: ${angle}`,
          caption: `Meet ${product}.${audienceLine}${offerLine}`,
          script: `0-5s: ${angle}.\n5-20s: Show ${product} and the problem it solves.\n20-45s: Give a clear, honest demonstration.\n45-60s: ${offerLine.trim() || "Try it and decide for yourself."}`,
          on_screen_text: [product, angle, "See it in action"],
          cta: "Watch, learn, and decide.",
          hashtags: tags,
          youtube_title: `${product}: ${angle}`.slice(0, 100),
          youtube_description: `A clear look at ${product}.${audienceLine}${offerLine}${voiceLine}`,
          thumbnail_text: angle,
          why_it_works: "The concrete visual angle gives viewers a reason to watch.",
        };
      }

      if (platform === "tiktok") {
        return {
          platform,
          hook: `Wait until you see ${product}`,
          caption: `A quick look at ${product}.${audienceLine}${offerLine} Would you try it?`,
          script: `0-3s: Wait until you see ${product}.\n3-8s: Show the most useful detail.\n8-15s: Demonstrate it naturally.\n15-30s: ${offerLine.trim() || "Share your thoughts."}`,
          on_screen_text: [product, angle, "Worth a closer look"],
          cta: "Save this for later",
          hashtags: tags,
          why_it_works: "The hook creates curiosity while the demo stays honest and visual.",
        };
      }

      return {
        platform,
        hook: `${angle}: ${product}`,
        caption: `Meet ${product}.${audienceLine}${offerLine} A closer look at what makes it worth considering.`,
        on_screen_text: [product, angle, "Take a closer look"],
        cta: "Learn more",
        hashtags: tags,
        why_it_works: "It leads with a specific visual benefit instead of empty hype.",
      };
    });
  });
}

function normalizePayload(draft: CreativeDraft): CreativePayload {
  return {
    hook: String(draft.hook ?? "").trim(),
    caption: String(draft.caption ?? "").trim(),
    script: draft.script ? String(draft.script).trim() : undefined,
    on_screen_text: Array.isArray(draft.on_screen_text)
      ? draft.on_screen_text.map((line) => String(line).trim()).filter(Boolean).slice(0, 8)
      : [],
    cta: draft.cta ? String(draft.cta).trim() : undefined,
    hashtags: Array.isArray(draft.hashtags)
      ? draft.hashtags
          .map((tag) => String(tag).trim().replace(/^#/, "#"))
          .filter(Boolean)
          .slice(0, 12)
      : [],
    youtube_title: draft.youtube_title
      ? String(draft.youtube_title).trim().slice(0, 100)
      : undefined,
    youtube_description: draft.youtube_description
      ? String(draft.youtube_description).trim()
      : undefined,
    thumbnail_text: draft.thumbnail_text
      ? String(draft.thumbnail_text).trim().slice(0, 60)
      : undefined,
    why_it_works: draft.why_it_works ? String(draft.why_it_works).trim() : undefined,
  };
}

/**
 * The core engine: vision reads the product media, the copy model turns that
 * into platform-native ad creatives, and each variant is persisted.
 */
export async function generateCreatives(
  input: GenerateCreativesInput
): Promise<{ creatives: Creative[]; vision: VisionNotes | null; tokensUsed: number }> {
  const { campaign, asset, platforms, variantsPerPlatform } = input;
  if (platforms.length === 0) {
    throw new Error("Pick at least one platform.");
  }

  const vision = await analyzeAsset(asset);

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
    vision
      ? `Vision analysis of the uploaded media: ${JSON.stringify(vision)}`
      : asset
        ? `No visual analysis available for this ${asset.kind}; write for a generic product shot.`
        : "No media uploaded; write for a generic product shot.",
    `Produce ${variantsPerPlatform} distinct variants for EACH of: ${platforms.join(", ")}.`,
    "Each variant must use a different angle. Be specific and concrete, never hype without evidence.",
  ]
    .filter(Boolean)
    .join("\n");

  let drafts: CreativeDraft[] = [];
  let tokensUsed = 0;

  try {
    const result = await generateStrictJson<{ variants: CreativeDraft[] }>({
      system: [
        "You are Roam's performance creative writer.",
        "You write organic (non-paid) social ads that read like a real person sharing something useful.",
        "No fake claims, no fake numbers, no fake testimonials, no '#fyp #viral' spam.",
        "Respond with ONLY valid JSON.",
      ].join(" "),
      userPrompt: [
        brief,
        "",
        "Return JSON: {\"variants\": [ ... ]}",
        "Each variant object:",
        "{ platform, hook, caption, script, on_screen_text[], cta, hashtags[], youtube_title, youtube_description, thumbnail_text, why_it_works }",
        "Only include the platform-specific fields for that platform.",
        "",
        ...platforms.map((p) => PLATFORM_BRIEFS[p]),
      ].join("\n"),
      maxTokens: 4000,
    });
    drafts = Array.isArray(result.data.variants) ? result.data.variants : [];
    tokensUsed = result.tokensUsed;
  } catch {
    drafts = buildFallbackDrafts(input);
  }
  if (drafts.length === 0) {
    drafts = buildFallbackDrafts(input);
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

    const payload = normalizePayload(draft);
    payload.vision_notes = vision ? JSON.stringify(vision) : undefined;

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
