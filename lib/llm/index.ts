import type { ModelConfig } from "@/lib/types";
import {
  MODEL_CATALOG,
  PROVIDER_DEFAULTS,
  PROVIDER_LABELS,
  findModel,
  listModels,
  providerForModel,
} from "./catalog";
import type { ModelDescriptor } from "./catalog";
import {
  getProviderStatus,
  invalidateModelConfigCache,
  resolveModelConfig,
} from "./config";
import type { ResolvedModelConfig } from "./config";
import { anthropicComplete } from "./providers/anthropic";
import { geminiComplete } from "./providers/gemini";
import { nvidiaCompatibleComplete, nvidiaComplete } from "./providers/nvidia";
import { LlmHttpError } from "./providers/openai-compatible";
import type { LlmRequest, LlmTurn } from "./types";

export * from "./types";
export {
  MODEL_CATALOG,
  PROVIDER_DEFAULTS,
  PROVIDER_LABELS,
  findModel,
  listModels,
  providerForModel,
};
export type { ModelDescriptor };
export { getProviderStatus, invalidateModelConfigCache, resolveModelConfig };
export type { ResolvedModelConfig };

const UNAVAILABLE_NVIDIA_VISION_MODELS = new Set([
  "google/paligemma",
  "google/gemma-3-12b-it",
]);

async function runModel(model: string, request: LlmRequest): Promise<LlmTurn> {
  switch (providerForModel(model)) {
    case "anthropic":
      return anthropicComplete(request, model);
    case "gemini":
      return geminiComplete(request, model);
    case "nvidia":
      return nvidiaComplete(request, model);
    case "openai-compatible":
      return nvidiaCompatibleComplete(request, model);
    default:
      throw new Error(`Unsupported provider for model ${model}`);
  }
}

/** Upstream statuses that usually clear on their own within seconds/minutes. */
const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

function isRetryableProviderError(err: unknown): boolean {
  return err instanceof LlmHttpError && RETRYABLE_STATUSES.has(err.status);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Run a request against the primary model, falling back to configured
 * alternatives when the provider errors out (rate limit, outage, bad key).
 *
 * Each model is tried once up front so a single overloaded model never adds
 * latency. If every attempt failed with a transient status (429/5xx), the
 * transient ones are retried once after a short pause before giving up.
 */
async function withFallbacks<T>(
  primaryModel: string,
  fallbackModels: string[],
  run: (model: string) => Promise<T>
): Promise<T> {
  const attempts = [primaryModel, ...fallbackModels.filter((m) => m && m !== primaryModel)];
  const errors: string[] = [];
  const transientModels: string[] = [];

  const tryModel = async (model: string): Promise<{ ok: true; value: T } | { ok: false }> => {
    try {
      return { ok: true, value: await run(model) };
    } catch (err) {
      errors.push(
        `${model}: ${err instanceof Error ? err.message : "unknown error"}`
      );
      if (isRetryableProviderError(err)) transientModels.push(model);
      return { ok: false };
    }
  };

  for (const model of attempts) {
    const result = await tryModel(model);
    if (result.ok) return result.value;
  }

  if (transientModels.length > 0) {
    await sleep(1200);
    for (const model of [...new Set(transientModels)]) {
      const result = await tryModel(model);
      if (result.ok) return result.value;
    }
  }

  const hint =
    transientModels.length > 0
      ? "The model providers are temporarily overloaded or unavailable upstream (HTTP 429/5xx). Your API keys and files are fine; wait a minute and retry. "
      : "";
  throw new Error(`All model attempts failed -> ${hint}${errors.join(" | ")}`);
}

function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) return fenceMatch[1].trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

export interface StrictJsonParams {
  system: string;
  userPrompt: string;
  maxTokens?: number;
  model?: string;
  /** Optional image URLs for vision-capable JSON models. */
  images?: string[];
}

export interface StrictJsonResult<T> {
  data: T;
  tokensUsed: number;
  model: string;
}

/**
 * Calls the configured JSON model expecting strict JSON output.
 *
 * Retries once on JSON parse failure (agent invariant #5). An empty body is
 * treated as a failure too: reasoning models can spend the whole token
 * budget on their trace and return nothing, so the retry asks for more room
 * and turns the reasoning trace off.
 */
