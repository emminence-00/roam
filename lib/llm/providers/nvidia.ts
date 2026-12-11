import type { LlmRequest, LlmTurn } from "../types";
import { findModel } from "../catalog";
import {
  LlmHttpError,
  completeOpenAiCompatible,
  customOpenAiCompatibleComplete,
} from "./openai-compatible";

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

/**
 * NVIDIA accepts `nvapi-...` keys, but the API catalog UI also hands out the
 * bare UUID. Try the key as given first, then with the prefix added.
 */
export function nvidiaKeyCandidates(key: string): string[] {
  const trimmed = key.trim();
  if (!trimmed) return [];
  if (trimmed.toLowerCase().startsWith("nvapi-")) return [trimmed];
  return [trimmed, `nvapi-${trimmed}`];
}

const AUTH_HELP =
  "Check the key at https://build.nvidia.com (API Keys). Personal organizations also need " +
  '"Public API Endpoints" enabled under Access, otherwise hosted inference returns 401/403.';

/** Chat completion against the hosted NVIDIA NIM API. */
export async function nvidiaComplete(
  request: LlmRequest,
  model: string
): Promise<LlmTurn> {
  const candidates = nvidiaKeyCandidates(getNvidiaApiKey());
  let lastError: unknown;

  for (let index = 0; index < candidates.length; index += 1) {
    const apiKey = candidates[index];
    const isLast = index === candidates.length - 1;

    try {
      return await completeOpenAiCompatible(request, {
        baseUrl: getNvidiaBaseUrl(),
        apiKey,
        provider: "nvidia",
        model,
        extraBody: findModel(model)?.extraBody,
      });
    } catch (err) {
      lastError = err;
      const authError =
        err instanceof LlmHttpError && (err.status === 401 || err.status === 403);

      if (authError && !isLast) continue;

      if (authError && candidates.length > 1) {
        throw new LlmHttpError(
          `NVIDIA authentication failed for ${model} (tried the raw key and the nvapi- prefixed key). ${AUTH_HELP}`,
          err.status
        );
      }

      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`NVIDIA request to ${model} failed. ${AUTH_HELP}`);
}

/** OpenAI-compatible endpoint backed by an NVIDIA key (custom base URL). */
export async function nvidiaCompatibleComplete(
  request: LlmRequest,
  model: string
): Promise<LlmTurn> {
  const key = process.env.OPENAI_COMPATIBLE_API_KEY ?? process.env.NVIDIA_API_KEY;
  const baseUrl = (
    process.env.OPENAI_COMPATIBLE_BASE_URL ??
    process.env.NVIDIA_BASE_URL ??
    DEFAULT_NVIDIA_BASE_URL
  ).replace(/\/+$/, "");

  if (!key) {
    return customOpenAiCompatibleComplete(request, model);
  }

  if (!baseUrl.includes("nvidia.com")) {
    return customOpenAiCompatibleComplete(request, model);
  }

  const candidates = nvidiaKeyCandidates(key);
  let lastError: unknown;

  for (let index = 0; index < candidates.length; index += 1) {
    const isLast = index === candidates.length - 1;
    try {
      return await completeOpenAiCompatible(request, {
        baseUrl,
        apiKey: candidates[index],
        provider: "openai-compatible",
        model,
        extraBody: findModel(model)?.extraBody,
      });
    } catch (err) {
      lastError = err;
      const authError =
        err instanceof LlmHttpError && (err.status === 401 || err.status === 403);
      if (authError && !isLast) continue;
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Request failed");
}
