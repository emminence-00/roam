import { getSettings } from "@/lib/db";
import type { LlmProviderId, ModelConfig } from "@/lib/types";
import { PROVIDER_DEFAULTS, GEMINI_VISION_FALLBACKS, findModel } from "./catalog";

export interface ResolvedModelConfig extends ModelConfig {
  /** Where the effective values came from. */
  source: "settings" | "env" | "default";
}

const CACHE_TTL_MS = 10_000;
const LEGACY_NVIDIA_VISION_MODELS = new Set([
  "nvidia/nemotron-3.5-super-vl-120b-a12b",
  "moonshotai/kimi-k3.1-pro",
]);

let cached: { config: ResolvedModelConfig; expiresAt: number } | null = null;

export function invalidateModelConfigCache(): void {
  cached = null;
}

function isProviderId(value: unknown): value is LlmProviderId {
  return (
    value === "nvidia" ||
    value === "anthropic" ||
    value === "gemini" ||
    value === "openai-compatible"
  );
}

function envProvider(): LlmProviderId | null {
  const raw = process.env.LLM_PROVIDER?.trim().toLowerCase();
  return isProviderId(raw) ? raw : null;
}

/** Pick a provider from the keys that are actually present in the environment. */
function detectProvider(): LlmProviderId {
  if (process.env.GEMINI_API_KEY?.trim()) return "gemini";
  if (process.env.NVIDIA_API_KEY?.trim()) return "nvidia";
  if (process.env.ANTHROPIC_API_KEY?.trim()) return "anthropic";
  if (process.env.OPENAI_COMPATIBLE_API_KEY?.trim()) return "openai-compatible";
  return "nvidia";
}

function hasProviderKey(provider: LlmProviderId): boolean {
  switch (provider) {
    case "gemini":
      return Boolean(process.env.GEMINI_API_KEY?.trim());
    case "nvidia":
      return Boolean(process.env.NVIDIA_API_KEY?.trim());
    case "anthropic":
      return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
    case "openai-compatible":
      return Boolean(process.env.OPENAI_COMPATIBLE_API_KEY?.trim());
  }
}

