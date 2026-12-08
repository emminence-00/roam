import { inngest } from "@/inngest/client";
import { runAgent } from "@/lib/agent";
import { publishDueScheduledPosts } from "@/lib/creative/publisher";
import { getSettings, listExperiments, listMetrics, postChatMessage } from "@/lib/db";
import type { MetricWindow } from "@/lib/types";

export async function runScoutJob() {
  const settings = await getSettings();
  const goal = [
    `Scout new demand signals for niche "${settings.niche}".`,
    "1. Call at least 2 discovery tools (reddit_search and hashtag_suggestions).",
    "2. Save 2-3 demand signals (question, unmet_need, or overlooked) using save_signal with the real tool_result_id in source_ids and label 'measured'.",
    "3. Call decompose_trend 3 times to extract {emotion, mechanic, format, why_it_works}: 2 in the active niche and 1 from an outside category that could transfer.",
    "4. Call finish with a concise summary including evidence labels.",
  ].join("\n");
  return runAgent(goal, "scout");
}

export async function runStrategistJob(focusNote?: string) {
  const settings = await getSettings();
  const cap = settings.daily_post_cap;
  const goal = [
    `Plan up to ${cap} Instagram/TikTok experiment drafts for niche "${settings.niche}".`,
    focusNote ? `User focus instruction: ${focusNote}` : "",
    "1. Call read_memory first to inspect recent lessons, top/bottom angle_scores, signals, and patterns.",
    "2. Allocate ~80% exploit (best angle_scores) and ~20% explore (include one explore_random angle and one outside_category using a pattern from a different niche).",
    "3. For each draft: call generate_image, then create_draft with hook, caption, hashtags, image_prompt, platforms (only instagram/tiktok), UTM link, and EXPLICITLY state lesson_used and what_changed because of that lesson.",
    "4. Submit every created draft for human review using request_approval (sets awaiting_approval and posts Approval Card).",
    "5. After creating a draft, call review_creative with the experiment_id so the vision model scores the visual, then apply at least one concrete fix from its `fixes` list to the next iteration (or explain why not).",
    "6. Call finish with a summary citing which lesson shaped the drafts.",
  ]
    .filter(Boolean)
    .join("\n");
  return runAgent(goal, "strategist");
}

/** Publishes Studio creatives whose scheduled time has arrived. */
export async function runScheduledPublisherJob() {
  const results = await publishDueScheduledPosts(5);
  if (results.length === 0) {
    return { skipped: true, reason: "No scheduled creatives are due." };
  }
  return {
    processed: results.length,
    published: results.filter((entry) => entry.status === "published").length,
    results,
  };
}

export async function runPublisherJob() {
  const approved = await listExperiments("approved");
  const now = Date.now();
  const due = approved.filter(
    (exp) => !exp.scheduled_for || new Date(exp.scheduled_for).getTime() <= now
  );

  if (due.length === 0) {
    return { skipped: true, reason: "No approved experiments are due right now." };
  }

  const goal = [
    `Publish the following APPROVED and due experiments via schedule_post (platforms only instagram/tiktok):`,
    due.map((e) => `- ${e.id} (${e.angle_key ?? e.variant})`).join("\n"),
    "Never touch unapproved experiments. Call finish when done.",
  ].join("\n");
  return runAgent(goal, "publisher");
}

function resolveDueWindow(publishedAt: string, existingWindows: Set<MetricWindow>): MetricWindow | null {
  const ageHours = (Date.now() - new Date(publishedAt).getTime()) / (1000 * 60 * 60);
  if (ageHours >= 168 && !existingWindows.has("7d")) return "7d";
  if (ageHours >= 72 && !existingWindows.has("72h")) return "72h";
  if (ageHours >= 24 && !existingWindows.has("24h")) return "24h";
  return null;
}

