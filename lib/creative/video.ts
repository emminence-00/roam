import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import {
  localAssetPath,
  readAssetBytes,
  storeAssetFile,
} from "@/lib/assets/storage";
import { createAsset, updateCreative } from "@/lib/db";
import { renderAdImage, type AdFormat } from "@/lib/creative/render";
import type { AdStyle, Asset, Campaign, Creative, ProductionQualityReport } from "@/lib/types";

const execFileAsync = promisify(execFile);

/**
 * 9:16 safe-zone constants (adapted from reels-af planning/safe_zone.py).
 * Native TikTok / IG Reels UI occupies bottom ~480px and right ~140px.
 */
const SAFE_ZONE = {
  story: { width: 1080, height: 1920, marginBottom: 520, marginTop: 220, marginRight: 140, marginLeft: 70 },
  landscape: { width: 1280, height: 720, marginBottom: 90, marginTop: 70, marginRight: 60, marginLeft: 60 },
} as const;

export type VideoFormat = "story" | "landscape";

interface ReelBeat {
  text: string;
  durationSec: number;
  motion: "zoom_in" | "zoom_out" | "pan_right" | "static";
  accent?: string;
}

interface OverlayCue {
  startSec: number;
  endSec: number;
  words: string;
  accent?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function extractBeatTexts(creative: Creative, campaign: Campaign): ReelBeat[] {
  const p = creative.payload;
  const tease = (p.tease || p.hook || campaign.product_name).trim();
  const reveal =
    (p.reveal || p.on_screen_text?.[0] || p.caption.split(/[.!?\n]/)[0] || `Meet ${campaign.product_name}`).trim();
  const detail =
    (p.on_screen_text?.[1] || p.on_screen_text?.[0] || campaign.offer || p.why_it_works || "Built to notice in person").trim();
  const payoff = (p.payoff || p.cta || `Try ${campaign.product_name}`).trim();
  const accent0 = p.accent_callout?.trim() || campaign.product_name.toUpperCase().slice(0, 28);
  const accent2 = campaign.offer ? campaign.offer.toUpperCase().slice(0, 28) : undefined;

  // Use the creative director's shot plan as the reel's actual beat structure.
  // The same timing drives still-image motion and overlay timing, so generated
  // scripts are no longer discarded by the renderer.
  const planned = Array.isArray(p.scene_plan) ? p.scene_plan.slice(0, 8) : [];
  if (planned.length >= 3) {
    let cursor = 0;
    const beats = planned.map((scene, index) => {
      const durationSec = Math.max(0.5, Math.min(10, Number(scene.duration_sec) || 3));
      const text = String(scene.overlay || scene.action || scene.shot || "").trim();
      const motions: ReelBeat["motion"][] = ["zoom_in", "pan_right", "zoom_out", "static"];
      const beat: ReelBeat = {
        text: text || [tease, reveal, detail, payoff][index % 4],
        durationSec,
        motion: motions[index % motions.length],
        ...(index === 0 ? { accent: accent0 } : index === planned.length - 1 ? { accent: (p.cta || "SAVE THIS").toUpperCase().slice(0, 26) } : {}),
      };
      cursor += durationSec;
      return beat;
    });
    const total = beats.reduce((sum, beat) => sum + beat.durationSec, 0);
    const maxDuration = creative.platform === "youtube" ? 60 : 30;
    if (total > maxDuration) {
      const scale = maxDuration / total;
      return beats.map((beat) => ({ ...beat, durationSec: Math.max(0.5, beat.durationSec * scale) }));
    }
    return beats;
  }

  return [
    { text: tease, durationSec: 3.0, motion: "zoom_in", accent: accent0 },
    { text: reveal, durationSec: 3.6, motion: "pan_right" },
    { text: detail, durationSec: 3.4, motion: "zoom_out", accent: accent2 },
    { text: payoff, durationSec: 3.0, motion: "zoom_in", accent: (p.cta || "SAVE THIS").toUpperCase().slice(0, 26) },
  ];
}

/**
 * Splits reel beats into timed 1-2 word burst caption cues plus upper-third
 * editorial accents inside platform safe zones.
 */
function buildOverlayCues(beats: ReelBeat[]): OverlayCue[] {
  const cues: OverlayCue[] = [];
  let cursor = 0;

  for (const beat of beats) {
    const start = cursor;
    const end = cursor + beat.durationSec;
    cursor = end;

    const accent = beat.accent ? beat.accent.trim().toUpperCase() : undefined;
    const rawWords = beat.text
      .split(/\s+/)
      .map((w) => w.replace(/^[.,!?;:"']+|[.,!?;:"']+$/g, ""))
      .filter(Boolean);

    if (rawWords.length === 0) {
      if (accent) {
        cues.push({ startSec: start, endSec: end, words: "", accent });
      }
      continue;
    }

    const chunks: string[] = [];
    for (let i = 0; i < rawWords.length; i += 2) {
      chunks.push(rawWords.slice(i, i + 2).join(" ").toUpperCase());
    }

    const totalChars = chunks.reduce((sum, c) => sum + Math.max(2, c.length), 0);
    let chunkStart = start;
    for (let i = 0; i < chunks.length; i += 1) {
      const weight = Math.max(2, chunks[i].length) / totalChars;
      const chunkDur =
        i === chunks.length - 1
          ? Math.max(0.18, end - chunkStart)
          : Math.max(0.18, beat.durationSec * weight);
      const chunkEnd = Math.min(end, chunkStart + chunkDur);
      if (chunkEnd > chunkStart) {
        cues.push({
          startSec: chunkStart,
          endSec: chunkEnd,
          words: chunks[i],
          accent,
        });
      }
      chunkStart = chunkEnd;
    }
  }

  return cues;
}

/**
 * Renders a transparent RGBA PNG overlay using sharp+SVG so word-burst captions
 * and accent pills work cleanly regardless of whether ffmpeg has libass/drawtext.
 */
async function getMediaDuration(videoPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath,
    ]);
    const duration = Number(stdout.trim());
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  } catch {
    return 0;
  }
}

async function hasAudioStream(videoPath: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", videoPath,
    ]);
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

