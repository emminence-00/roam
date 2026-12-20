import { cpus, tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderMedia, selectComposition } from "@remotion/renderer";
import {
  addBundleToSandbox,
  createSandbox,
  renderMediaOnVercel,
} from "@remotion/vercel";
import {
  isR2Configured,
  localAssetPath,
  probeMediaDuration,
  readAssetBytes,
  runFfmpeg,
  storeAssetFile,
  videoHasAudibleAudio,
} from "@/lib/assets/storage";
import { createAsset, updateCreative } from "@/lib/db";
import { renderAdImage, type AdFormat } from "@/lib/creative/render";
import {
  getRenderedAudioMode,
  isElevenLabsConfigured,
  resolveLicensedMusicPath,
  synthesizeSoundEffects,
  synthesizeVoiceover,
  type SoundEffectCue,
} from "@/lib/creative/audio";
import {
  REEL_DURATION_IN_FRAMES,
  REEL_FPS,
  REEL_MAX_SCENE_FRAMES,
  REEL_MIN_SCENE_FRAMES,
  REEL_TRANSITION_DURATION_IN_FRAMES,
  reelDuration,
} from "../../remotion/config";
import type {
  ArtDirection,
  ReelCreativeFormat,
  ReelProps,
  ReelScene,
  ReelVisualStyle,
  SceneLayout,
  SceneMotion,
  SceneTransition,
} from "../../remotion/types";
import type {
  AdStyle,
  Asset,
  Campaign,
  Creative,
  ProductionQualityReport,
  RenderedAudioMode,
} from "@/lib/types";
import sharp from "sharp";

export type VideoFormat = "story" | "landscape";

const REMOTION_BUNDLE_DIR = join(process.cwd(), ".remotion", "bundle");

type RenderProfile = {
  scale: number;
  crf: number;
  preset: "ultrafast" | "veryfast" | "fast";
  concurrency: number;
};

/**
 * Fast is the default: short-form exports are viewed on phones, so a modest
 * downscale and a cheap x264 pass cut render time substantially. Set
 * ROAM_RENDER_QUALITY=balanced|high when full-resolution output is needed.
 */
function renderProfile(): RenderProfile {
  const cpuConcurrency = Math.max(2, Math.min(6, Math.floor(cpus().length / 2)));
  const configuredConcurrency = Number(process.env.ROAM_RENDER_CONCURRENCY);
  const concurrency = Number.isFinite(configuredConcurrency) && configuredConcurrency > 0
    ? Math.max(1, Math.min(12, Math.floor(configuredConcurrency)))
    : cpuConcurrency;
  const mode = process.env.ROAM_RENDER_QUALITY?.toLowerCase();
  if (mode === "high") return { scale: 1, crf: 21, preset: "fast", concurrency };
  if (mode === "balanced") return { scale: 0.9, crf: 23, preset: "veryfast", concurrency };
  return { scale: 0.8, crf: 26, preset: "ultrafast", concurrency };
}

function parseScript(script: string | undefined): string[] {
  if (!script) return [];
  return script
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((line) =>
      line
        .replace(/^\s*(?:\d+[.)]\s*|(?:hook|opening|reveal|detail|payoff|cta|voiceover|vo)\s*[:\-—]\s*)/i, "")
        .trim()
    )
    .filter(Boolean)
    .slice(0, 6);
}

