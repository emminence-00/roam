import { saveToolResult } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";

export const generateImageTool: Tool = {
  name: "generate_image",
  description:
    "Generate a creative visual asset preview URL from an image prompt for an Instagram/TikTok draft and record it in tool_results.",
  schema: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "Visual prompt for the creative asset" },
      hook: { type: "string", description: "Short hook text to overlay on the preview card" },
    },
    required: ["prompt"],
  },
  async run(input) {
    const prompt = String(input.prompt ?? "").trim();
    const hook = String(input.hook ?? "").trim();
    if (!prompt) return { ok: false, error: "prompt is required" };

    const imageUrl = `/api/assets/preview?prompt=${encodeURIComponent(
      prompt.slice(0, 180)
    )}&hook=${encodeURIComponent(hook.slice(0, 90))}`;

    const saved = await saveToolResult("generate_image", {
      prompt,
      hook,
      image_url: imageUrl,
    });

    return {
      ok: true,
      tool_result_id: saved.id,
      data: { tool_result_id: saved.id, image_url: imageUrl, prompt },
    };
  },
};
