import { savePattern } from "@/lib/db";
import { generateStrictJson } from "@/lib/llm";
import type { Tool } from "@/lib/tools/types";

interface DecomposedPattern {
  niche: string;
  emotion: string;
  mechanic: string;
  format: string;
  why_it_works: string;
}

export const decomposeTrendTool: Tool = {
  name: "decompose_trend",
  description:
    "Decompose a viral post, topic, or outside-category trend into {emotion, mechanic, format, why_it_works} using strict JSON and save it to patterns.",
  schema: {
    type: "object",
    properties: {
      niche: { type: "string", description: "Niche or category this trend comes from" },
      trend_context: {
        type: "string",
        description: "Description, post title, or observations of the viral trend",
      },
      source_ids: {
        type: "array",
        items: { type: "string" },
        description: "Optional tool_results UUIDs backing this trend",
      },
    },
    required: ["niche", "trend_context"],
  },
  async run(input) {
    const niche = String(input.niche ?? "").trim();
    const trendContext = String(input.trend_context ?? "").trim();
    const sourceIds = Array.isArray(input.source_ids)
      ? input.source_ids.map(String)
      : [];

    if (!niche || !trendContext) {
      return { ok: false, error: "niche and trend_context are required" };
    }

    try {
      const { data, tokensUsed } = await generateStrictJson<DecomposedPattern>({
        system:
          "You are a creative growth analyst. Decompose short-form social trends for Instagram Reels and TikTok into a strict JSON object with keys: niche, emotion, mechanic, format, why_it_works.",
        userPrompt: `Niche: ${niche}\nTrend context:\n${trendContext}\n\nReturn JSON with exact keys: {"niche": string, "emotion": string, "mechanic": string, "format": string, "why_it_works": string}`,
      });

      const saved = await savePattern({
        niche: data.niche || niche,
        emotion: data.emotion,
        mechanic: data.mechanic,
        format: data.format,
        why_it_works: data.why_it_works,
        source_ids: sourceIds,
      });

      return {
        ok: true,
        tokensUsed,
        data: saved,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to decompose trend",
      };
    }
  },
};