async function synthesizeVoiceover(text: string, workDir: string): Promise<string | null> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey || !text.trim()) return null;

  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || "21m00Tcm4TlvDq8ikWAM";
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: text.slice(0, 2400),
        model_id: process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_multilingual_v2",
        voice_settings: { stability: 0.42, similarity_boost: 0.76, style: 0.28, use_speaker_boost: true },
      }),
      signal: AbortSignal.timeout(45_000),
    }
  );
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Voice generation failed (${response.status}): ${detail}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 1000) throw new Error("Voice provider returned an empty audio file.");
  const audioPath = join(workDir, "voiceover.mp3");
  await writeFile(audioPath, bytes);
  return audioPath;
}

async function renderCueOverlayPng(cue: OverlayCue, format: VideoFormat): Promise<Buffer> {
  const zone = SAFE_ZONE[format];
  const safeW = zone.width - zone.marginLeft - zone.marginRight;
  const centerX = zone.marginLeft + Math.round(safeW / 2);

  const subFontSize = format === "story" ? 86 : 52;
  const strokeWidth = format === "story" ? 14 : 9;
  const subY = zone.height - zone.marginBottom - (format === "story" ? 36 : 18);

  const accentFontSize = format === "story" ? 32 : 22;
  const accentText = cue.accent ? cue.accent.slice(0, 32) : "";
  const accentPillW = accentText
    ? Math.min(safeW, Math.round(accentText.length * accentFontSize * 0.68 + 56))
    : 0;
  const accentPillH = format === "story" ? 58 : 42;
  const accentY = zone.marginTop;

  const accentSvg = accentText
    ? `<rect x="${centerX - Math.round(accentPillW / 2)}" y="${accentY}" width="${accentPillW}" height="${accentPillH}" rx="12" fill="rgba(15, 17, 23, 0.78)" stroke="#FACC15" stroke-width="2.5"/>
       <text x="${centerX}" y="${accentY + Math.round(accentPillH * 0.67)}" text-anchor="middle" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${accentFontSize}" font-weight="800" letter-spacing="2.5" fill="#FACC15">${escapeXml(accentText)}</text>`
    : "";

  const wordsSvg = cue.words
    ? `<text x="${centerX}" y="${subY}" text-anchor="middle" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${subFontSize}" font-weight="900" letter-spacing="1.5" fill="#FFFFFF" stroke="#000000" stroke-width="${strokeWidth}" stroke-linejoin="round" paint-order="stroke">${escapeXml(cue.words)}</text>`
    : "";

  const svg = `<svg width="${zone.width}" height="${zone.height}" xmlns="http://www.w3.org/2000/svg">${accentSvg}${wordsSvg}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function zoompanFilterFor(
  motion: ReelBeat["motion"],
  width: number,
  height: number,
  frames: number,
  fps: number
): string {
  // Upscale slightly before zoompan to keep panning/zooming crisp without jitter.
  const preW = Math.round(width * 1.15);
  const preH = Math.round(height * 1.15);
  const base = `scale=${preW}:${preH}:force_original_aspect_ratio=increase,crop=${preW}:${preH}`;
  if (motion === "zoom_out") {
    return `${base},zoompan=z='max(1.08-0.0008*on,1.0)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps},setsar=1,format=yuv420p`;
  }
  if (motion === "pan_right") {
    return `${base},zoompan=z='1.06':x='min(iw-iw/zoom,(iw-iw/zoom)*(on/${Math.max(1, frames)}))':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps},setsar=1,format=yuv420p`;
  }
  if (motion === "static") {
    return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps},format=yuv420p`;
  }
  return `${base},zoompan=z='min(zoom+0.0008,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps},setsar=1,format=yuv420p`;
}

