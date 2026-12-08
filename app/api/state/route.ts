import { NextResponse } from "next/server";
import {
  getDailyTokensUsed,
  getSettings,
  getTopAndBottomAngles,
  listChatMessages,
  listExperiments,
  listMetrics,
  listRecentLessons,
  listRecentPatterns,
  listRecentSignals,
  listRuns,
} from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({
      configured: false,
      error: "Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env.local.",
    });
  }

  try {
    const [
      settings,
      runs,
      experiments,
      signals,
      patterns,
      lessons,
      angles,
      metrics,
      messages,
      dailyTokensUsed,
    ] = await Promise.all([
      getSettings(),
      listRuns(30),
      listExperiments(),
      listRecentSignals(20),
      listRecentPatterns(20),
      listRecentLessons(20),
      getTopAndBottomAngles(),
      listMetrics(),
      listChatMessages(120),
      getDailyTokensUsed(),
    ]);

    return NextResponse.json({
      configured: true,
      settings,
      runs,
      experiments,
      signals,
      patterns,
      lessons,
      angles,
      metrics,
      messages,
      dailyTokensUsed,
    });
  } catch (err) {
    return NextResponse.json(
      {
        configured: false,
        error: err instanceof Error ? err.message : "Failed to load Roam state",
      },
      { status: 500 }
    );
  }
}
