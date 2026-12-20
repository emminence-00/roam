import type { LlmMessage, LlmRequest, LlmTurn } from "../types";
import { LlmHttpError } from "./openai-compatible";

const GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
}

function getGeminiApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error(
      "Missing GEMINI_API_KEY. Add it to .env.local or switch provider in Settings."
    );
  }
  return key;
}

function toGeminiParts(message: LlmMessage) {
  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];

  if (message.content) parts.push({ text: message.content });

  for (const image of message.images ?? []) {
    const match = image.match(/^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match?.[1] || !match[2]) {
      throw new Error(
        "Gemini image input requires a base64 data URL; NVIDIA vision fallback will be tried if configured."
      );
    }
    parts.push({
      inlineData: { mimeType: match[1], data: match[2].replace(/\s/g, "") },
    });
  }

  return parts;
}

function toGeminiContents(messages: LlmMessage[]) {
  return messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: toGeminiParts(message),
  }));
}

/** Chat completion against Google's Gemini generateContent API. */
export async function geminiComplete(
  request: LlmRequest,
  model: string
): Promise<LlmTurn> {
  const apiKey = getGeminiApiKey();
  const response = await fetch(
    `${GEMINI_API_BASE_URL}/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        ...(request.system
          ? { systemInstruction: { parts: [{ text: request.system }] } }
          : {}),
        contents: toGeminiContents(request.messages),
        generationConfig: {
          maxOutputTokens: request.maxTokens ?? 1800,
          ...(request.temperature !== undefined
            ? { temperature: request.temperature }
            : {}),
          ...(request.jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      }),
      signal: AbortSignal.timeout(60_000),
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();
    const safeBody = errorBody.replaceAll(apiKey, "[redacted]").slice(0, 600);
    throw new LlmHttpError(
      `Gemini request failed (${response.status}): ${safeBody || response.statusText}`,
      response.status
    );
  }

  const result = (await response.json()) as GeminiResponse;
  const candidate = result.candidates?.[0];
  const text = candidate?.content?.parts
    ?.filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .filter(Boolean)
    .join("\n")
    .trim();

  if (!text) {
    const reason =
      result.promptFeedback?.blockReason ?? candidate?.finishReason ?? "no candidate";
    throw new Error(`Gemini returned no text (${reason}).`);
  }

  return {
    stopReason: candidate?.finishReason === "MAX_TOKENS" ? "max_tokens" : "end_turn",
    text,
    tokensUsed:
      (result.usageMetadata?.promptTokenCount ?? 0) +
      (result.usageMetadata?.candidatesTokenCount ?? 0),
    model,
    provider: "gemini",
  };
}