async function getMusicBedPath(): Promise<string | null> {
  const candidate = process.env.ROAM_MUSIC_BED_PATH?.trim();
  if (!candidate) return null;
  try {
    const info = await stat(candidate);
    return info.isFile() && info.size > 1024 ? candidate : null;
  } catch {
    return null;
  }
}

async function inspectRenderedVideo(
  videoPath: string,
  expected: { width: number; height: number; duration: number },
  audioMode: ProductionQualityReport["audio_mode"]
): Promise<ProductionQualityReport> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height",
    "-of", "json", videoPath,
  ]);
  const probe = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
  };
  const streams = probe.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const hasAudio = streams.some((stream) => stream.codec_type === "audio");
  const duration = Number(probe.format?.duration ?? 0);
  let meanVolume = Number.NEGATIVE_INFINITY;
  if (hasAudio) {
    try {
      const measured = await execFileAsync("ffmpeg", [
        "-i", videoPath, "-vn", "-af", "volumedetect", "-f", "null", "-"
      ], { maxBuffer: 8 * 1024 * 1024 });
      const match = `${measured.stderr ?? ""} ${measured.stdout ?? ""}`.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
      if (match) meanVolume = Number(match[1]);
    } catch (error) {
      const output = error && typeof error === "object" && "stderr" in error ? String((error as { stderr?: unknown }).stderr ?? "") : "";
      const match = output.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
      if (match) meanVolume = Number(match[1]);
    }
  }
  const checks = [
    { label: "Video stream", passed: Boolean(video), detail: video ? "Video stream detected" : "No video stream found" },
    { label: "Platform dimensions", passed: video?.width === expected.width && video?.height === expected.height, detail: `${video?.width ?? 0} × ${video?.height ?? 0}` },
    { label: "Runtime", passed: duration >= Math.max(1, expected.duration - 1.5) && duration <= expected.duration + 1.5, detail: `${duration.toFixed(1)} seconds` },
    { label: "Audio track", passed: hasAudio && audioMode !== "silent", detail: !hasAudio ? "No audio track detected" : audioMode === "silent" ? "Silent placeholder track; add narration or source audio" : `Audio present (${audioMode.replaceAll("_", " ")})` },
    { label: "Audible level", passed: Number.isFinite(meanVolume) && meanVolume > -42, detail: Number.isFinite(meanVolume) ? `Mean level ${meanVolume.toFixed(1)} dB` : "Could not measure audio level" },
  ];
  const warnings = checks.filter((check) => !check.passed).map((check) => `${check.label}: ${check.detail}`);
  // This is a technical export check, not a prediction of creative performance.
  const score = Math.max(0, Math.round((checks.filter((check) => check.passed).length / checks.length) * 100));
  return {
    score, duration_sec: duration, width: video?.width ?? 0, height: video?.height ?? 0,
    has_audio: hasAudio, audio_mode: audioMode, checks, warnings, inspected_at: new Date().toISOString(),
  };
}

