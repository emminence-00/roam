import { NextResponse } from "next/server";
import { runReflectorJob, runStrategistJob } from "@/inngest/jobs";
import {
  listExperiments,
  listRecentSignals,
  postChatMessage,
  saveExperiment,
  saveMetric,
  savePattern,
  saveSignal,
  saveToolResult,
  updateExperiment,
  updateSettings,
} from "@/lib/db";
import { getSupabase } from "@/lib/supabase";

async function ensureDemoSeeded() {
  await updateSettings({
    niche: "indie coffee gear & home espresso rituals",
    kill_switch: false,
  });

  const existingSignals = await listRecentSignals(3);
  let signalId = existingSignals[0]?.id ?? null;

  if (existingSignals.length === 0) {
    const tr1 = await saveToolResult("reddit_search", {
      subreddit: "r/espresso",
      query: "sour shots dialing in",
      hits: [
        {
          title: "Why do my light roast shots taste like battery acid every morning?",
          score: 284,
          num_comments: 67,
        },
        {
          title: "Does anyone skip espresso on weekdays because cleanup takes 10 minutes?",
          score: 412,
          num_comments: 118,
        },
      ],
    });
    const s1 = await saveSignal({
      text: "Home baristas frequently ask why light-roast espresso shots taste sour even after upgrading their grinder.",
      type: "question",
      label: "measured",
      source_ids: [tr1.id],
    });
    await saveSignal({
      text: "Weekday commuters skip espresso because portafilter prep and cleanup feel like a 10-minute chore.",
      type: "unmet_need",
      label: "measured",
      source_ids: [tr1.id],
    });
    signalId = s1.id;

    const sbSeed = getSupabase();
    await sbSeed.from("angle_scores").upsert([
      { angle_key: "diagnose_hidden_culprit", wins: 3, losses: 1, promoted: true },
      { angle_key: "aesthetic_cafe_broll", wins: 0, losses: 3, promoted: false },
    ]);
  }

  const sb = getSupabase();
  const { data: existingPatterns } = await sb.from("patterns").select("*").limit(2);
  let outsidePatternId = existingPatterns?.[0]?.id ?? null;

  if (!existingPatterns || existingPatterns.length === 0) {
    const pOutside = await savePattern({
      niche: "skincare & minimalist routines",
      emotion: "curiosity + speed envy",
      mechanic: "Stopwatch timer overlay proving a 45-second routine",
      format: "Silent ASMR + bold step counter",
      why_it_works:
        "A visible timer turns an intimidating ritual into a frictionless habit.",
      source_ids: [],
    });
    outsidePatternId = pOutside.id;
  }

  const experiments = await listExperiments();
  let target = experiments.find((e) => e.status === "published") ?? null;

  if (!target) {
    target = await saveExperiment({
      signal_id: signalId,
      pattern_id: outsidePatternId,
      variant: "outside_category",
      angle_key: "45s_stopwatch_ritual",
      hypothesis:
        "Borrowing the 45-second stopwatch overlay from minimalist skincare will beat baseline hold rate (0.32).",
      draft_json: {
        hook: "Watch me pull and clean a full espresso shot in 45 seconds flat.",
        caption:
          "You do not need a 10-minute ritual on a Tuesday morning. One bottomless prep trick cuts cleanup in half.",
        hashtags: ["#homebarista", "#espressotok", "#morningcoffee"],
        image_prompt:
          "Clean kitchen counter, espresso portafilter beside digital stopwatch at 00:45",
        platforms: ["instagram", "tiktok"],
      },
      utm_url:
        "https://example.com/dial-in-guide?utm_source=tiktok&utm_medium=organic&utm_campaign=45s_stopwatch_ritual",
      status: "published",
      upload_job_id: "demo-upload-45s",
      scheduled_for: new Date(Date.now() - 26 * 3600 * 1000).toISOString(),
      published_at: new Date(Date.now() - 26 * 3600 * 1000).toISOString(),
    });
  }

  return target;
}

export async function POST() {
  try {
    const exp = await ensureDemoSeeded();

    // 1. Seed mocked 24h metric (analyst fast-forward)
    const mockedData = {
      views: 18400,
      likes: 1290,
      comments: 84,
      shares: 210,
      saves: 412,
      hold_rate: 0.54,
      utm_clicks: 146,
      manual_sales: 9,
    };

    const metric = await saveMetric({
      experiment_id: exp.id,
      window: "24h",
      data_json: mockedData,
      source: "mocked",
    });

    await updateExperiment(exp.id, {
      status: "measured",
      utm_clicks: mockedData.utm_clicks,
      manual_sales: mockedData.manual_sales,
    });

    await postChatMessage({
      role: "assistant",
      content: `Demo fast-forward recorded **24h metrics** for \`${exp.angle_key ?? exp.variant}\` (**mocked**): 18,400 views, 54% hold rate (baseline 32%), 146 UTM clicks, 9 manual sales.`,
      card_type: null,
      card_data: { metric_id: metric.id, source: "mocked", data: mockedData },
    });

    // 2. Run reflector on the mocked metric
    const reflectorRes = await runReflectorJob(
      `Evaluate mocked 24h metric (${metric.id}) for experiment ${exp.id} (variant: ${exp.variant}, angle_key: ${exp.angle_key ?? "45s_stopwatch_ritual"}). Hold rate was 0.54 vs 0.32 baseline, 146 UTM clicks, 9 manual sales. IMPORTANT: state that these metrics are mocked.`
    );

    // 3. Trigger strategist so it cites the newly created lesson
    const strategistRes = await runStrategistJob(
      "Cite the new lesson from the demo fast-forward reflection and explain exactly what changed in your next drafts."
    );

    return NextResponse.json({
      ok: true,
      metric,
      reflector: reflectorRes.run,
      strategist: strategistRes.run,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Demo fast-forward failed" },
      { status: 500 }
    );
  }
}
