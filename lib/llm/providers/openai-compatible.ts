import type {
  LlmMessage,
  LlmProviderId,
  LlmRequest,
  LlmToolDefinition,
  LlmTurn,
  ToolUseCall,
} from "../types";
import { findModel } from "../catalog";

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string;
  provider: LlmProviderId;
  model: string;
  extraBody?: Record<string, unknown>;
  timeoutMs?: number;
}

interface ContentPart {
  type: string;
  text?: string;
  image_url?: { url: string };
}

interface ChatMessage {
  role: string;
  content: string | ContentPart[] | null;
  tool_calls?: Array<{
    id: string;
    type: string;
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

function toOpenAiTools(tools: LlmToolDefinition[]) {
  return tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.schema,
    },
  }));
}

export function toOpenAiMessages(messages: LlmMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];

  for (const message of messages) {
    if (message.role === "user") {
      if (message.images?.length) {
        const parts: ContentPart[] = [{ type: "text", text: message.content }];
        for (const url of message.images) {
          parts.push({ type: "image_url", image_url: { url } });
        }
        out.push({ role: "user", content: parts });
      } else {
        out.push({ role: "user", content: message.content });
      }
      continue;
    }

    if (message.role === "assistant") {
      const assistant: ChatMessage = {
        role: "assistant",
        content: message.content || null,
      };
      if (message.toolCalls?.length) {
        assistant.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: {
            name: call.name,
            arguments: JSON.stringify(call.input ?? {}),
          },
        }));
      }
      out.push(assistant);
      continue;
    }

    out.push({
      role: "tool",
      tool_call_id: message.toolCallId ?? "",
      content: message.content,
    });
  }

  return out;
}

function parseToolArguments(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === "object" && "text" in part
          ? String((part as { text?: unknown }).text ?? "")
          : ""
      )
      .join("");
  }
  return "";
}

/** HTTP error from a provider, with the status code preserved for retries. */
export class LlmHttpError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "LlmHttpError";
    this.status = status;
  }
}

async function readErrorMessage(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  if (!raw) return res.statusText || "Unknown error";
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const error = parsed.error as Record<string, unknown> | undefined;
    if (error && typeof error.message === "string") return error.message;
    if (typeof parsed.detail === "string") return parsed.detail;
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // fall through to the raw body
  }
  return raw.slice(0, 400);
}

/**
 * Generic OpenAI-compatible chat completion client.
 * NVIDIA NIM, vLLM, Ollama, LM Studio and friends all speak this dialect.
 */
export async function completeOpenAiCompatible(
  request: LlmRequest,
  options: OpenAiCompatibleOptions
): Promise<LlmTurn> {
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const body: Record<string, unknown> = {
    model: options.model,
    messages: toOpenAiMessages(request.messages),
    max_tokens: request.maxTokens ?? 1800,
    temperature: request.temperature ?? 0.7,
  };

  if (request.tools?.length) {
    body.tools = toOpenAiTools(request.tools);
    body.tool_choice = "auto";
  }
  if (request.jsonMode) {
    body.response_format = { type: "json_object" };
  }
  if (options.extraBody) {
    Object.assign(body, options.extraBody);
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 120_000
  );

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "AbortError"
        ? "request timed out"
        : err instanceof Error
          ? err.message
          : "network error";
    throw new Error(
      `${options.provider} request to ${options.model} failed: ${reason}`
    );
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) {
    const detail = await readErrorMessage(res);
    throw new LlmHttpError(
      `${options.provider} request to ${options.model} failed (${res.status}): ${detail}`,
      res.status
    );
  }

  const data = (await res.json()) as Record<string, unknown>;
  const choices = (data.choices ?? []) as Array<Record<string, unknown>>;
  const choice = choices[0] ?? {};
  const message = (choice.message ?? {}) as Record<string, unknown>;

  const text = readText(message.content);
  const rawToolCalls = (message.tool_calls ?? []) as Array<
    Record<string, unknown>
  >;

  const toolCalls: ToolUseCall[] = rawToolCalls.map((call, index) => {
    const fn = (call.function ?? {}) as Record<string, unknown>;
    return {
      id: String(call.id ?? `call_${index}`),
      name: String(fn.name ?? ""),
      input: parseToolArguments(fn.arguments),
    };
  });

  const finishReason = String(choice.finish_reason ?? "");
  const stopReason =
    toolCalls.length > 0 || finishReason === "tool_calls"
      ? "tool_use"
      : finishReason === "length"
        ? "max_tokens"
        : "end_turn";

  const usage = (data.usage ?? {}) as Record<string, unknown>;
  const promptTokens = Number(usage.prompt_tokens ?? 0);
  const completionTokens = Number(usage.completion_tokens ?? 0);
  const tokensUsed =
    promptTokens + completionTokens > 0
      ? promptTokens + completionTokens
      : Number(usage.total_tokens ?? 0);

  return {
    stopReason,
    text: text.trim(),
    toolCalls,
    tokensUsed,
    model: options.model,
    provider: options.provider,
  };
}

/**
 * Any other OpenAI-compatible endpoint (vLLM, Ollama, LM Studio, ...).
 * Falls back to the NVIDIA endpoint and key so a single NIM key keeps working.
 */
export async function customOpenAiCompatibleComplete(
  request: LlmRequest,
  model: string
): Promise<LlmTurn> {
  const apiKey =
    process.env.OPENAI_COMPATIBLE_API_KEY ?? process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Missing OPENAI_COMPATIBLE_API_KEY (or NVIDIA_API_KEY). Set it in .env.local or pick another provider in Settings."
    );
  }

  const baseUrl = (
    process.env.OPENAI_COMPATIBLE_BASE_URL ??
    process.env.NVIDIA_BASE_URL ??
    "https://integrate.api.nvidia.com/v1"
  ).replace(/\/+$/, "");

  return completeOpenAiCompatible(request, {
    baseUrl,
    apiKey,
    provider: "openai-compatible",
    model,
    extraBody: findModel(model)?.extraBody,
  });
}