/**
 * Generates a real MP4 video reel (1080x1920 9:16 or 1280x720 16:9) from a
 * creative's product image + script + word-burst RGBA PNG overlays in a single
 * ffmpeg pass, stores it as a video Asset, and attaches it to the creative.
 */
async function materializeAsset(asset: Asset, workDir: string, index: number): Promise<string | null> {
  const local = localAssetPath(asset.storage_path);
  if (local) return local;
  const bytes = await readAssetBytes(asset);
  if (!bytes?.length) return null;
  const extension = asset.kind === "video"
    ? asset.mime_type.includes("quicktime") ? ".mov" : asset.mime_type.includes("webm") ? ".webm" : ".mp4"
    : asset.mime_type.includes("png") ? ".png" : asset.mime_type.includes("webp") ? ".webp" : ".jpg";
  const path = join(workDir, `source-${index}${extension}`);
  await writeFile(path, bytes);
  return path;
}

/** Build a single edit source from all supplied assets when a campaign has multiple raw clips. */
async function buildMediaMontage(
  assets: Asset[], workDir: string, width: number, height: number, fps: number
): Promise<string | null> {
  const clips: string[] = [];
  const selected = assets.slice(0, 12);
  for (let index = 0; index < selected.length; index += 1) {
    const asset = selected[index];
    const source = await materializeAsset(asset, workDir, index);
    if (!source) continue;
    const clip = join(workDir, `montage-${index}.mp4`);
    const duration = asset.kind === "image" ? "3.2" : "4.0";
    const args = asset.kind === "image"
      ? ["-y", "-loglevel", "error", "-loop", "1", "-t", duration, "-i", source]
      : ["-y", "-loglevel", "error", "-i", source, "-t", duration];
    args.push(
      "-vf", `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps},format=yuv420p`,
      "-an", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-r", String(fps), clip
    );
    try {
      await execFileAsync("ffmpeg", args, { maxBuffer: 32 * 1024 * 1024 });
      clips.push(clip);
    } catch {
      // A corrupt/unreadable asset is already visible in the media analysis;
      // skip it rather than failing the entire campaign render.
    }
  }
  if (!clips.length) return null;
  if (clips.length === 1) return clips[0];
  const listPath = join(workDir, "montage-list.txt");
  const escaped = clips.map((path) => `file '${path.replace(/'/g, "'\''")}'`).join("\n");
  await writeFile(listPath, escaped);
  const output = join(workDir, "campaign-montage.mp4");
  await execFileAsync("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listPath,
    "-c", "copy", "-movflags", "+faststart", output,
  ], { maxBuffer: 32 * 1024 * 1024 });
  return output;
}

