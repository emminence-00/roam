import type { LlmProviderId } from "@/lib/types";

export interface ModelCapabilities {
  /** Model can emit OpenAI/Anthropic style tool calls. */
  tools: boolean;
  /** Model can be constrained to JSON output. */
  json: boolean;
  /** Model accepts image input. */
  vision: boolean;
  /** Model exposes a reasoning/thinking trace. */
  reasoning: boolean;
}

export interface ModelDescriptor {
  /** Provider-native model id, e.g. "nvidia/nemotron-3.5-lightning-30b-a3b". */
  id: string;
  provider: LlmProviderId;
  label: string;
  description: string;
  capabilities: ModelCapabilities;
  contextWindow: number | null;
  defaultMaxTokens: number;
  /** Provider-specific extra request fields (documented NIM options). */
  extraBody?: Record<string, unknown>;
}

const NVIDIA_VISION_DEFAULT = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
const NVIDIA_TEXT_DEFAULT = "nvidia/nemotron-3.5-lightning-30b-a3b";

/**
 * Vision-capable Gemini models to try when the configured one is overloaded.
 * Hosted Gemini models hit 503 ("high demand") independently, so a different
 * model in the same family usually still answers.
 */
export const GEMINI_VISION_FALLBACKS = [
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
] as const;

/**
 * Catalog of models Roam can use.
 *
 * NVIDIA entries target the hosted NIM API (https://integrate.api.nvidia.com/v1),
 * Anthropic entries target the Messages API. Model ids are passed straight
 * through to the provider, and custom ids can always be typed into the
 * Settings dialog — the catalog only powers the picker.
 */
export const MODEL_CATALOG: ModelDescriptor[] = [
  // ---------------------------------------------------------------- NVIDIA NIM
  {
    id: NVIDIA_TEXT_DEFAULT,
    provider: "nvidia",
    label: "Nemotron 3.5 Lightning 30B",
    description: "Fast generalist on NIM. Default agent + JSON model.",
    capabilities: { tools: true, json: true, vision: false, reasoning: false },
    contextWindow: null,
    defaultMaxTokens: 4096,
    // Reasoning tokens count against max_tokens. Left on, a long creative
    // brief burns the whole budget and the model returns an empty body.
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
  },
  {
    id: "nvidia/nemotron-3-nano-30b-a3b",
    provider: "nvidia",
    label: "Nemotron 3 Nano 30B",
    description: "Cheapest fast NIM model. Good for bulk JSON extraction.",
    capabilities: { tools: true, json: true, vision: false, reasoning: false },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b",
    provider: "nvidia",
    label: "Nemotron 3 Ultra 550B",
    description: "Flagship NIM reasoning model. Highest quality, slowest.",
    capabilities: { tools: true, json: true, vision: false, reasoning: true },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },
  {
    id: "nvidia/nemotron-3.5-bolt-e4b",
    provider: "nvidia",
    label: "Nemotron 3.5 Bolt 4B",
    description: "Tiny and fast NIM model for cheap short calls.",
    capabilities: { tools: true, json: true, vision: false, reasoning: false },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },
  {
    id: "nvidia/nemotron-3.5-super-vl-120b-a12b",
    provider: "nvidia",
    label: "Nemotron 3.5 Super VL 120B",
    description: "Alternative NIM vision-language model.",
    capabilities: { tools: true, json: true, vision: true, reasoning: true },
    contextWindow: null,
    defaultMaxTokens: 4096,
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
  },
  {
    id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    provider: "nvidia",
    label: "Nemotron 3 Nano Omni 30B",
    description: "Working NIM multimodal model for image, video and text input.",
    capabilities: { tools: true, json: true, vision: true, reasoning: true },
    contextWindow: null,
    defaultMaxTokens: 4096,
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
  },
  {
    id: "z-ai/glm-5.3-flash",
    provider: "nvidia",
    label: "GLM 5.3 Flash",
    description: "Fast bilingual model on NIM with tool calling.",
    capabilities: { tools: true, json: true, vision: false, reasoning: true },
    contextWindow: null,
    defaultMaxTokens: 4096,
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
  },
  {
    id: "minimaxai/minimax-m3.1-flash",
    provider: "nvidia",
    label: "minimax M3.1 Flash",
    description: "Fast, inexpensive chat model on NIM.",
    capabilities: { tools: false, json: true, vision: false, reasoning: false },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },
  {
    id: "stepfun-ai/step-5-preview",
    provider: "nvidia",
    label: "Step 5 Preview",
    description: "General-purpose model on NIM.",
    capabilities: { tools: false, json: true, vision: false, reasoning: false },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },
  {
    id: "mistralai/mistral-large-4-1t-a52b",
    provider: "nvidia",
    label: "Mistral Large 4 1T",
    description: "Very large context model hosted on NIM.",
    capabilities: { tools: true, json: true, vision: false, reasoning: false },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },
  {
    id: "meta/llama-3.3-70b-instruct",
    provider: "nvidia",
    label: "Llama 3.3 70B Instruct",
    description: "Classic open-weights chat model on NIM.",
    capabilities: { tools: true, json: true, vision: false, reasoning: false },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },
  {
    id: "qwen/qwen3-next-80b-a3b-instruct",
    provider: "nvidia",
    label: "Qwen3 Next 80B",
    description: "MoE model on NIM with strong tool calling.",
    capabilities: { tools: true, json: true, vision: false, reasoning: false },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },
  {
    id: "deepseek-ai/deepseek-v4-pro",
    provider: "nvidia",
    label: "DeepSeek V4 Pro",
    description: "Deep reasoning model on NIM. Uses low reasoning effort for JSON.",
    capabilities: { tools: true, json: true, vision: false, reasoning: true },
    contextWindow: null,
    defaultMaxTokens: 4096,
    extraBody: { reasoning_effort: "low" },
  },
  {
    id: "openai/gpt-oss-120b",
    provider: "nvidia",
    label: "GPT-OSS 120B",
    description: "Open-weight model on NIM with tool calling.",
    capabilities: { tools: true, json: true, vision: false, reasoning: true },
    contextWindow: null,
    defaultMaxTokens: 4096,
  },

  // ---------------------------------------------------------------- Anthropic
  {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    label: "Claude Sonnet 5.5",
    description: "Anthropic's balanced model. Tools, JSON and vision.",
    capabilities: { tools: true, json: true, vision: true, reasoning: true },
    contextWindow: 1000000,
    defaultMaxTokens: 8192,
  },
  {
    id: "claude-haiku-5-5",
    provider: "anthropic",
    label: "Claude Haiku 5.5",
    description: "Fast, low-cost Anthropic model for extraction and routing.",
    capabilities: { tools: true, json: true, vision: true, reasoning: true },
    contextWindow: 1000000,
    defaultMaxTokens: 8192,
  },
  {
    id: "claude-opus-5-5",
    provider: "anthropic",
    label: "Claude Opus 5.5",
    description: "Anthropic's highest quality model for demanding runs.",
    capabilities: { tools: true, json: true, vision: true, reasoning: true },
    contextWindow: 1000000,
    defaultMaxTokens: 8192,
  },
  {
    id: "claude-sonnet-4-20250514",
    provider: "anthropic",
    label: "Claude Sonnet 4 (legacy)",
    description: "Previous generation. Kept for existing ANTHROPIC_MODEL setups.",
    capabilities: { tools: true, json: true, vision: true, reasoning: false },
    contextWindow: 200000,
    defaultMaxTokens: 8192,
  },

  // ---------------------------------------------------------------- Gemini
  {
    id: "gemini-4-hydrogen",
    provider: "gemini",
    label: "Gemini 4 Hydrogen",
    description: "Fast multimodal model for agentic and everyday workflows.",
    capabilities: { tools: true, json: true, vision: true, reasoning: true },
    contextWindow: 1048576,
    defaultMaxTokens: 8192,
  },
  {
    id: "gemini-3.1-flash-lite",
    provider: "gemini",
    label: "Gemini 3.1 Flash Lite",
    description: "Lightweight multimodal model. Used when larger Gemini models are overloaded.",
    capabilities: { tools: true, json: true, vision: true, reasoning: false },
    contextWindow: 1048576,
    defaultMaxTokens: 8192,
  },
  {
    id: "gemini-3.8-flash",
    provider: "gemini",
    label: "Gemini 3.8 Flash",
    description: "Multimodal model with a separate capacity pool from Gemini 4.",
    capabilities: { tools: true, json: true, vision: true, reasoning: true },
    contextWindow: 1048576,
    defaultMaxTokens: 8192,
  },
];