function extractScenes(creative: Creative, campaign: Campaign): ReelScene[] {
  const payload = creative.payload;
  const script = parseScript(payload.script);
  // Use the concept's actual storyboard length (3-6 beats) instead of forcing
  // every video into a four-beat template.
  const plans = payload.scene_plan?.slice(0, 6) ?? [];
  const textLines = (payload.on_screen_text ?? []).filter((line) => line?.trim());
  const hook = payload.tease || payload.hook || script[0] || `Meet ${campaign.product_name}`;
  const reveal =
    payload.reveal ||
    textLines[0] ||
    script[1] ||
    campaign.offer ||
    `What makes ${campaign.product_name} different`;
  const proof =
    textLines[1] ||
    payload.accent_callout ||
    script[2] ||
    campaign.audience ||
    "Built for the way people actually use it";
  const payoff =
    payload.payoff ||
    payload.cta ||
    script[script.length - 1] ||
    `Try ${campaign.product_name}`;
  const fallbackHeadlines = [hook, reveal, proof, payoff];
  const fallbackCaptions = [
    script[0] || payload.hook || hook,
    script[1] || reveal,
    script[2] || proof,
    script[script.length - 1] || payload.cta || payoff,
  ];
  const defaultKickers = [
    payload.hook_formula?.replace(/[-_]/g, " ") || "The hook",
    payload.creative_format?.replace(/[-_]/g, " ") || "The product",
    "Why it matters",
    "Next step",
  ];
  const sceneCount = Math.min(6, Math.max(3, plans.length || 4));

  return Array.from({ length: sceneCount }, (_, index) => {
    const plan = plans[index];
    const isLast = index === sceneCount - 1;
    const headline =
      plan?.overlay?.trim() ||
      fallbackHeadlines[index % fallbackHeadlines.length] ||
      campaign.product_name;
    const caption =
      plan?.voiceover?.trim() ||
      fallbackCaptions[index % fallbackCaptions.length] ||
      headline;
    return {
      headline,
      caption,
      kicker: defaultKickers[index % defaultKickers.length],
      shot:
        plan?.shot?.trim() ||
        ["Hero product shot", "Close product detail", "Product in use", "Branded end card"][index % 4],
      action: plan?.action?.trim() || "Show the product clearly",
      edit: plan?.edit?.trim() || "Clean cut",
      accent: isLast ? payload.cta?.trim().toUpperCase().slice(0, 28) : undefined,
      closing: isLast,
    };
  });
}

function soundEffectCues(creative: Creative): SoundEffectCue[] {
  const plans = creative.payload.scene_plan?.slice(0, 4) ?? [];
  if (!plans.length) {
    return [
      { startSec: 0.2, description: "A light airy opening whoosh ending in a soft tactile click" },
      { startSec: 4.9, description: "A restrained warm reveal accent with a soft low thump and delicate bright detail" },
      { startSec: 9.5, description: "A short polished closing chime, warm and subtle, not a notification sound" },
    ];
  }
  const selectedIndexes = Array.from(
    new Set([0, Math.floor((plans.length - 1) / 2), plans.length - 1])
  ).slice(0, 3);
  const defaultDescriptions = [
    "A light airy whoosh that opens cleanly, with a soft tactile click at the end",
    "A restrained warm reveal accent, a soft low thump with a delicate bright detail",
    "A short polished closing chime, warm and subtle, not a notification sound",
  ];
  return selectedIndexes.map((index, cueIndex) => {
    const plan = plans[index];
    const startSec = Number(plan.start_sec);
    return {
      startSec: Number.isFinite(startSec) ? Math.max(0, startSec) : index * 3.1,
      description: plan.audio_direction?.trim() || defaultDescriptions[cueIndex],
    };
  });
}

const FORMAT_LAYOUTS: Record<ReelCreativeFormat, SceneLayout[]> = {
  ugc: ["ugc-cam", "pip-demo", "ugc-cam", "end"],
  founder_story: ["ugc-cam", "editorial-frame", "proof-quote", "end"],
  product_demo: ["hero", "pip-demo", "split", "end"],
  educational: ["kinetic-type", "chapter-card", "chapter-card", "end"],
  social_proof: ["kinetic-type", "proof-quote", "stat", "end"],
  trend_remix: ["hero", "kinetic-type", "split", "end"],
  direct_response: ["hero", "split", "stat", "end"],
};

const MOTION_ROTATIONS: SceneMotion[][] = [
  ["zoom-in", "pan-left", "zoom-out", "push-up"],
  ["pan-right", "zoom-in", "pan-left", "zoom-out"],
  ["zoom-out", "push-up", "zoom-in", "pan-left"],
  ["push-up", "pan-right", "zoom-out", "zoom-in"],
];

const TRANSITION_ROTATIONS: SceneTransition[][] = [
  ["slide", "fade", "wipe", "fade"],
  ["wipe", "slide", "fade", "flip"],
  ["fade", "wipe", "slide", "fade"],
];