export async function renderCreativeReel(
  creative: Creative,
  campaign: Campaign,
  productAsset: Asset | null,
  options: { format?: VideoFormat; style?: AdStyle; additionalAssets?: Asset[] } = {}
): Promise<{ creative: Creative; videoAsset: Asset; durationSec: number; audioMode: ProductionQualityReport["audio_mode"]; qualityReport: ProductionQualityReport }> {
  const format: VideoFormat =
    options.format ?? (creative.platform === "youtube" ? "landscape" : "story");
  const { width, height } = SAFE_ZONE[format];
  const fps = 30;
  let beats = extractBeatTexts(creative, campaign);
  let totalDuration = beats.reduce((sum, b) => sum + b.durationSec, 0);
  const plannedVoiceover = (creative.payload.scene_plan ?? [])
    .map((scene) => scene.voiceover?.trim())
    .filter(Boolean)
    .join(" ");
  const rawVoiceover = creative.payload.voiceover?.trim() || plannedVoiceover || creative.payload.script?.trim() || "";
  // Keep narration short enough to finish naturally inside the rendered runtime.
  const maxSpokenWords = Math.max(12, Math.floor(totalDuration * 1.7));
  const voiceoverText = rawVoiceover.split(/\s+/).slice(0, maxSpokenWords).join(" ").slice(0, 2400);

  const workDir = await mkdtemp(join(tmpdir(), "roam-reel-"));

  try {
    const mediaAssets = [
      ...(productAsset ? [productAsset] : []),
      ...(options.additionalAssets ?? []).filter((item) => item.id !== productAsset?.id),
    ].slice(0, 12);
    const videoAssets = mediaAssets.filter((item) => item.kind === "video");
    const sourceVideoPath = videoAssets.length > 0
      ? mediaAssets.length > 1
        ? await buildMediaMontage(mediaAssets, workDir, width, height, fps)
        : await materializeAsset(videoAssets[0], workDir, 0)
      : null;
    const voiceoverPath = await synthesizeVoiceover(voiceoverText, workDir);
    const musicBedPath = await getMusicBedPath();
    const sourceHasAudio = sourceVideoPath ? await hasAudioStream(sourceVideoPath) : false;
    if (voiceoverPath) {
      const spokenDuration = await getMediaDuration(voiceoverPath);
      const platformLimit = creative.platform === "youtube" ? 60 : 30;
      const targetDuration = Math.min(platformLimit, spokenDuration + 0.45);
      if (spokenDuration > totalDuration - 0.25 && targetDuration > totalDuration) {
        const scale = targetDuration / totalDuration;
        beats = beats.map((beat) => ({ ...beat, durationSec: beat.durationSec * scale }));
        totalDuration = targetDuration;
      }
    }
    const cues = buildOverlayCues(beats);
    const overlayPaths: string[] = [];
    for (let i = 0; i < cues.length; i += 1) {
      const overlayPath = join(workDir, `overlay-${i}.png`);
      const pngBuffer = await renderCueOverlayPng(cues[i], format);
      await writeFile(overlayPath, pngBuffer);
      overlayPaths.push(overlayPath);
    }

    const audioMode: ProductionQualityReport["audio_mode"] = voiceoverPath
      ? musicBedPath ? "voiceover_music" : "voiceover"
      : sourceHasAudio ? musicBedPath ? "source_audio_music" : "source_audio"
      : musicBedPath ? "music" : "silent";

    const outMp4 = join(workDir, "reel.mp4");

    if (sourceVideoPath) {
      // Video input: scale/crop to target frame and composite word-burst PNG overlays.
      const sourceDuration = await getMediaDuration(sourceVideoPath);
      // Loop the source as needed, then cut it into scene-sized segments. Each
      // beat starts at a different point in the supplied footage, creating
      // actual editorial cuts instead of one continuous clip with text on top.
      const args: string[] = ["-y", "-loglevel", "error", "-stream_loop", "-1", "-i", sourceVideoPath];
      for (const overlayPath of overlayPaths) {
        args.push("-i", overlayPath);
      }
      const voiceInputIndex = 1 + overlayPaths.length;
      if (voiceoverPath) args.push("-i", voiceoverPath);
      const musicInputIndex = 1 + overlayPaths.length + (voiceoverPath ? 1 : 0);
      if (musicBedPath) args.push("-stream_loop", "-1", "-i", musicBedPath);

      const sourceLabels = beats.map((_, index) => `[source${index}]`).join("");
      const filters: string[] = [
        `[0:v]split=${beats.length}${sourceLabels}`,
      ];
      const sceneLabels: string[] = [];
      for (let i = 0; i < beats.length; i += 1) {
        const duration = beats[i].durationSec;
        const start = sourceDuration > 0 ? (i * sourceDuration) / beats.length : 0;
        const label = `scene${i}`;
        filters.push(
          `[source${i}]trim=start=${start.toFixed(3)}:duration=${duration.toFixed(3)},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps},format=yuv420p[${label}]`
        );
        sceneLabels.push(`[${label}]`);
      }
      filters.push(`${sceneLabels.join("")}concat=n=${beats.length}:v=1:a=0[base0]`);
      let prevLabel = "base0";
      for (let i = 0; i < cues.length; i += 1) {
        const nextLabel = i === cues.length - 1 ? "preout" : `base${i + 1}`;
        const start = cues[i].startSec.toFixed(3);
        const end = cues[i].endSec.toFixed(3);
        filters.push(
          `[${prevLabel}][${i + 1}:v]overlay=0:0:enable='between(t,${start},${end})'[${nextLabel}]`
        );
        prevLabel = nextLabel;
      }
      filters.push(`[${prevLabel}]format=yuv420p[vout]`);
      const audioInputs: string[] = [];
      if (sourceHasAudio) {
        filters.push(`[0:a]volume=${voiceoverPath ? "0.16" : "0.72"},aresample=44100[srcaudio]`);
        audioInputs.push("[srcaudio]");
      }
      if (voiceoverPath) {
        filters.push(`[${voiceInputIndex}:a]apad,atrim=0:${totalDuration.toFixed(2)},volume=1.0,aresample=44100[voice]`);
        audioInputs.push("[voice]");
      }
      if (musicBedPath) {
        filters.push(`[${musicInputIndex}:a]atrim=0:${totalDuration.toFixed(2)},volume=0.085,aresample=44100[music]`);
        audioInputs.push("[music]");
      }
      if (audioInputs.length > 1) {
        filters.push(`${audioInputs.join("")}amix=inputs=${audioInputs.length}:duration=longest:dropout_transition=2,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);
      } else if (audioInputs.length === 1) {
        filters.push(`${audioInputs[0]}loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);
      }

      args.push(
        "-filter_complex",
        filters.join(";"),
        "-map",
        "[vout]",
        "-map",
        audioInputs.length > 0 ? "[aout]" : "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "20",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        "-t",
        String(totalDuration),
        outMp4
      );
      await execFileAsync("ffmpeg", args, { maxBuffer: 64 * 1024 * 1024 });
    } else {
      // Photo/brief input: create clean still frames + single-pass Ken Burns + PNG overlays + AAC.
      const imageAssets = [
        ...(productAsset?.kind === "image" ? [productAsset] : []),
        ...(options.additionalAssets ?? []).filter((item) => item.kind === "image" && item.id !== productAsset?.id),
      ];
      const rawImages = await Promise.all(imageAssets.map((item) => readAssetBytes(item)));
      const imageFrames = await Promise.all(rawImages.filter((item): item is Buffer => Boolean(item)).map((buffer) =>
        sharp(buffer).resize(width, height, { fit: "cover" }).png().toBuffer()
      ));
      const adFrame = await renderAdImage({
        campaign,
        creative,
        productAsset,
        format: format as AdFormat,
        style: options.style,
      });

      const framePaths: string[] = [];
      for (let i = 0; i < beats.length; i += 1) {
        const framePath = join(workDir, `frame-${i}.png`);
        // Rotate through every supplied product image across the storyboard;
        // the final beat is reserved for the designed end-card/CTA.
        const buf = i === beats.length - 1
          ? adFrame.buffer
          : imageFrames.length > 0 ? imageFrames[i % imageFrames.length] : adFrame.buffer;
        await writeFile(framePath, buf);
        framePaths.push(framePath);
      }

      const filterParts: string[] = [];
      const concatInputs: string[] = [];
      for (let i = 0; i < beats.length; i += 1) {
        const frames = Math.max(15, Math.round(beats[i].durationSec * fps));
        const zp = zoompanFilterFor(beats[i].motion, width, height, frames, fps);
        filterParts.push(`[${i}:v]${zp}[v${i}]`);
        concatInputs.push(`[v${i}]`);
      }

      const audioInputIndex = beats.length;
      const firstOverlayInputIndex = beats.length + 1;
      filterParts.push(`${concatInputs.join("")}concat=n=${beats.length}:v=1:a=0[cat0]`);

      let prevLabel = "cat0";
      for (let i = 0; i < cues.length; i += 1) {
        const nextLabel = i === cues.length - 1 ? "catout" : `cat${i + 1}`;
        const start = cues[i].startSec.toFixed(3);
        const end = cues[i].endSec.toFixed(3);
        filterParts.push(
          `[${prevLabel}][${firstOverlayInputIndex + i}:v]overlay=0:0:enable='between(t,${start},${end})'[${nextLabel}]`
        );
        prevLabel = nextLabel;
      }
      filterParts.push(`[${prevLabel}]format=yuv420p[vout]`);

      const args: string[] = ["-y", "-loglevel", "error"];
      for (let i = 0; i < beats.length; i += 1) {
        args.push("-loop", "1", "-t", String(beats[i].durationSec), "-i", framePaths[i]);
      }
      // Use real synthesized narration when configured. Otherwise retain a valid silent AAC track.
      if (voiceoverPath) args.push("-i", voiceoverPath);
      else args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
      if (!musicBedPath) {
        filterParts.push(
          `[${audioInputIndex}:a]${voiceoverPath ? "apad," : ""}atrim=0:${totalDuration.toFixed(2)}${voiceoverPath ? ",loudnorm=I=-16:TP=-1.5:LRA=11" : ""}[aout]`
        );
      }
      for (const overlayPath of overlayPaths) {
        args.push("-i", overlayPath);
      }
      const musicInputIndex = firstOverlayInputIndex + overlayPaths.length;
      if (musicBedPath) args.push("-stream_loop", "-1", "-i", musicBedPath);
      if (musicBedPath) {
        filterParts.push(`[${audioInputIndex}:a]volume=${voiceoverPath ? "1.0" : "0"}[voicebed]`);
        filterParts.push(`[${musicInputIndex}:a]atrim=0:${totalDuration.toFixed(2)},volume=0.085[musicbed]`);
        filterParts.push(`[voicebed][musicbed]amix=inputs=2:duration=longest:dropout_transition=2,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);
      }
      args.push(
        "-filter_complex",
        filterParts.join(";"),
        "-map",
        "[vout]",
        "-map",
        "[aout]",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "20",
        "-r",
        String(fps),
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-shortest",
        "-movflags",
        "+faststart",
        "-t",
        totalDuration.toFixed(2),
        outMp4
      );

      await execFileAsync("ffmpeg", args, { maxBuffer: 64 * 1024 * 1024 });
    }

    const qualityReport = await inspectRenderedVideo(
      outMp4, { width, height, duration: totalDuration }, audioMode
    );
    const mp4Buffer = await readFile(outMp4);
    const assetId = crypto.randomUUID();
    const filename = `reel-${creative.id}-${format}.mp4`;

    const stored = await storeAssetFile({
      id: assetId,
      buffer: mp4Buffer,
      filename,
      mimeType: "video/mp4",
      kind: "video",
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

    const updated = await updateCreative(creative.id, {
      payload: {
        ...creative.payload,
        rendered_video_id: videoAsset.id,
        rendered_video_url: videoAsset.public_url,
        rendered_video_format: format,
        rendered_video_duration: totalDuration,
        rendered_audio_mode: audioMode,
        production_qa: qualityReport,
      },
    });

    return { creative: updated, videoAsset, durationSec: totalDuration, audioMode, qualityReport };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
