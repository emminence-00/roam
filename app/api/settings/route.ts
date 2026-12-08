import { NextResponse } from "next/server";
import { getSettings, postChatMessage, setRunStatus, listRuns, updateSettings } from "@/lib/db";
import { invalidateModelConfigCache } from "@/lib/llm";
import type { LlmProviderId, ModelConfig } from "@/lib/types";

const PROVIDERS: LlmProviderId[] = ["nvidia", "anthropic", "openai-compatible"];

function sanitizeModelConfig(input: unknown): ModelConfig | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;

  const provider = PROVIDERS.includes(raw.provider as LlmProviderId)
    ? (raw.provider as LlmProviderId)
    : null;
  if (!provider) return null;

  const str = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : "";

  const temperature = Number(raw.temperature);
  const maxTokens = Number(raw.max_tokens);
  const fallbackModels = Array.isArray(raw.fallback_models)
    ? raw.fallback_models.map((m) => str(m)).filter(Boolean).slice(0, 4)
    : [];

  return {
    provider,
    agent_model: str(raw.agent_model),
    json_model: str(raw.json_model),
    vision_model: str(raw.vision_model),
    temperature: Number.isFinite(temperature)
      ? Math.min(2, Math.max(0, temperature))
      : 0.7,
    max_tokens: Number.isFinite(maxTokens)
      ? Math.min(32000, Math.max(256, Math.round(maxTokens)))
      : 1800,
    fallback_models: fallbackModels,
  };
}

export async function GET() {
  const settings = await getSettings();
  return NextResponse.json({ settings });
}

export async function PATCH(req: Request) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};

    if (typeof body.niche === "string" && body.niche.trim()) {
      patch.niche = body.niche.trim();
    }
    if (typeof body.autonomy_level === "number" && [1, 2, 3].includes(body.autonomy_level)) {
      patch.autonomy_level = body.autonomy_level;
    }
    if (typeof body.daily_post_cap === "number" && body.daily_post_cap >= 1) {
      patch.daily_post_cap = Math.min(20, Math.round(body.daily_post_cap));
    }
    if (typeof body.daily_token_budget === "number" && body.daily_token_budget >= 1000) {
      patch.daily_token_budget = Math.round(body.daily_token_budget);
    }
    if (typeof body.kill_switch === "boolean") {
      patch.kill_switch = body.kill_switch;
    }
    if (body.brand_profile && typeof body.brand_profile === "object") {
      patch.brand_profile = body.brand_profile;
    }
    if ("model_config" in body) {
      const modelConfig = sanitizeModelConfig(body.model_config);
      if (modelConfig) patch.model_config = modelConfig;
    }

    let updated;
    let warning: string | undefined;

    try {
      updated = await updateSettings(patch);
    } catch (err) {
      // Older databases may not have settings.model_config yet — keep the rest
      // of the save working and tell the user which migration to run.
      const message = err instanceof Error ? err.message : "Failed to update settings";
      if (!patch.model_config) throw err;
      const { model_config: _ignored, ...rest } = patch;
      updated = await updateSettings(rest);
      warning = `Model settings were not saved: ${message}. Run supabase/migrations/20261208000100_add_model_config.sql.`;
    }

    if (patch.model_config) invalidateModelConfigCache();

    if (body.kill_switch === true) {
      const runs = await listRuns(10);
      await Promise.all(
        runs
          .filter((r) => r.status === "running" || r.status === "paused")
          .map((r) => setRunStatus(r.id, "stopped"))
      );
      await postChatMessage({
        role: "system",
        content: "Global kill switch activated. All active runs stopped and autonomous jobs blocked.",
      });
    } else if (body.kill_switch === false) {
      await postChatMessage({
        role: "system",
        content: "Global kill switch cleared. Scheduled jobs and manual runs can run again.",
      });
    }

    return NextResponse.json({ settings: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update settings" },
      { status: 500 }
    );
  }
}