export async function runAnalystJob() {
  const published = await listExperiments("published");
  const allMetrics = await listMetrics();

  const dueTargets: Array<{ id: string; upload_job_id: string | null; window: MetricWindow; utm_clicks: number; manual_sales: number }> = [];
  for (const exp of published) {
    if (!exp.published_at) continue;
    const windows = new Set(
      allMetrics.filter((m) => m.experiment_id === exp.id).map((m) => m.window)
    );
    const dueWindow = resolveDueWindow(exp.published_at, windows);
    if (dueWindow) {
      dueTargets.push({
        id: exp.id,
        upload_job_id: exp.upload_job_id,
        window: dueWindow,
        utm_clicks: exp.utm_clicks,
        manual_sales: exp.manual_sales,
      });
    }
  }

  if (dueTargets.length === 0) {
    return { skipped: true, reason: "No published experiments have reached +24h/+72h/+7d yet." };
  }

  const goal = [
    "Pull analytics via get_analytics for each due published experiment, passing its utm_clicks and manual_sales:",
    JSON.stringify(dueTargets, null, 2),
    "Call finish with the measured summary.",
  ].join("\n");

  const result = await runAgent(goal, "analyst");
  return { ...result, measuredCount: dueTargets.length };
}

export async function runReflectorJob(contextNote?: string) {
  const goal = [
    "Reflect on newly measured experiment metrics compared against baseline angle_scores.",
    contextNote ? `Context: ${contextNote}` : "",
    "1. Call read_memory to inspect recent lessons, angle_scores, and recent experiments.",
    "2. Compare each measured result to baseline (hold_rate ~0.32 / avg engagement). If metrics are marked source 'mocked', state explicitly that the metrics are mocked.",
    "3. Call write_lesson with what_happened, why, change_next, label ('measured' only with real metric/tool_result UUIDs in source_ids), angle_key, won (true/false), and promote_angle=true if an explore_random or outside_category angle beat baseline.",
    "4. Call finish with a concise summary.",
  ]
    .filter(Boolean)
    .join("\n");

  return runAgent(goal, "reflector");
}

export const scoutJob = inngest.createFunction(
  { id: "roam-scout", name: "Roam Scout (6h)" },
  [{ cron: "0 */6 * * *" }, { event: "roam/scout.trigger" }],
  async ({ step }) => {
    return step.run("run-scout-agent", () => runScoutJob());
  }
);

export const strategistJob = inngest.createFunction(
  { id: "roam-strategist", name: "Roam Strategist (Daily)" },
  [{ cron: "0 9 * * *" }, { event: "roam/strategist.trigger" }],
  async ({ event, step }) => {
    const focus = (event?.data as { focus?: string } | undefined)?.focus;
    return step.run("run-strategist-agent", () => runStrategistJob(focus));
  }
);

export const publisherJob = inngest.createFunction(
  { id: "roam-publisher", name: "Roam Publisher (10m)" },
  [{ cron: "*/10 * * * *" }, { event: "roam/publisher.trigger" }],
  async ({ step }) => {
    const scheduled = await step.run("publish-due-scheduled-creatives", () =>
      runScheduledPublisherJob()
    );
    const experiments = await step.run("run-publisher-agent", () =>
      runPublisherJob()
    );
    return { scheduled, experiments };
  }
);

export const analystJob = inngest.createFunction(
  { id: "roam-analyst", name: "Roam Analyst (3h)" },
  [{ cron: "0 */3 * * *" }, { event: "roam/analyst.trigger" }],
  async ({ step }) => {
    const res = await step.run("run-analyst-agent", () => runAnalystJob());
    if ("run" in res && res.run) {
      await step.sendEvent("trigger-reflector-after-analyst", {
        name: "roam/analyst.completed",
        data: { runId: res.run.id },
      });
    }
    return res;
  }
);

export const reflectorJob = inngest.createFunction(
  { id: "roam-reflector", name: "Roam Reflector (After Analyst)" },
  [{ event: "roam/analyst.completed" }, { event: "roam/reflector.trigger" }],
  async ({ step }) => {
    const settings = await step.run("check-kill-switch", () => getSettings());
    if (settings.kill_switch) {
      await step.run("post-kill-switch-note", () =>
        postChatMessage({
          role: "assistant",
          content: "Reflector skipped: global kill switch is active.",
        })
      );
      return { skipped: true };
    }
    return step.run("run-reflector-agent", () => runReflectorJob());
  }
);

export const INNGEST_FUNCTIONS = [
  scoutJob,
  strategistJob,
  publisherJob,
  analystJob,
  reflectorJob,
];
