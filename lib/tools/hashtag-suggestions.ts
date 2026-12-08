import { saveToolResult } from "@/lib/db";
import { generateStrictJson } from "@/lib/llm";
import type { Tool } from "@/lib/tools/types";

interface HashtagPayload {
  hashtags: string[];
  rationale?: string;
}

function normalize(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = String(raw)
      .trim()
      .replace(/^#+/, "")
      .replace(/[^a-zA-Z0-9_]/g, "")
      .toLowerCase();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out.slice(0, 20);
}

/** Deterministic fallback when the JSON model is unavailable. */
function fallbackHashtags(topic: string, platform: string): string[] {
  const words = topic
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2);
  const base = topic.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "creator";
  const generic =
    platform === "instagram"
      ? ["reels", "explorepage", "creatorsofinstagram", "smallbusiness"]
      : ["tiktokmademebuyit", "learnontiktok", "fyp", "smallbusiness"];
  return normalize([base, ...words.map((word) => `${base}${word}`), ...generic]);
}

export const hashtagSuggestionsTool: Tool = {
  name: "hashtag_suggestions",
  description:
    "Generate hashtag suggestions for Instagram or TikTok in a given topic/niche using Roam's own model. Stores the output in tool_results.",
  schema: {
    type: "object",
    properties: {
      topic: {
        type: "string",
        description: "Topic or keyword to fetch hashtag suggestions for",
      },
      platform: {
        type: "string",
        enum: ["instagram", "tiktok"],
        description: "Target platform (instagram or tiktok)",
      },
    },
    required: ["topic"],
  },
  async run(input) {
    const topic = String(input.topic ?? "").trim();
    const platform = String(input.platform ?? "tiktok").toLowerCase();
    if (!topic) return { ok: false, error: "topic is required" };
    if (platform !== "instagram" && platform !== "tiktok") {
      return { ok: false, error: "platform must be instagram or tiktok" };
    }

    let hashtags: string[] = [];
    let rationale = "";
    let tokensUsed = 0;
    let source: "model" | "fallback" = "model";

    try {
      const generated = await generateStrictJson<HashtagPayload>({
        system:
          "You are a social media hashtag researcher. You return practical, currently-used hashtags that real creators in the niche add to posts. Never invent slurs, spam tags, or engagement-bait.",
        userPrompt: [
          `Platform: ${platform}`,
          `Topic / niche: ${topic}`,
          "Return 12-18 hashtags mixing broad reach tags with specific niche tags.",
          'Output JSON: {"hashtags": ["tag_without_hash", ...], "rationale": "one short sentence"}',
        ].join("\n"),
        maxTokens: 600,
      });
      hashtags = normalize(generated.data.hashtags);
      rationale = String(generated.data.rationale ?? "");
      tokensUsed = generated.tokensUsed;
    } catch {
      source = "fallback";
    }

    if (hashtags.length === 0) {
      hashtags = fallbackHashtags(topic, platform);
      source = "fallback";
    }

    try {
      const payload = { hashtags, rationale, platform, topic, source };
      const saved = await saveToolResult("hashtag_suggestions", payload);
      return {
        ok: true,
        tool_result_id: saved.id,
        tokensUsed,
        data: {
          tool_result_id: saved.id,
          topic,
          platform,
          hashtags,
          rationale,
          source,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error ? err.message : "Hashtag suggestion lookup failed",
      };
    }
  },
};
