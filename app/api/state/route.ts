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
import { getStoreInfo } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const store = await getStoreInfo();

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
      store,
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
        store,
        error: err instanceof Error ? err.message : "Failed to load Roam state",
      },
      { status: 500 }
    );
  }
}
