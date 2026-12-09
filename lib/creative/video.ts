import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import type { AdStyle, Asset, Campaign, Creative } from "@/lib/types";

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
    (p.reveal ||
      p.on_screen_text?.[0] ||
      p.caption.split(/[.!?\n]/)[0] ||
      `Meet ${campaign.product_name}`).trim();
  const detail =
    (p.on_screen_text?.[1] ||
      p.on_screen_text?.[0] ||
      campaign.offer ||
      p.why_it_works ||
      "Built to notice in person").trim();
  const payoff = (p.payoff || p.cta || `Try ${campaign.product_name}`).trim();

  const accent0 = p.accent_callout?.trim() || campaign.product_name.toUpperCase().slice(0, 28);
  const accent2 = campaign.offer ? campaign.offer.toUpperCase().slice(0, 28) : undefined;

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

/**
 * Generates a real MP4 video reel (1080x1920 9:16 or 1280x720 16:9) from a
 * creative's product image + script + word-burst RGBA PNG overlays in a single
 * ffmpeg pass, stores it as a video Asset, and attaches it to the creative.
 */
export async function renderCreativeReel(
  creative: Creative,
  campaign: Campaign,
  productAsset: Asset | null,
  options: { format?: VideoFormat; style?: AdStyle } = {}
): Promise<{ creative: Creative; videoAsset: Asset; durationSec: number }> {
  const format: VideoFormat =
    options.format ?? (creative.platform === "youtube" ? "landscape" : "story");
  const { width, height } = SAFE_ZONE[format];
  const fps = 30;
  const beats = extractBeatTexts(creative, campaign);
  const cues = buildOverlayCues(beats);
  const totalDuration = beats.reduce((sum, b) => sum + b.durationSec, 0);

  const workDir = await mkdtemp(join(tmpdir(), "roam-reel-"));

  try {
    const overlayPaths: string[] = [];
    for (let i = 0; i < cues.length; i += 1) {
      const overlayPath = join(workDir, `overlay-${i}.png`);
      const pngBuffer = await renderCueOverlayPng(cues[i], format);
      await writeFile(overlayPath, pngBuffer);
      overlayPaths.push(overlayPath);
    }

    const sourceVideoPath =
      productAsset?.kind === "video" ? localAssetPath(productAsset.storage_path) : null;

    const outMp4 = join(workDir, "reel.mp4");

    if (sourceVideoPath) {
      // Video input: scale/crop to target frame and composite word-burst PNG overlays.
      const args: string[] = ["-y", "-loglevel", "error", "-i", sourceVideoPath];
      for (const overlayPath of overlayPaths) {
        args.push("-i", overlayPath);
      }

      const filters: string[] = [
        `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=${fps}[base0]`,
      ];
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

      args.push(
        "-filter_complex",
        filters.join(";"),
        "-map",
        "[vout]",
        "-map",
        "0:a?",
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
        "30",
        outMp4
      );
      await execFileAsync("ffmpeg", args, { maxBuffer: 64 * 1024 * 1024 });
    } else {
      // Photo/brief input: create clean still frames + single-pass Ken Burns + PNG overlays + AAC.
      const rawImage =
        productAsset?.kind === "image" ? await readAssetBytes(productAsset) : null;
      const adFrame = await renderAdImage({
        campaign,
        creative,
        productAsset,
        format: format as AdFormat,
        style: options.style,
      });

      const cleanFrameBuffer = rawImage
        ? await sharp(rawImage)
            .resize(width, height, { fit: "cover" })
            .png()
            .toBuffer()
        : adFrame.buffer;

      const framePaths: string[] = [];
      for (let i = 0; i < beats.length; i += 1) {
        const framePath = join(workDir, `frame-${i}.png`);
        // Beat 3 (payoff/CTA) shows the rendered ad card; beats 0-2 showcase the clean product shot.
        const buf = i === beats.length - 1 ? adFrame.buffer : cleanFrameBuffer;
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
      // Silent AAC audio track ensures Instagram Reels, TikTok, and YouTube Shorts accept the MP4.
      args.push(
        "-f",
        "lavfi",
        "-i",
        "anullsrc=channel_layout=stereo:sample_rate=44100"
      );
      for (const overlayPath of overlayPaths) {
        args.push("-i", overlayPath);
      }
      args.push(
        "-filter_complex",
        filterParts.join(";"),
        "-map",
        "[vout]",
        "-map",
        `${audioInputIndex}:a`,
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
      },
    });

    return { creative: updated, videoAsset, durationSec: totalDuration };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
