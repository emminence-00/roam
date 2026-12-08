import Anthropic from "@anthropic-ai/sdk";
import type {
  LlmMessage,
  LlmRequest,
  LlmTurn,
  ToolUseCall,
} from "../types";

let cachedClient: Anthropic | null = null;

export function getAnthropic(): Anthropic {
  if (cachedClient) return cachedClient;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Missing ANTHROPIC_API_KEY. Add it to .env.local or switch provider in Settings."
    );
  }
  cachedClient = new Anthropic({ apiKey });
  return cachedClient;
}

function dataUrlToBlock(url: string): Anthropic.ImageBlockParam | null {
  const match = url.match(/^data:([^;,]+);base64,(.+)$/);
  if (!match?.[2]) return null;
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: match[1] as Anthropic.Base64ImageSource["media_type"],
      data: match[2],
    },
  };
}

function toImageBlock(url: string): Anthropic.ImageBlockParam | null {
  if (url.startsWith("data:")) return dataUrlToBlock(url);
  if (/^https?:\/\//i.test(url)) {
    return { type: "image", source: { type: "url", url } };
  }
  return null;
}

/** Convert provider-neutral messages into Anthropic message params. */
export function toAnthropicMessages(
  messages: LlmMessage[]
): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];

  for (const message of messages) {
    if (message.role === "user") {
      const content: Anthropic.ContentBlockParam[] = [];
      if (message.content) content.push({ type: "text", text: message.content });
      for (const url of message.images ?? []) {
        const block = toImageBlock(url);
        if (block) content.push(block);
      }
      out.push({ role: "user", content });
      continue;
    }

    if (message.role === "assistant") {
      const content: Anthropic.ContentBlockParam[] = [];
      if (message.content) content.push({ type: "text", text: message.content });
      for (const call of message.toolCalls ?? []) {
        content.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: call.input,
        });
      }
      out.push({ role: "assistant", content });
      continue;
    }

    const block: Anthropic.ToolResultBlockParam = {
      type: "tool_result",
      tool_use_id: message.toolCallId ?? "",
      content: message.content,
    };

    const last = out[out.length - 1];
    if (
      last?.role === "user" &&
      Array.isArray(last.content) &&
      last.content.length > 0 &&
      last.content.every((b) => b.type === "tool_result")
    ) {
      (last.content as Anthropic.ToolResultBlockParam[]).push(block);
    } else {
      out.push({ role: "user", content: [block] });
    }
  }

  return out;
}

/** Chat completion against the Anthropic Messages API. */
export async function anthropicComplete(
  request: LlmRequest,
  model: string
): Promise<LlmTurn> {
  const client = getAnthropic();

  const res = await client.messages.create({
    model,
    max_tokens: request.maxTokens ?? 1800,
    system: request.system,
    messages: toAnthropicMessages(request.messages),
    ...(request.tools?.length
      ? {
          tools: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.schema as unknown as Anthropic.Tool["input_schema"],
          })),
        }
      : {}),
  });

  const textParts: string[] = [];
  const toolCalls: ToolUseCall[] = [];

  for (const block of res.content) {
    if (block.type === "text") {
      textParts.push(block.text);
    } else if (block.type === "tool_use") {
      toolCalls.push({
        id: block.id,
        name: block.name,
        input: (block.input ?? {}) as Record<string, unknown>,
      });
    }
  }

  return {
    stopReason: res.stop_reason === "tool_use" ? "tool_use" : "end_turn",
    text: textParts.join("\n").trim(),
    toolCalls,
    tokensUsed: (res.usage?.input_tokens ?? 0) + (res.usage?.output_tokens ?? 0),
    model,
    provider: "anthropic",
  };
}
