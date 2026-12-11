import { NextResponse } from "next/server";
import { getDailyTokensUsed, getSettings } from "@/lib/db";
import { getStoreInfo } from "@/lib/store";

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
        ttsConfigured: Boolean(process.env.ELEVENLABS_API_KEY),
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
