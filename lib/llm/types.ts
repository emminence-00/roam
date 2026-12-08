import type { LlmProviderId } from "@/lib/types";

export type { LlmProviderId };

export type LlmRole = "user" | "assistant";

/** Provider-neutral message used by the LLM layer. */
export interface LlmMessage {
  role: LlmRole;
  content: string;
  /** Image URLs (https or data URLs) attached to a user message. */
  images?: string[];
}

export type LlmStopReason = "end_turn" | "max_tokens" | "error";

export interface LlmTurn {
  stopReason: LlmStopReason | null;
  text: string;
  tokensUsed: number;
  model: string;
  provider: LlmProviderId;
}

export interface LlmRequest {
  system: string;
  messages: LlmMessage[];
  maxTokens?: number;
  temperature?: number;
  /** Ask the provider for JSON-only output when it supports it. */
  jsonMode?: boolean;
  /**
   * Extra provider-specific body fields. Merged over the model's own
   * `extraBody` from the catalog, so callers can override it per request.
   */
  extraBody?: Record<string, unknown>;
}
