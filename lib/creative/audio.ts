import { stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import type { RenderedAudioMode } from "@/lib/types";

const MAX_VOICEOVER_CHARACTERS = 5000;
const MAX_MUSIC_FILE_BYTES = 100 * 1024 * 1024;
const MAX_SOUND_EFFECTS_PER_VIDEO = 3;

const AUDIO_MODE_BY_MASK: Record<number, RenderedAudioMode> = {
  0: "silent",
  1: "source_audio",
  2: "voiceover",
  3: "source_audio_voiceover",
  4: "music",
  5: "source_audio_music",
  6: "voiceover_music",
  7: "source_audio_voiceover_music",
  8: "sound_effects",
  9: "source_audio_sound_effects",
  10: "voiceover_sound_effects",
  11: "source_audio_voiceover_sound_effects",
  12: "music_sound_effects",
  13: "source_audio_music_sound_effects",
  14: "voiceover_music_sound_effects",
  15: "source_audio_voiceover_music_sound_effects",
};

export interface SoundEffectCue {
  startSec: number;
  description: string;
}

export function isElevenLabsConfigured(): boolean {
  return Boolean(
    process.env.ELEVENLABS_API_KEY?.trim() &&
      process.env.ELEVENLABS_VOICE_ID?.trim()
  );
}

export function isElevenLabsSoundEffectsConfigured(): boolean {
  return Boolean(process.env.ELEVENLABS_API_KEY?.trim());
}

export async function synthesizeVoiceover(text: string): Promise<Buffer | null> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) return null;

  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim();
  if (!voiceId) {
    throw new Error(
      "ElevenLabs is enabled but ELEVENLABS_VOICE_ID is missing."
    );
  }
  const narration = text.trim();
  if (!narration) {
    throw new Error("The video has no narration text to synthesize.");
  }
  if (narration.length > MAX_VOICEOVER_CHARACTERS) {
    throw new Error(
      `The narration is too long for one video (${narration.length} characters).`
    );
  }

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
        text: narration,
        model_id:
          process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_multilingual_v2",
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          speed: 1,
        },
      }),
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    }
  );

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 600);
    throw new Error(
      `ElevenLabs speech generation failed (${response.status})${detail ? `: ${detail}` : "."}`
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("audio/")) {
    throw new Error("ElevenLabs returned a non-audio response for the voiceover.");
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.length < 1_000 || audio.length > 25 * 1024 * 1024) {
    throw new Error("ElevenLabs returned audio with an unexpected file size.");
  }
  return audio;
}

export async function synthesizeSoundEffects(
  cues: SoundEffectCue[]
): Promise<Buffer[]> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey || cues.length === 0) return [];
  if (cues.length > MAX_SOUND_EFFECTS_PER_VIDEO) {
    throw new Error(
      `A video can have at most ${MAX_SOUND_EFFECTS_PER_VIDEO} generated sound effects.`
    );
  }

  return Promise.all(
    cues.map(async ({ description }) => {
      const effectDescription = description.trim().replace(/\s+/g, " ").slice(0, 240);
      if (!effectDescription) {
        throw new Error("A generated sound effect is missing its description.");
      }
      const response = await fetch(
        "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128",
        {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
            Accept: "audio/mpeg",
          },
          body: JSON.stringify({
            text: `Create one restrained sound effect for a polished short product video: ${effectDescription}. Sound effect only; no speech, no music, no lyrics.`,
            duration_seconds: 1.2,
            prompt_influence: 0.55,
            model_id: "eleven_text_to_sound_v2",
          }),
          signal: AbortSignal.timeout(45_000),
          cache: "no-store",
        }
      );
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 600);
        throw new Error(
          `ElevenLabs sound-effect generation failed (${response.status})${detail ? `: ${detail}` : "."}`
        );
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().startsWith("audio/")) {
        throw new Error("ElevenLabs returned a non-audio sound effect.");
      }
      const audio = Buffer.from(await response.arrayBuffer());
      if (audio.length < 1_000 || audio.length > 10 * 1024 * 1024) {
        throw new Error("ElevenLabs returned a sound effect with an unexpected file size.");
      }
      return audio;
    })
  );
}

export async function resolveLicensedMusicPath(): Promise<string | null> {
  const configuredPath = process.env.ROAM_MUSIC_BED_PATH?.trim();
  if (!configuredPath) return null;

  const musicPath = isAbsolute(configuredPath)
    ? configuredPath
    : resolve(process.cwd(), configuredPath);
  let details: Awaited<ReturnType<typeof stat>>;
  try {
    details = await stat(musicPath);
  } catch (error) {
    throw new Error(
      `ROAM_MUSIC_BED_PATH does not point to a readable music file: ${musicPath}`,
      { cause: error }
    );
  }
  if (!details.isFile() || details.size === 0) {
    throw new Error("ROAM_MUSIC_BED_PATH must point to a non-empty music file.");
  }
  if (details.size > MAX_MUSIC_FILE_BYTES) {
    throw new Error("The configured music bed exceeds the 100 MB size limit.");
  }
  return musicPath;
}

export function getRenderedAudioMode(input: {
  sourceAudio: boolean;
  voiceover: boolean;
  music: boolean;
  soundEffects: boolean;
}): RenderedAudioMode {
  const mask =
    (input.sourceAudio ? 1 : 0) |
    (input.voiceover ? 2 : 0) |
    (input.music ? 4 : 0) |
    (input.soundEffects ? 8 : 0);
  return AUDIO_MODE_BY_MASK[mask];
}
