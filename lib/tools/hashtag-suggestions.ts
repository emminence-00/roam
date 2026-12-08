import { saveToolResult } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import {
  createUploadPostClient,
  getUploadPostProfile,
  validateAllowedPlatforms,
} from "@/lib/upload-post";

export const hashtagSuggestionsTool: Tool = {
  name: "hashtag_suggestions",
  description:
    "Fetch hashtag suggestions from Upload-Post for Instagram or TikTok in a given topic/niche. Stores output in tool_results.",
  schema: {
    type: "object",
    properties: {
      topic: { type: "string", description: "Topic or keyword to fetch hashtag suggestions for" },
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

    try {
      validateAllowedPlatforms([platform]);
      const client = createUploadPostClient();
      const user = getUploadPostProfile();

      // UploadPost getSuggestions supports platform: 'tiktok' for hashtags/keywords/trending
      const payload = await client.getSuggestions({
        user,
        platform: "tiktok",
        type: "hashtags",
        q: topic,
      });

      const saved = await saveToolResult("upload_post_hashtags", {
        topic,
        platform,
        response: payload,
      });
      return {
        ok: true,
        tool_result_id: saved.id,
        data: {
          tool_result_id: saved.id,
          topic,
          platform,
          hashtags: payload.hashtags ?? [],
          raw: payload,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Upload-Post hashtag lookup failed",
      };
    }
  },
};
