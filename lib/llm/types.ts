import type { LlmProviderId } from "@/lib/types";

export type { LlmProviderId };

export interface LlmToolSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  schema: LlmToolSchema;
}

export interface ToolUseCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export type LlmRole = "user" | "assistant" | "tool";

/** Provider-neutral message used by the agent loop. */
export interface LlmMessage {
  role: LlmRole;
  content: string;
  /** Image URLs (https or data URLs) attached to a user message. */
  images?: string[];
  /** Tool calls emitted by the assistant (assistant messages only). */
  toolCalls?: ToolUseCall[];
  /** Correlation id of the tool call this result answers (tool messages only). */
  toolCallId?: string;
  /** Name of the tool that produced this result (tool messages only). */
  toolName?: string;
}

export type LlmStopReason = "tool_use" | "end_turn" | "max_tokens" | "error";

export interface LlmTurn {
  stopReason: LlmStopReason | null;
  text: string;
  toolCalls: ToolUseCall[];
  tokensUsed: number;
  model: string;
  provider: LlmProviderId;
}

export interface LlmRequest {
  system: string;
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  /** Ask the provider for JSON-only output when it supports it. */
  jsonMode?: boolean;
}
