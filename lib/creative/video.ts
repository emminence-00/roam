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
  REEL_SCENE_COUNT,
  REEL_TRANSITION_DURATION_IN_FRAMES,
  reelDuration,
} from "../../remotion/config";
import type {
  ReelProps,
  ReelScene,
  SceneLayout,
  SceneMotion,
  SceneTransition,
} from "../../remotion/types";
import type { AdStyle, Asset, Campaign, Creative } from "@/lib/types";
import sharp from "sharp";

export type VideoFormat = "story" | "landscape";

const REMOTION_BUNDLE_DIR = join(process.cwd(), ".remotion", "bundle");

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
    .slice(0, 4);
}

function extractScenes(creative: Creative, campaign: Campaign): ReelScene[] {
  const payload = creative.payload;
  const script = parseScript(payload.script);
  const plans = payload.scene_plan?.slice(0, 4) ?? [];
  const fallbackHeadlines = [
    payload.tease || payload.hook || script[0] || campaign.product_name,
    payload.reveal || payload.on_screen_text?.[0] || script[1] || campaign.product_name,
    payload.on_screen_text?.[1] || payload.accent_callout || script[2] || campaign.product_name,
    payload.payoff || payload.cta || script[3] || `Discover ${campaign.product_name}`,
  ];

  return Array.from({ length: 4 }, (_, index) => {
    const plan = plans[index];
    const headline = plan?.overlay?.trim() || fallbackHeadlines[index];
    return {
      headline,
      caption: plan?.voiceover?.trim() || script[index] || headline,
      shot: plan?.shot?.trim() || ["Hero product shot", "Close product detail", "Product in context", "Branded end card"][index],
      action: plan?.action?.trim() || "Hold on the product",
      edit: plan?.edit?.trim() || "Clean cut",
      accent: index === 3 ? payload.cta?.trim().toUpperCase().slice(0, 28) : undefined,
      closing: index === 3,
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
    new Set([0, Math.ceil((plans.length - 1) / 2), plans.length - 1])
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

/**
 * Turns the storyboard into an edit: each scene gets a layout, a camera move,
 * a transition and optional handheld shake, read from the shot/edit notes the
 * agent wrote, with varied defaults so the cuts don't all look the same.
 */
function styleScenes(scenes: ReelScene[], creative: Creative): ReelScene[] {
  const format = creative.payload.creative_format;
  const defaultMotions: SceneMotion[] = ["zoom-in", "pan-left", "zoom-out", "push-up"];
  const defaultLayouts: SceneLayout[] = ["hero", "split", "stat", "end"];
  return scenes.map((scene, index) => {
    const notes = scene as ReelScene & { shot?: string; action?: string; edit?: string };
    const text = `${notes.shot ?? ""} ${notes.action ?? ""} ${notes.edit ?? ""}`.toLowerCase();
    const wordCount = scene.headline.trim().split(/\s+/).filter(Boolean).length;

    let layout: SceneLayout = defaultLayouts[index] ?? "hero";
    if (index === 1 && wordCount <= 4 && format !== "product_demo") layout = "stat";
    if (index === 2 && wordCount > 7) layout = "hero";
    if (index > 0 && index < 3 && /\b(detail|macro|close[- ]?up)\b/.test(text)) layout = "split";

    let motion: SceneMotion = defaultMotions[index] ?? "zoom-in";
    if (/\b(macro|close[- ]?up|detail|push in|zoom in)\b/.test(text)) motion = "zoom-in";
    else if (/\b(wide|establishing|pull back|zoom out)\b/.test(text)) motion = "zoom-out";
    else if (/pan right|left to right/.test(text)) motion = "pan-right";
    else if (/pan left|right to left/.test(text)) motion = "pan-left";

    let transition: SceneTransition | undefined;
    if (/\b(whip|swipe|slide)\b/.test(text)) transition = "slide";
    else if (/\b(flip|spin|twirl)\b/.test(text)) transition = "flip";
    else if (/\b(dissolve|cross[- ]?fade|fade)\b/.test(text)) transition = "fade";
    else if (/\bwipe\b/.test(text)) transition = "wipe";

    const shake = format === "ugc" || /\b(handheld|selfie|shaky|ugc)\b/.test(text);
    return { ...scene, layout, motion, transition, shake };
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
    ? Math.ceil((voiceoverSec + 1) * REEL_FPS)
    : REEL_DURATION_IN_FRAMES;
  const targetFrames = Math.min(Math.max(REEL_DURATION_IN_FRAMES, wantedFrames), 50 * REEL_FPS);
  const sceneFrameTotal = targetFrames + (REEL_SCENE_COUNT - 1) * REEL_TRANSITION_DURATION_IN_FRAMES;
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

/**
 * Renders a platform-ready Remotion reel from the AI script and product asset,
 * mixes configured audio, then stores the MP4 through the shared asset path.
 */
export async function renderCreativeReel(
  creative: Creative,
  campaign: Campaign,
  productAsset: Asset | null,
  options: { format?: VideoFormat; style?: AdStyle; origin?: string } = {}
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
    const productImage =
      productAsset?.kind === "image" ? await readAssetBytes(productAsset) : null;
    let productSrc: string;
    if (productAsset?.kind === "image" && productImage) {
      productSrc = useVercelSandbox
        ? await toRenderImageDataUrl(productImage, true)
        : `data:${productAsset.mime_type};base64,${productImage.toString("base64")}`;
    } else {
      productSrc = productAsset ? assetUrl(productAsset, origin) : adCardSrc;
    }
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
    const reelScenes = styleScenes(extractScenes(creative, campaign), creative);
    const sceneDurations = planSceneDurations(reelScenes, voiceoverSec);
    const inputProps: ReelProps = {
      brandName: campaign.product_name,
      platform: creative.platform,
      productName: campaign.product_name,
      productSrc,
      productKind: productAsset?.kind ?? "image",
      adCardSrc,
      offer: campaign.offer,
      cta: creative.payload.cta || "Discover it",
      scenes: reelScenes,
      sceneDurations,
    };
    const id = compositionId(creative, format);
    const outputPath = join(workDir, `reel-${creative.id}-${format}.mp4`);
    let mp4Buffer: Buffer;
    let width = format === "landscape" ? 1280 : 1080;
    let height = format === "landscape" ? 720 : 1920;
    let durationSec = reelDuration(sceneDurations) / REEL_FPS;

    if (useVercelSandbox) {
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
          crf: 20,
          concurrency: 4,
          enforceAudioTrack: true,
          logLevel: "error",
          timeoutInMilliseconds: 120_000,
          outputFile: "/tmp/roam-reel.mp4",
          licenseKey: process.env.REMOTION_LICENSE_KEY,
        });
        mp4Buffer = await sandbox.fs.readFile(sandboxFilePath);
      } finally {
        await sandbox.stop();
      }
    } else {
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
        crf: 20,
        concurrency: Math.max(2, Math.min(8, cpus().length - 1)),
        x264Preset: "veryfast",
        enforceAudioTrack: true,
        logLevel: "error",
        timeoutInMilliseconds: 120_000,
        outputLocation: outputPath,
        inputProps,
      });
      mp4Buffer = await readFile(outputPath);
      width = composition.width;
      height = composition.height;
      durationSec = composition.durationInFrames / REEL_FPS;
    }

    await writeFile(outputPath, mp4Buffer);
    const sourceAudio =
      productAsset?.kind === "video"
        ? await videoHasAudibleAudio(outputPath)
        : false;
    const soundEffects = await Promise.all(
      soundEffectAudio.map(async (audio, index) => {
        const path = join(workDir, `sound-effect-${index}.mp3`);
        await writeFile(path, audio);
        return { path, startSec: cues[index].startSec + 0.15 };
      })
    );

    const audioMode = getRenderedAudioMode({
      sourceAudio,
      voiceover: Boolean(voiceoverAudio),
      music: Boolean(musicPath),
      soundEffects: soundEffects.length > 0,
    });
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
    }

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
    delete payload.production_qa;
    const updated = await updateCreative(creative.id, {
      payload: {
        ...payload,
        rendered_video_id: videoAsset.id,
        rendered_video_url: videoAsset.public_url,
        rendered_video_format: format,
        rendered_video_duration: durationSec,
        rendered_audio_mode: audioMode,
      },
    });

    return { creative: updated, videoAsset, durationSec };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