export async function generateStrictJson<T>(
  params: StrictJsonParams
): Promise<StrictJsonResult<T>> {
  const config = await resolveModelConfig();
  const model = params.model ?? config.json_model;
  const fallbackModels = params.images?.length
    ? config.fallback_models.filter((candidate) => {
        const descriptor = findModel(candidate);
        return (
          !UNAVAILABLE_NVIDIA_VISION_MODELS.has(candidate) &&
          (!descriptor || descriptor.capabilities.vision)
        );
      })
    : config.fallback_models;

  const baseSystem = `${params.system}\n\nRespond with ONLY valid JSON. Do not include markdown prose or explanations outside the JSON object.`;
  let totalTokens = 0;
  let usedModel = model;

  const attempt = async (
    extraInstruction?: string,
    overrides?: Partial<LlmRequest>
  ): Promise<string> => {
    const request: LlmRequest = {
      system: baseSystem,
      messages: [
        {
          role: "user",
          content: extraInstruction
            ? `${params.userPrompt}\n\nIMPORTANT: ${extraInstruction}`
            : params.userPrompt,
          ...(params.images?.length ? { images: params.images } : {}),
        },
      ],
      maxTokens: params.maxTokens ?? config.max_tokens,
      temperature: config.temperature,
      jsonMode: true,
      ...overrides,
    };

    const turn = await withFallbacks(model, fallbackModels, (candidate) =>
      runModel(candidate, request)
    );
    usedModel = turn.model;
    totalTokens += turn.tokensUsed;
    return turn.text;
  };

  const parse = (raw: string): T => JSON.parse(extractJsonString(raw)) as T;

  const firstRaw = await attempt();
  try {
    return { data: parse(firstRaw), tokensUsed: totalTokens, model: usedModel };
  } catch {
    // A reasoning model can burn the whole token budget on its trace and
    // leave nothing behind. Retry with the trace off and more headroom.
    const retryOverrides: Partial<LlmRequest> = {};
    if (!firstRaw.trim()) {
      retryOverrides.extraBody = {
        chat_template_kwargs: { enable_thinking: false },
      };
      retryOverrides.maxTokens = Math.max(
        (params.maxTokens ?? config.max_tokens) * 2,
        8000
      );
    }

    const secondRaw = await attempt(
      firstRaw.trim()
        ? "Your previous response was not valid JSON. Output ONLY a single strictly valid JSON object."
        : "Your previous response was empty. Output ONLY a single strictly valid JSON object, with no preamble.",
      retryOverrides
    );
    return { data: parse(secondRaw), tokensUsed: totalTokens, model: usedModel };
  }
}

export interface VisionAnalysisParams {
  /** https URL or base64 data URL of the image to inspect. */
  imageUrl: string;
  system: string;
  userPrompt: string;
  maxTokens?: number;
  model?: string;
}

/**
 * Runs the configured vision model over an image and returns strict JSON.
 * Configured fallback models are used only when they support image input.
 */
export async function analyzeImage<T>(
  params: VisionAnalysisParams
): Promise<StrictJsonResult<T>> {
  const config = await resolveModelConfig();
  const model = params.model ?? config.vision_model;

  return generateStrictJson<T>({
    system: params.system,
    userPrompt: params.userPrompt,
    maxTokens: params.maxTokens ?? config.max_tokens,
    model,
    images: [params.imageUrl],
  });
}

/** Models the UI can offer for a given role. */
export function modelsForRole(
  role: "copy" | "json" | "vision",
  provider?: ModelConfig["provider"]
): ModelDescriptor[] {
  if (role === "vision") return listModels({ provider, capability: "vision" });
  if (role === "json") return listModels({ provider, capability: "json" });
  return listModels({ provider, capability: "tools" });
}

/** Effective model configuration plus catalog for the settings UI. */
export async function getModelRuntimeInfo() {
  const config = await resolveModelConfig();
  return {
    config,
    catalog: MODEL_CATALOG,
    providers: getProviderStatus(),
    labels: PROVIDER_LABELS,
  };
}
