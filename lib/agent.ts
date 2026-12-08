import {
  createRun,
  getDailyTokensUsed,
  getRun,
  getSettings,
  getTopAndBottomAngles,
  listRecentLessons,
  listRecentPatterns,
  listRecentSignals,
  logRunStep,
  postChatMessage,
  setRunStatus,
  updateRun,
} from "@/lib/db";
import { callAgentModel } from "@/lib/llm";
import type { LlmMessage } from "@/lib/llm";
import { getTool, toLlmTools } from "@/lib/tools/registry";
import type { Run, Settings } from "@/lib/types";

const MAX_STEPS = 12;

export interface RunAgentResult {
  run: Run;
  summary: string;
}

async function assembleMemoryContext() {
  const [settings, lessons, angles, signals, patterns] = await Promise.all([
    getSettings(),
    listRecentLessons(10),
    getTopAndBottomAngles(),
    listRecentSignals(10),
    listRecentPatterns(10),
  ]);

  return {
    settings,
    memory: {
      last_10_lessons: lessons,
      top_5_angles: angles.top,
      bottom_3_angles: angles.bottom,
      recent_signals: signals,
      recent_patterns: patterns,
    },
  };
}

function buildSystemPrompt(settings: Settings, jobName: string): string {
  return [
    "You are Roam, an autonomous AI growth agent for Instagram, TikTok and YouTube.",
    "Voice: short, plain verbs, sentence case, honest about uncertainty. Never exaggerate or fabricate metrics.",
    `Current job: ${jobName}.`,
    `Active niche: ${settings.niche}.`,
    `Autonomy level: ${settings.autonomy_level} (1 = manual only, 2 = draft & request approval, 3 = autonomous within cap).`,
    `Daily post cap: ${settings.daily_post_cap}.`,
    "Evidence rules: Never mark an insight or lesson as 'measured' unless you pass real UUIDs from tool_results or metrics in source_ids. Never show mocked metrics without stating they are mocked.",
    "Platform rules: Instagram, TikTok and YouTube are supported. Reject any other platform. YouTube needs a video, so only publish YouTube creatives that have one.",
    "Product ads: use create_ad_creative (campaign_id + asset_id) to write organic ads for a user's product from their uploaded media, and publish_creative to publish them.",
    "Publish safety: Never call schedule_post on an experiment that is not status 'approved'.",
    "When your goal is complete, always call finish(summary) with a concise summary including evidence labels.",
  ].join("\n");
}

function checkAutonomyRule(
  settings: Settings,
  toolName: string,
  jobName: string
): string | null {
  if (settings.kill_switch) {
    return "Global kill switch is active.";
  }
  if (
    settings.autonomy_level === 1 &&
    jobName !== "chat" &&
    ["schedule_post", "publish_creative", "request_approval"].includes(toolName)
  ) {
    return `Autonomy level 1 blocks background tool "${toolName}".`;
  }
  return null;
}