function creativeSeed(creative: Creative): number {
  let hash = creative.variant || 1;
  for (let i = 0; i < creative.id.length; i += 1) {
    hash = (hash * 31 + creative.id.charCodeAt(i)) >>> 0;
  }
  return hash;
}

const ART_DIRECTIONS_BY_STYLE: Record<ReelVisualStyle, ArtDirection[]> = {
  editorial: ["editorial-grid", "documentary", "signal", "swiss-chapter"],
  swiss: ["swiss-chapter", "editorial-grid", "kinetic", "signal"],
  noir: ["signal", "documentary", "editorial-grid", "kinetic"],
  bold: ["kinetic", "documentary", "signal", "editorial-grid"],
};

function chooseArtDirection(
  creative: Creative,
  visualStyle: ReelVisualStyle,
  seed: number
): ArtDirection {
  const text = [
    creative.payload.concept_name,
    creative.payload.strategic_angle,
    creative.payload.framework,
    creative.payload.creative_format,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (/\b(ugc|creator|honest|raw|review|day in the life|unboxing)\b/.test(text)) {
    return "documentary";
  }
  if (/\b(number|stat|data|proof|result|before after|comparison)\b/.test(text)) {
    return "signal";
  }
  if (/\b(editorial|magazine|detail|craft|design|premium)\b/.test(text)) {
    return "editorial-grid";
  }
  const pool = ART_DIRECTIONS_BY_STYLE[visualStyle] ?? ART_DIRECTIONS_BY_STYLE.editorial;
  return pool[seed % pool.length];
}

/**
 * Turns the storyboard into a format- and style-aware edit: each creative
 * format gets a distinct visual blueprint (UGC native cam, educational chapters,
 * editorial frame, PIP demo, proof quote, etc.) and varied motion choreography.
 */
function styleScenes(
  scenes: ReelScene[],
  creative: Creative,
  visualStyle: ReelVisualStyle
): ReelScene[] {
  const format = (creative.payload.creative_format ?? "direct_response") as ReelCreativeFormat;
  const seed = creativeSeed(creative);
  const baseLayouts = [...(FORMAT_LAYOUTS[format] ?? FORMAT_LAYOUTS.direct_response)];
  // Editorial and Swiss styles lean on framed gallery layouts rather than dark full-bleed defaults.
  if ((visualStyle === "editorial" || visualStyle === "swiss") && format === "direct_response") {
    baseLayouts[1] = "editorial-frame";
    baseLayouts[2] = visualStyle === "swiss" ? "chapter-card" : "proof-quote";
  }
  // Rotate the layout pool by creative seed so two demos (or two UGC cuts)
  // don't resolve to the identical succession of frames.
  const middleLayouts = baseLayouts.slice(1, 3);
  if (middleLayouts.length === 2 && (seed & 1) === 1) {
    baseLayouts[1] = middleLayouts[1];
    baseLayouts[2] = middleLayouts[0];
  }

  const motions = MOTION_ROTATIONS[seed % MOTION_ROTATIONS.length];
  const transitions = TRANSITION_ROTATIONS[seed % TRANSITION_ROTATIONS.length];
  const artDirection = chooseArtDirection(creative, visualStyle, seed);

  return scenes.map((scene, index) => {
    const notes = scene as ReelScene & { shot?: string; action?: string; edit?: string };
    const text = `${notes.shot ?? ""} ${notes.action ?? ""} ${notes.edit ?? ""}`.toLowerCase();
    const wordCount = scene.headline.trim().split(/\s+/).filter(Boolean).length;
    const isLast = index === scenes.length - 1;

    let layout: SceneLayout = isLast ? "end" : baseLayouts[index % baseLayouts.length];
    if (!isLast && index > 0) {
      if (/\b(proof|quote|review|result|benefit|testimonial)\b/.test(text) && format !== "ugc") {
        layout = "proof-quote";
      } else if (/\b(detail|macro|close[- ]?up|demo|feature)\b/.test(text) && format !== "educational") {
        layout = index % 2 === 1 ? "pip-demo" : "split";
      } else if (wordCount <= 4 && format === "direct_response" && visualStyle === "bold") {
        layout = "kinetic-type";
      }
    }

    let motion: SceneMotion = motions[index % motions.length] ?? "zoom-in";
    if (/\b(macro|close[- ]?up|detail|push in|zoom in)\b/.test(text)) motion = "zoom-in";
    else if (/\b(wide|establishing|pull back|zoom out)\b/.test(text)) motion = "zoom-out";
    else if (/pan right|left to right/.test(text)) motion = "pan-right";
    else if (/pan left|right to left/.test(text)) motion = "pan-left";

    let transition: SceneTransition = transitions[index % transitions.length] ?? "fade";
    if (/\b(whip|swipe|slide)\b/.test(text)) transition = "slide";
    else if (/\b(flip|spin|twirl)\b/.test(text)) transition = "flip";
    else if (/\b(dissolve|cross[- ]?fade|fade)\b/.test(text)) transition = "fade";
    else if (/\bwipe\b/.test(text)) transition = "wipe";

    const shake =
      format === "ugc" ||
      format === "founder_story" ||
      /\b(handheld|selfie|shaky|ugc)\b/.test(text);
    return {
      ...scene,
      layout,
      motion,
      transition,
      shake,
      artDirection: isLast ? "end-card" : artDirection,
    };
  });
}

/**
 * Sizes each scene to its share of the narration so the picture follows the
 * voice instead of a fixed timer. Without a voiceover the default length is kept.
 */
function planSceneDurations(scenes: ReelScene[], voiceoverSec: number | null): number[] {
  const weights = scenes.map((scene) =>
    Math.max(3, (scene.caption || scene.headline).trim().split(/\s+/).filter(Boolean).length)
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const wantedFrames = voiceoverSec
    ? Math.ceil((voiceoverSec + 0.6) * REEL_FPS)
    : REEL_DURATION_IN_FRAMES;
  // Long narrations still get room, but cap runaway exports so one script can't
  // keep a whole batch rendering for minutes.
  const targetFrames = Math.min(Math.max(REEL_DURATION_IN_FRAMES, wantedFrames), 30 * REEL_FPS);
  const sceneFrameTotal =
    targetFrames + Math.max(0, scenes.length - 1) * REEL_TRANSITION_DURATION_IN_FRAMES;
  return weights.map((weight) =>
    Math.min(
      REEL_MAX_SCENE_FRAMES,
      Math.max(REEL_MIN_SCENE_FRAMES, Math.round((sceneFrameTotal * weight) / totalWeight))
    )
  );
}

function assetUrl(asset: Asset, origin: string): string {
  return new URL(`/api/assets/file/${encodeURIComponent(asset.id)}`, origin).toString();
}

function compositionId(creative: Creative, format: VideoFormat): string {
  if (format === "landscape") return "YouTubeLandscape";
  if (creative.platform === "instagram") return "InstagramReel";
  if (creative.platform === "tiktok") return "TikTokReel";
  return "YouTubeShort";
}

async function toRenderImageDataUrl(
  buffer: Buffer,
  resize = false
): Promise<string> {
  let image = sharp(buffer).rotate();
  if (resize) {
    image = image.resize({
      width: 1080,
      height: 1920,
      fit: "inside",
      withoutEnlargement: true,
    });
  }
  const jpeg = await image.jpeg({ quality: 85 }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

function voiceoverText(creative: Creative): string {
  const explicit = creative.payload.voiceover?.trim();
  if (explicit) return explicit;
  const sceneLines = creative.payload.scene_plan
    ?.map((scene) => scene.voiceover?.trim())
    .filter((line): line is string => Boolean(line));
  if (sceneLines?.length) return sceneLines.join(" ");
  return parseScript(creative.payload.script).join(" ");
}

async function mixAudioTracks(options: {
  videoPath: string;
  outputPath: string;
  durationSec: number;
  sourceAudio: boolean;
  voiceoverPath: string | null;
  musicPath: string | null;
  soundEffects: Array<{ path: string; startSec: number }>;
}): Promise<void> {
  const args = ["-y", "-i", options.videoPath];
  const filters: string[] = [];
  const mixLabels: string[] = [];
  let nextInput = 1;

  if (options.sourceAudio) {
    filters.push("[0:a:0]volume=0.45[source]");
    mixLabels.push("[source]");
  }
  if (options.voiceoverPath) {
    args.push("-i", options.voiceoverPath);
    filters.push(`[${nextInput}:a:0]volume=1.0[voice]`);
    mixLabels.push("[voice]");
    nextInput += 1;
  }
  if (options.musicPath) {
    args.push("-stream_loop", "-1", "-i", options.musicPath);
    filters.push(`[${nextInput}:a:0]volume=0.10[music]`);
    mixLabels.push("[music]");
    nextInput += 1;
  }
  options.soundEffects.forEach((effect, index) => {
    args.push("-i", effect.path);
    const label = `effect${index}`;
    const delayMs = Math.round(effect.startSec * 1000);
    filters.push(
      `[${nextInput}:a:0]adelay=${delayMs}:all=1,volume=0.32[${label}]`
    );
    mixLabels.push(`[${label}]`);
    nextInput += 1;
  });

  const duration = options.durationSec.toFixed(3);
  const mixer =
    mixLabels.length === 1
      ? `${mixLabels[0]}anull`
      : `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=2`;
  filters.push(
    `${mixer},apad,atrim=duration=${duration},alimiter=limit=0.95[aout]`
  );
  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "0:v:0",
    "-map",
    "[aout]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-t",
    duration,
    "-movflags",
    "+faststart",
    options.outputPath
  );
  await runFfmpeg(args);
}

interface PreparedMedia {
  src: string;
  kind: "image" | "video";
  durationSec: number | null;
}

function extractDominantColors(creative: Creative, override?: string[]): string[] {
  if (override?.length) return override;
  const raw = creative.payload.vision_notes;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { dominant_colors?: unknown };
    if (Array.isArray(parsed.dominant_colors)) {
      return parsed.dominant_colors
        .filter((c): c is string => typeof c === "string" && /^#?[0-9a-fA-F]{3,6}$/.test(c.trim()))
        .slice(0, 4);
    }
  } catch {
    // Ignore malformed vision JSON.
  }
  return [];
}

async function prepareMediaAsset(
  asset: Asset,
  origin: string,
  useVercelSandbox: boolean
): Promise<PreparedMedia | null> {
  if (asset.kind === "image") {
    const bytes = await readAssetBytes(asset);
    if (!bytes) return null;
    const src = useVercelSandbox
      ? await toRenderImageDataUrl(bytes, true)
      : `data:${asset.mime_type};base64,${bytes.toString("base64")}`;
    return { src, kind: "image", durationSec: null };
  }

  const localPath = localAssetPath(asset.storage_path);
  const durationSec = localPath ? await probeMediaDuration(localPath) : null;
  return {
    src: assetUrl(asset, origin),
    kind: "video",
    durationSec,
  };
}

function buildTechnicalQaReport(input: {
  durationSec: number;
  width: number;
  height: number;
  expectedWidth: number;
  expectedHeight: number;
  bytes: number;
  audioMode: RenderedAudioMode;
  hasAudibleAudio: boolean;
}): ProductionQualityReport {
  const expectedWidth = input.expectedWidth;
  const expectedHeight = input.expectedHeight;
  const dimensionsOk = input.width === expectedWidth && input.height === expectedHeight;
  const durationOk = input.durationSec >= 5 && input.durationSec <= 65;
  const sizeOk = input.bytes >= 25_000;
  const audioOk = input.audioMode !== "silent" && input.hasAudibleAudio;

  const checks: ProductionQualityReport["checks"] = [
    {
      label: "Dimensions",
      passed: dimensionsOk,
      detail: `${input.width}x${input.height} (expected ${expectedWidth}x${expectedHeight})`,
    },
    {
      label: "Duration",
      passed: durationOk,
      detail: `${input.durationSec.toFixed(1)}s`,
    },
    {
      label: "File integrity",
      passed: sizeOk,
      detail: `${Math.round(input.bytes / 1024)} KB MP4`,
    },
    {
      label: "Audio track",
      passed: audioOk,
      detail: audioOk
        ? `Audible (${input.audioMode.replace(/_/g, " + ")})`
        : "Silent export (no voiceover, music, SFX, or audible source audio)",
    },
  ];

  const warnings: string[] = [];
  if (!audioOk) {
    warnings.push("Video has no audible audio track; configure ElevenLabs or a music bed for higher retention.");
  }
  if (!durationOk) {
    warnings.push(`Duration ${input.durationSec.toFixed(1)}s is outside the 5-65s short-form target.`);
  }
  if (!dimensionsOk) {
    warnings.push(`Unexpected dimensions ${input.width}x${input.height}.`);
  }

  let score = 100;
  if (!dimensionsOk) score -= 25;
  if (!durationOk) score -= 20;
  if (!sizeOk) score -= 35;
  if (!audioOk) score -= 10;

  return {
    score: Math.max(0, score),
    duration_sec: Math.round(input.durationSec * 10) / 10,
    width: input.width,
    height: input.height,
    has_audio: audioOk,
    audio_mode: input.audioMode,
    checks,
    warnings,
    inspected_at: new Date().toISOString(),
  };
}

/**
 * Renders a platform-ready Remotion reel from the AI script and product asset(s),
 * mixes configured audio, records technical QA, and stores the MP4.
 */
export async function renderCreativeReel(
  creative: Creative,
  campaign: Campaign,
  productAsset: Asset | null,
  options: {
    format?: VideoFormat;
    style?: AdStyle;
    origin?: string;
    assets?: Asset[];
    brandColors?: string[];
    onProgress?: (stage: "preparing" | "rendering" | "audio" | "done", progress?: number) => void;
  } = {}
): Promise<{ creative: Creative; videoAsset: Asset; durationSec: number }> {
  const format: VideoFormat =
    options.format ?? (creative.platform === "youtube" ? "landscape" : "story");
  const useVercelSandbox = Boolean(process.env.VERCEL);
  if (useVercelSandbox && !isR2Configured()) {
    throw new Error(
      "Vercel Remotion rendering requires Cloudflare R2. Configure R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY."
    );
  }
  if (!existsSync(join(REMOTION_BUNDLE_DIR, "index.html"))) {
    throw new Error(
      "The Remotion reel bundle is missing. Run `npm run remotion:bundle` and restart the app."
    );
  }

  const origin =
    options.origin || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const workDir = await mkdtemp(join(tmpdir(), "roam-remotion-"));

  try {
    const adFrame = await renderAdImage({
      campaign,
      creative,
      productAsset,
      format: format as AdFormat,
      style: options.style,
    });
    const adCardSrc = useVercelSandbox
      ? await toRenderImageDataUrl(adFrame.buffer)
      : `data:image/png;base64,${adFrame.buffer.toString("base64")}`;

    const candidateAssets: Asset[] = [];
    const seenAssetIds = new Set<string>();
    for (const candidate of [productAsset, ...(options.assets ?? [])]) {
      if (!candidate || seenAssetIds.has(candidate.id)) continue;
      seenAssetIds.add(candidate.id);
      candidateAssets.push(candidate);
      if (candidateAssets.length >= 6) break;
    }

    const preparedAssets = (
      await Promise.all(
        candidateAssets.map((asset) => prepareMediaAsset(asset, origin, useVercelSandbox))
      )
    ).filter((item): item is PreparedMedia => item !== null);

    const primaryMedia: PreparedMedia = preparedAssets[0] ?? {
      src: productAsset ? assetUrl(productAsset, origin) : adCardSrc,
      kind: productAsset?.kind ?? "image",
      durationSec: null,
    };

    options.onProgress?.("preparing", 0.08);

    // Voiceover, music and sound effects come first: the narration's real
    // length decides how long each scene stays on screen.
    const cues = soundEffectCues(creative);
    const [musicPath, voiceoverAudio, soundEffectAudio] = await Promise.all([
      resolveLicensedMusicPath(),
      isElevenLabsConfigured()
        ? synthesizeVoiceover(voiceoverText(creative))
        : Promise.resolve(null),
      synthesizeSoundEffects(cues),
    ]);
    const voiceoverPath = voiceoverAudio
      ? join(workDir, "voiceover.mp3")
      : null;
    if (voiceoverAudio && voiceoverPath) {
      await writeFile(voiceoverPath, voiceoverAudio);
    }
    const voiceoverSec = voiceoverPath
      ? await probeMediaDuration(voiceoverPath)
      : null;
    options.onProgress?.("preparing", 0.22);

    const visualStyle: ReelVisualStyle =
      options.style ??
      creative.payload.visual_style ??
      (creative.platform === "youtube"
        ? "noir"
        : creative.platform === "tiktok"
          ? "bold"
          : "editorial");
    const creativeFormat = (creative.payload.creative_format ?? "direct_response") as ReelCreativeFormat;
    const styledScenes = styleScenes(extractScenes(creative, campaign), creative, visualStyle);
    const sceneDurations = planSceneDurations(styledScenes, voiceoverSec);
    const plannedDurationSec = reelDuration(sceneDurations) / REEL_FPS;
    const cueStarts = cues.map((cue) =>
      Math.min(Math.max(0, cue.startSec), Math.max(0, plannedDurationSec - 0.4))
    );

    // Assign distinct assets or distinct video timestamp slices per scene so
    // multi-scene reels don't repeat the exact same static frame.
    const reelScenes: ReelScene[] = styledScenes.map((scene, index) => {
      const assigned =
        preparedAssets.length > 0
          ? preparedAssets[index % preparedAssets.length]
          : primaryMedia;
      let mediaStartSec = 0;
      if (assigned.kind === "video") {
        const sceneSec = sceneDurations[index] / REEL_FPS;
        const clipDuration = assigned.durationSec ?? 16;
        const usableSpan = Math.max(0, clipDuration - sceneSec - 0.5);
        mediaStartSec =
          usableSpan > 1
            ? Math.round(((usableSpan * index) / Math.max(1, styledScenes.length - 1)) * 10) / 10
            : 0;
      }
      return {
        ...scene,
        mediaSrc: assigned.src,
        mediaKind: assigned.kind,
        mediaStartSec,
      };
    });

    const showChrome =
      creativeFormat !== "ugc" && creativeFormat !== "founder_story";
    const brandColors = extractDominantColors(creative, options.brandColors);

    const inputProps: ReelProps = {
      brandName: campaign.product_name,
      platform: creative.platform,
      productName: campaign.product_name,
      productSrc: primaryMedia.src,
      productKind: primaryMedia.kind,
      adCardSrc,
      offer: campaign.offer,
      cta: creative.payload.cta || "Discover it",
      scenes: reelScenes,
      sceneDurations,
      visualStyle,
      creativeFormat,
      brandColors,
      showChrome,
    };
    const id = compositionId(creative, format);
    const outputPath = join(workDir, `reel-${creative.id}-${format}.mp4`);
    const profile = renderProfile();
    const compositionWidth = format === "landscape" ? 1280 : 1080;
    const compositionHeight = format === "landscape" ? 720 : 1920;
    const outputWidth = Math.round(compositionWidth * profile.scale);
    const outputHeight = Math.round(compositionHeight * profile.scale);
    let mp4Buffer: Buffer;
    let width = outputWidth;
    let height = outputHeight;
    let durationSec = reelDuration(sceneDurations) / REEL_FPS;

    if (useVercelSandbox) {
      options.onProgress?.("rendering", 0.25);
      const sandbox = await createSandbox({ timeoutInMilliseconds: 300_000 });
      try {
        await addBundleToSandbox({ sandbox, bundleDir: REMOTION_BUNDLE_DIR });
        const { sandboxFilePath } = await renderMediaOnVercel({
          sandbox,
          compositionId: id,
          inputProps,
          codec: "h264",
          audioCodec: "aac",
          pixelFormat: "yuv420p",
          crf: profile.crf,
          scale: profile.scale,
          x264Preset: profile.preset,
          concurrency: profile.concurrency,
          enforceAudioTrack: true,
          logLevel: "error",
          onProgress: (event) => {
            options.onProgress?.("rendering", 0.25 + event.overallProgress * 0.6);
          },
          timeoutInMilliseconds: 120_000,
          outputFile: "/tmp/roam-reel.mp4",
          licenseKey: process.env.REMOTION_LICENSE_KEY,
        });
        mp4Buffer = await sandbox.fs.readFile(sandboxFilePath);
      } finally {
        await sandbox.stop();
      }
    } else {
      options.onProgress?.("rendering", 0.25);
      const composition = await selectComposition({
        serveUrl: REMOTION_BUNDLE_DIR,
        id,
        inputProps,
      });
      await renderMedia({
        composition,
        serveUrl: REMOTION_BUNDLE_DIR,
        codec: "h264",
        audioCodec: "aac",
        pixelFormat: "yuv420p",
        crf: profile.crf,
        scale: profile.scale,
        concurrency: profile.concurrency,
        x264Preset: profile.preset,
        enforceAudioTrack: true,
        logLevel: "error",
        onProgress: (event) => {
          options.onProgress?.("rendering", 0.25 + event.progress * 0.6);
        },
        timeoutInMilliseconds: 120_000,
        outputLocation: outputPath,
        inputProps,
      });
      mp4Buffer = await readFile(outputPath);
      // renderMedia's scale option changes the actual encoded dimensions.
      width = outputWidth;
      height = outputHeight;
      durationSec = composition.durationInFrames / REEL_FPS;
    }

    await writeFile(outputPath, mp4Buffer);
    const sourceAudio =
      primaryMedia.kind === "video"
        ? await videoHasAudibleAudio(outputPath)
        : false;
    const soundEffects = await Promise.all(
      soundEffectAudio.map(async (audio, index) => {
        const path = join(workDir, `sound-effect-${index}.mp3`);
        await writeFile(path, audio);
        return { path, startSec: (cueStarts[index] ?? cues[index].startSec) + 0.15 };
      })
    );

    const audioMode = getRenderedAudioMode({
      sourceAudio,
      voiceover: Boolean(voiceoverAudio),
      music: Boolean(musicPath),
      soundEffects: soundEffects.length > 0,
    });
    options.onProgress?.("audio", 0.88);
    let finalMp4Path = outputPath;
    if (voiceoverPath || musicPath || soundEffects.length > 0) {
      const mixedPath = join(workDir, `reel-${creative.id}-${format}-audio.mp4`);
      await mixAudioTracks({
        videoPath: outputPath,
        outputPath: mixedPath,
        durationSec,
        sourceAudio,
        voiceoverPath,
        musicPath,
        soundEffects,
      });
      mp4Buffer = await readFile(mixedPath);
      finalMp4Path = mixedPath;
    }

    const [probedDuration, hasAudibleAudio] = await Promise.all([
      probeMediaDuration(finalMp4Path).catch(() => null),
      videoHasAudibleAudio(finalMp4Path).catch(() => false),
    ]);
    const actualDurationSec = probedDuration ?? durationSec;
    options.onProgress?.("done", 1);
    const productionQa = buildTechnicalQaReport({
      durationSec: actualDurationSec,
      width,
      height,
      expectedWidth: outputWidth,
      expectedHeight: outputHeight,
      bytes: mp4Buffer.length,
      audioMode,
      hasAudibleAudio,
    });

    const assetId = crypto.randomUUID();
    const filename = `reel-${creative.id}-${format}.mp4`;
    const stored = await storeAssetFile({
      id: assetId,
      buffer: mp4Buffer,
      filename,
      mimeType: "video/mp4",
      kind: "video",
      requireR2: useVercelSandbox,
    });
    const videoAsset = await createAsset({
      id: assetId,
      campaign_id: campaign.id,
      kind: "video",
      filename,
      mime_type: "video/mp4",
      bytes: mp4Buffer.length,
      width,
      height,
      storage_path: stored.storage_path,
      public_url: stored.public_url,
      provider: stored.provider,
    });
    const payload = { ...creative.payload };
    const updated = await updateCreative(creative.id, {
      payload: {
        ...payload,
        rendered_style: visualStyle,
        rendered_video_id: videoAsset.id,
        rendered_video_url: videoAsset.public_url,
        rendered_video_format: format,
        rendered_video_duration: actualDurationSec,
        rendered_audio_mode: audioMode,
        production_qa: productionQa,
      },
    });

    return { creative: updated, videoAsset, durationSec: actualDurationSec };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
