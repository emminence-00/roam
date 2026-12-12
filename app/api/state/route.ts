import { NextResponse } from "next/server";
import { getDailyTokensUsed, getSettings } from "@/lib/db";
import { getStoreInfo } from "@/lib/store";
import {
  isElevenLabsConfigured,
  isElevenLabsSoundEffectsConfigured,
} from "@/lib/creative/audio";

export const dynamic = "force-dynamic";

/**
 * The small slice of state the shell needs: settings, storage health and
 * today's token spend. The agent canvas keeps its own conversation state.
 */
export async function GET() {
  const store = await getStoreInfo();

  try {
    const [settings, dailyTokensUsed] = await Promise.all([
      getSettings(),
      getDailyTokensUsed(),
    ]);

    return NextResponse.json({
      configured: true,
      store,
      settings,
      dailyTokensUsed,
      audio: {
        ttsConfigured: isElevenLabsConfigured(),
        soundEffectsConfigured: isElevenLabsSoundEffectsConfigured(),
        musicBedConfigured: Boolean(process.env.ROAM_MUSIC_BED_PATH?.trim()),
        provider: "ElevenLabs",
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        configured: false,
        store,
        error: err instanceof Error ? err.message : "Failed to load Roam state",
      },
      { status: 500 }
    );
  }
}