function envModel(provider: LlmProviderId, role: "agent" | "vision"): string | undefined {
  if (provider === "nvidia") {
    if (role === "vision") return process.env.NVIDIA_VISION_MODEL?.trim() || undefined;
    return process.env.NVIDIA_MODEL?.trim() || undefined;
  }
  if (provider === "anthropic") {
    if (role === "vision") return process.env.ANTHROPIC_VISION_MODEL?.trim() || undefined;
    return process.env.ANTHROPIC_MODEL?.trim() || undefined;
  }
  if (provider === "gemini") {
    if (role === "vision") return process.env.GEMINI_VISION_MODEL?.trim() || undefined;
    return process.env.GEMINI_MODEL?.trim() || undefined;
  }
  if (role === "vision") return process.env.OPENAI_COMPATIBLE_VISION_MODEL?.trim() || undefined;
  return process.env.OPENAI_COMPATIBLE_MODEL?.trim() || undefined;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Effective model configuration.
 *
 * Priority: explicit LLM_PROVIDER / model env vars → saved UI settings (when its key is configured) → auto-detected provider defaults.
 */
export async function resolveModelConfig(): Promise<ResolvedModelConfig> {
  if (cached && cached.expiresAt > Date.now()) return cached.config;

  let stored: Partial<ModelConfig> | null = null;
  try {
    const settings = await getSettings();
    stored = settings.model_config ?? null;
  } catch {
    stored = null;
  }

  const explicitEnvProvider = envProvider();
  const storedProvider =
    stored?.provider && isProviderId(stored.provider) && hasProviderKey(stored.provider)
      ? stored.provider
      : null;
  const provider = explicitEnvProvider ?? storedProvider ?? detectProvider();
  const defaults = PROVIDER_DEFAULTS[provider];
  const environmentAgentModel = envModel(provider, "agent");
  const environmentVisionModel = envModel(provider, "vision");
  const storedVisionModel = stored?.provider === provider ? stored?.vision_model?.trim() : undefined;
  const storedVisionWasOldDefault =
    provider === "nvidia" &&
    Boolean(storedVisionModel && LEGACY_NVIDIA_VISION_MODELS.has(storedVisionModel));

  const agentModel =
    environmentAgentModel ||
    (stored?.provider === provider ? stored?.agent_model?.trim() : undefined) ||
    defaults.agentModel;

  const jsonModel =
    environmentAgentModel ||
    (stored?.provider === provider ? stored?.json_model?.trim() : undefined) ||
    agentModel;

  const visionModel =
    environmentVisionModel ||
    (storedVisionWasOldDefault ? defaults.visionModel : storedVisionModel) ||
    defaults.visionModel;

  const storedFallbacks = Array.isArray(stored?.fallback_models)
    ? stored.fallback_models.map((m) => String(m).trim()).filter(Boolean)
    : [];
  const autoFallbacks: string[] = [];
  if (process.env.ANTHROPIC_API_KEY?.trim() && provider !== "anthropic") {
    autoFallbacks.push(PROVIDER_DEFAULTS.anthropic.agentModel);
  }
  if (process.env.NVIDIA_API_KEY?.trim()) {
    if (provider !== "nvidia") {
      autoFallbacks.push(
        process.env.NVIDIA_MODEL?.trim() || PROVIDER_DEFAULTS.nvidia.agentModel,
        process.env.NVIDIA_VISION_MODEL?.trim() || PROVIDER_DEFAULTS.nvidia.visionModel
      );
    }
    autoFallbacks.push("nvidia/nemotron-3.5-super-vl-120b-a12b");
  }
  if (process.env.GEMINI_API_KEY?.trim()) {
    if (provider !== "gemini") {
      autoFallbacks.push(PROVIDER_DEFAULTS.gemini.agentModel);
    }
    // Same-family vision backups: one Gemini model being overloaded (503)
    // does not mean the others are.
    autoFallbacks.push(...GEMINI_VISION_FALLBACKS);
  }

  const fallbackModels = [
    ...new Set([...storedFallbacks, ...autoFallbacks]),
  ].slice(0, 6);

  const config: ResolvedModelConfig = {
    provider,
    agent_model: agentModel,
    json_model: jsonModel,
    vision_model: visionModel,
    temperature: clampNumber(stored?.temperature ?? 0.7, 0, 2),
    max_tokens: clampNumber(stored?.max_tokens ?? 1800, 256, 32000),
    fallback_models: fallbackModels,
    source:
      explicitEnvProvider || environmentAgentModel || environmentVisionModel
        ? "env"
        : storedProvider
          ? "settings"
          : "default",
  };

  cached = { config, expiresAt: Date.now() + CACHE_TTL_MS };
  return config;
}

export interface ProviderStatus {
  provider: LlmProviderId;
  configured: boolean;
  envVar: string;
  baseUrl: string;
}

/** Which providers are ready to use. Never exposes key material. */
export function getProviderStatus(): ProviderStatus[] {
  return [
    {
      provider: "gemini",
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      envVar: "GEMINI_API_KEY",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    },
    {
      provider: "nvidia",
      configured: Boolean(process.env.NVIDIA_API_KEY),
      envVar: "NVIDIA_API_KEY",
      baseUrl: (process.env.NVIDIA_BASE_URL ?? "https://integrate.api.nvidia.com/v1").replace(
        /\/+$/,
        ""
      ),
    },
    {
      provider: "anthropic",
      configured: Boolean(process.env.ANTHROPIC_API_KEY),
      envVar: "ANTHROPIC_API_KEY",
      baseUrl: "https://api.anthropic.com",
    },
    {
      provider: "openai-compatible",
      configured: Boolean(process.env.OPENAI_COMPATIBLE_API_KEY?.trim()),
      envVar: "OPENAI_COMPATIBLE_API_KEY",
      baseUrl: (
        process.env.OPENAI_COMPATIBLE_BASE_URL ??
        process.env.NVIDIA_BASE_URL ??
        "https://integrate.api.nvidia.com/v1"
      ).replace(/\/+$/, ""),
    },
  ];
}

/** Descriptor for a model id when it is part of the catalog. */
export function describeModel(id: string) {
  return findModel(id);
}