export const PROVIDER_LABELS: Record<LlmProviderId, string> = {
  nvidia: "NVIDIA NIM",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
  "openai-compatible": "OpenAI-compatible",
};

export interface ProviderDefaults {
  agentModel: string;
  visionModel: string;
  envVar: string;
}

export const PROVIDER_DEFAULTS: Record<LlmProviderId, ProviderDefaults> = {
  nvidia: {
    agentModel: NVIDIA_TEXT_DEFAULT,
    visionModel: NVIDIA_VISION_DEFAULT,
    envVar: "NVIDIA_API_KEY",
  },
  anthropic: {
    agentModel: "claude-sonnet-5-5",
    visionModel: "claude-sonnet-5-5",
    envVar: "ANTHROPIC_API_KEY",
  },
  gemini: {
    agentModel: "gemini-4-hydrogen",
    visionModel: "gemini-4-hydrogen",
    envVar: "GEMINI_API_KEY",
  },
  "openai-compatible": {
    agentModel: NVIDIA_TEXT_DEFAULT,
    visionModel: NVIDIA_VISION_DEFAULT,
    envVar: "OPENAI_COMPATIBLE_API_KEY",
  },
};

export function findModel(id: string): ModelDescriptor | undefined {
  return MODEL_CATALOG.find((m) => m.id === id);
}

export function listModels(options?: {
  provider?: LlmProviderId;
  capability?: keyof ModelCapabilities;
}): ModelDescriptor[] {
  return MODEL_CATALOG.filter((m) => {
    if (options?.provider && m.provider !== options.provider) return false;
    if (options?.capability && !m.capabilities[options.capability]) return false;
    return true;
  });
}

/**
 * Resolve which provider serves a model id.
 * Catalog ids win; otherwise infer from the id shape.
 */
export function providerForModel(id: string): LlmProviderId {
  const known = findModel(id);
  if (known) return known.provider;
  if (id.startsWith("claude")) return "anthropic";
  if (id.startsWith("gemini-")) return "gemini";
  if (id.includes("/")) return "nvidia";
  return "openai-compatible";
}
