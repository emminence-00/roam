import type { LlmRequest, LlmTurn } from "../types";
import { findModel } from "../catalog";
import { completeOpenAiCompatible } from "./openai-compatible";

const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

export function getNvidiaBaseUrl(): string {
  return (process.env.NVIDIA_BASE_URL ?? DEFAULT_NVIDIA_BASE_URL).replace(/\/+$/, "");
}

export function getNvidiaApiKey(): string {
  const key = process.env.NVIDIA_API_KEY;
  if (!key) {
    throw new Error(
      "Missing NVIDIA_API_KEY. Add it to .env.local (get one at https://build.nvidia.com) or switch provider in Settings."
    );
  }
  return key;
}

/** Chat completion against the hosted NVIDIA NIM API. */
export async function nvidiaComplete(
  request: LlmRequest,
  model: string
): Promise<LlmTurn> {
  return completeOpenAiCompatible(request, {
    baseUrl: getNvidiaBaseUrl(),
    apiKey: getNvidiaApiKey(),
    provider: "nvidia",
    model,
    extraBody: findModel(model)?.extraBody,
  });
}