export async function runAgent(
  goal: string,
  jobName: string
): Promise<RunAgentResult> {
  const { settings, memory } = await assembleMemoryContext();
  const run = await createRun(jobName, goal);

  if (settings.kill_switch) {
    const summary = "Stopped before starting: global kill switch is active.";
    const stopped = await updateRun(run.id, {
      status: "stopped",
      summary,
      finished_at: new Date().toISOString(),
    });
    await postChatMessage({ run_id: run.id, role: "assistant", content: summary });
    return { run: stopped, summary };
  }

  const system = buildSystemPrompt(settings, jobName);
  const tools = toLlmTools();
  const messages: LlmMessage[] = [
    {
      role: "user",
      content: `Goal: ${goal}\n\nCurrent memory context:\n${JSON.stringify(
        {
          niche: settings.niche,
          brand_profile: settings.brand_profile,
          daily_post_cap: settings.daily_post_cap,
          ...memory,
        },
        null,
        2
      )}`,
    },
  ];

  let totalTokens = 0;

  try {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const [liveRun, liveSettings, dailyTokens] = await Promise.all([
        getRun(run.id),
        getSettings(),
        getDailyTokensUsed(),
      ]);

      if (liveSettings.kill_switch) {
        const summary = "Run stopped: global kill switch was enabled.";
        const stopped = await setRunStatus(run.id, "stopped");
        await postChatMessage({ run_id: run.id, role: "assistant", content: summary });
        return { run: stopped, summary };
      }

      if (!liveRun || liveRun.status === "paused" || liveRun.status === "stopped") {
        const statusText = liveRun?.status ?? "stopped";
        const summary = `Run ${statusText} by user before step ${step + 1}.`;
        await postChatMessage({ run_id: run.id, role: "assistant", content: summary });
        return { run: liveRun ?? run, summary };
      }

      if (dailyTokens >= liveSettings.daily_token_budget) {
        const summary = `Run stopped: daily token budget (${dailyTokens}/${liveSettings.daily_token_budget}) reached.`;
        const stopped = await updateRun(run.id, {
          status: "stopped",
          summary,
          finished_at: new Date().toISOString(),
        });
        await postChatMessage({ run_id: run.id, role: "assistant", content: summary });
        return { run: stopped, summary };
      }

      const turn = await callAgentModel({ system, messages, tools });
      totalTokens += turn.tokensUsed;
      await updateRun(run.id, { tokens_used: totalTokens });

      if (turn.toolCalls.length === 0) {
        const summary = turn.text || "Completed without additional tool calls.";
        const done = await updateRun(run.id, {
          status: "done",
          summary,
          tokens_used: totalTokens,
          finished_at: new Date().toISOString(),
        });
        await postChatMessage({ run_id: run.id, role: "assistant", content: summary });
        return { run: done, summary };
      }

      messages.push({
        role: "assistant",
        content: turn.text,
        toolCalls: turn.toolCalls,
      });

      for (const call of turn.toolCalls) {
        // Re-check status, budget, and autonomy BEFORE every tool execution
        const [preRun, preSettings, preTokens] = await Promise.all([
          getRun(run.id),
          getSettings(),
          getDailyTokensUsed(),
        ]);

        if (preSettings.kill_switch || !preRun || preRun.status === "paused" || preRun.status === "stopped") {
          const reason = preSettings.kill_switch ? "stopped (kill switch)" : preRun?.status ?? "stopped";
          const summary = `Run ${reason} before executing ${call.name}.`;
          const finalRun = await updateRun(run.id, {
            status: preRun?.status === "paused" ? "paused" : "stopped",
            summary,
          });
          await postChatMessage({ run_id: run.id, role: "assistant", content: summary });
          return { run: finalRun, summary };
        }

        if (preTokens >= preSettings.daily_token_budget) {
          const summary = `Stopped before ${call.name}: daily token budget reached.`;
          const finalRun = await updateRun(run.id, {
            status: "stopped",
            summary,
            finished_at: new Date().toISOString(),
          });
          await postChatMessage({ run_id: run.id, role: "assistant", content: summary });
          return { run: finalRun, summary };
        }

        const autonomyBlock = checkAutonomyRule(preSettings, call.name, jobName);
        const tool = getTool(call.name);
        let resultPayload: Record<string, unknown>;
        let finishedSummary: string | null = null;

        if (autonomyBlock) {
          resultPayload = { ok: false, error: autonomyBlock };
        } else if (!tool) {
          resultPayload = { ok: false, error: `Unknown tool: ${call.name}` };
        } else {
          const out = await tool.run(call.input, { runId: run.id, jobName });
          if (out.tokensUsed) {
            totalTokens += out.tokensUsed;
            await updateRun(run.id, { tokens_used: totalTokens });
          }
          resultPayload = {
            ok: out.ok,
            tool_result_id: out.tool_result_id,
            data: out.data,
            error: out.error,
          };
          if (out.finished) {
            finishedSummary = out.summary ?? "Run finished.";
          }
        }

        await logRunStep(run.id, call.name, call.input, resultPayload);

        if (finishedSummary !== null) {
          const done = await updateRun(run.id, {
            status: "done",
            summary: finishedSummary,
            tokens_used: totalTokens,
            finished_at: new Date().toISOString(),
          });
          await postChatMessage({
            run_id: run.id,
            role: "assistant",
            content: finishedSummary,
          });
          return { run: done, summary: finishedSummary };
        }

        messages.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content: JSON.stringify(resultPayload),
        });
      }
    }

    const fallbackSummary = "Reached the 12-step limit and paused further actions.";
    const done = await updateRun(run.id, {
      status: "done",
      summary: fallbackSummary,
      tokens_used: totalTokens,
      finished_at: new Date().toISOString(),
    });
    await postChatMessage({ run_id: run.id, role: "assistant", content: fallbackSummary });
    return { run: done, summary: fallbackSummary };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Agent run failed";
    const failed = await updateRun(run.id, {
      status: "failed",
      summary: errMsg,
      tokens_used: totalTokens,
      finished_at: new Date().toISOString(),
    });
    await postChatMessage({
      run_id: run.id,
      role: "assistant",
      content: `Run "${jobName}" failed: ${errMsg}`,
      card_type: "error",
      card_data: { job: jobName, run_id: run.id, error: errMsg },
    });
    return { run: failed, summary: errMsg };
  }
}
