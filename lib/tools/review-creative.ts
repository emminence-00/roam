import { previewPngDataUrl } from "@/lib/assets/preview";
import { getExperiment, saveToolResult } from "@/lib/db";
import { analyzeImage } from "@/lib/llm";
import type { Tool } from "@/lib/tools/types";

interface CreativeReview {
  score: number;
  hook_clarity: string;
  brand_fit: string;
  visual_quality: string;
  platform_fit: string;
  issues: string[];
  fixes: string[];
  verdict: string;
}

const REVIEW_SYSTEM = [
  "You are a creative director reviewing a short-form social creative (Instagram Reels / TikTok).",
  "You look at the image itself and judge it honestly. Never invent metrics.",
  "Return a single JSON object with keys:",
  "score (number 0-10), hook_clarity (string), brand_fit (string), visual_quality (string),",
  "platform_fit (string), issues (array of strings), fixes (array of strings), verdict (string).",
].join(" ");

export const reviewCreativeTool: Tool = {
  name: "review_creative",
  description:
    "Send a draft's visual to the configured vision model and return structured creative QA: score, hook clarity, brand fit, visual quality, platform fit, issues and concrete fixes. Accepts an experiment_id or the draft fields directly.",
  schema: {
    type: "object",
    properties: {
      experiment_id: {
        type: "string",
        description: "UUID of the draft experiment to review",
      },
      image_url: {
        type: "string",
        description: "Optional https URL of the creative to review",
      },
      hook: { type: "string", description: "Hook text shown on the creative" },
      caption: { type: "string", description: "Caption text for context" },
      image_prompt: {
        type: "string",
        description: "Visual prompt used to build the creative",
      },
      platforms: {
        type: "array",
        items: { type: "string", enum: ["instagram", "tiktok"] },
        description: "Platforms the creative is intended for",
      },
    },
  },
  async run(input) {
    try {
      let hook = String(input.hook ?? "").trim();
      let caption = String(input.caption ?? "").trim();
      let imagePrompt = String(input.image_prompt ?? "").trim();
      let imageUrl = String(input.image_url ?? "").trim();
      const platforms = Array.isArray(input.platforms)
        ? input.platforms.map(String)
        : [];

      const experimentId = String(input.experiment_id ?? "").trim();
      if (experimentId) {
        const experiment = await getExperiment(experimentId);
        if (!experiment) {
          return { ok: false, error: `Experiment not found: ${experimentId}` };
        }
        hook = hook || experiment.draft_json.hook || "";
        caption = caption || experiment.draft_json.caption || "";
        imagePrompt = imagePrompt || experiment.draft_json.image_prompt || "";
        imageUrl = imageUrl || experiment.draft_json.image_url || "";
        if (!platforms.length && experiment.draft_json.platforms) {
          platforms.push(...experiment.draft_json.platforms);
        }
      }

      if (!hook && !imagePrompt && !imageUrl) {
        return {
          ok: false,
          error:
            "Nothing to review. Pass experiment_id, or hook/image_prompt/image_url.",
        };
      }

      const visionInput = /^https?:\/\//i.test(imageUrl)
        ? imageUrl
        : await previewPngDataUrl(imagePrompt || caption, hook);

      if (!visionInput) {
        return {
          ok: false,
          error:
            "Could not build an image to review. Pass an https image_url or use generate_image first.",
        };
      }

      const { data, tokensUsed, model } = await analyzeImage<CreativeReview>({
        imageUrl: visionInput,
        system: REVIEW_SYSTEM,
        userPrompt: [
          `Hook: ${hook || "(none)"}`,
          `Caption: ${caption || "(none)"}`,
          `Visual brief: ${imagePrompt || "(none)"}`,
          `Platforms: ${platforms.length ? platforms.join(", ") : "instagram, tiktok"}`,
          "",
          'Return JSON like {"score": 7, "hook_clarity": "...", "brand_fit": "...", "visual_quality": "...", "platform_fit": "...", "issues": ["..."], "fixes": ["..."], "verdict": "..."}',
        ].join("\n"),
      });

      const saved = await saveToolResult("review_creative", {
        experiment_id: experimentId || null,
        hook,
        image_prompt: imagePrompt,
        model,
        review: data,
      });

      return {
        ok: true,
        tokensUsed,
        tool_result_id: saved.id,
        data: { ...data, model, tool_result_id: saved.id },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Creative review failed",
      };
    }
  },
};
