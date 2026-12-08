import { getSettings, saveExperiment } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import type { ExperimentVariant } from "@/lib/types";
import { validateAllowedPlatforms } from "@/lib/upload-post";

const VALID_VARIANTS: ExperimentVariant[] = [
  "exploit",
  "explore_random",
  "outside_category",
];

export const createDraftTool: Tool = {
  name: "create_draft",
  description:
    "Create an Instagram/TikTok experiment draft with hook, caption, hashtags, image_prompt, UTM link, variant (exploit|explore_random|outside_category), lesson_used, and what_changed.",
  schema: {
    type: "object",
    properties: {
      signal_id: { type: "string", description: "Optional UUID of signal" },
      pattern_id: { type: "string", description: "Optional UUID of pattern" },
      variant: {
        type: "string",
        enum: ["exploit", "explore_random", "outside_category"],
      },
      angle_key: { type: "string", description: "Short snake_case angle identifier" },
      hypothesis: { type: "string" },
      hook: { type: "string" },
      caption: { type: "string" },
      hashtags: { type: "array", items: { type: "string" } },
      image_prompt: { type: "string" },
      image_url: { type: "string" },
      platforms: {
        type: "array",
        items: { type: "string", enum: ["instagram", "tiktok"] },
      },
      lesson_used: {
        type: "string",
        description: "Which prior lesson this draft builds on",
      },
      what_changed: {
        type: "string",
        description: "What specifically changed because of that lesson",
      },
      scheduled_for: {
        type: "string",
        description: "Optional ISO timestamp for when to publish once approved",
      },
    },
    required: [
      "variant",
      "angle_key",
      "hypothesis",
      "hook",
      "caption",
      "hashtags",
      "image_prompt",
      "platforms",
      "lesson_used",
      "what_changed",
    ],
  },
  async run(input) {
    try {
      const variant = String(input.variant ?? "exploit") as ExperimentVariant;
      if (!VALID_VARIANTS.includes(variant)) {
        return { ok: false, error: `Invalid variant: ${variant}` };
      }
      const platforms = validateAllowedPlatforms(input.platforms ?? ["instagram", "tiktok"]);
      const settings = await getSettings();
      const baseOffer =
        typeof settings.brand_profile?.offer_url === "string" &&
        settings.brand_profile.offer_url
          ? settings.brand_profile.offer_url
          : "https://example.com";

      const angleKey = String(input.angle_key ?? "general_angle")
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_");
      const utmTag = `${platforms[0]}_${Date.now().toString(36)}`;
      const sep = baseOffer.includes("?") ? "&" : "?";
      const utmUrl = `${baseOffer}${sep}utm_source=${platforms[0]}&utm_medium=organic&utm_campaign=${encodeURIComponent(
        angleKey
      )}&utm_content=${utmTag}`;

      const experiment = await saveExperiment({
        signal_id: input.signal_id ? String(input.signal_id) : null,
        pattern_id: input.pattern_id ? String(input.pattern_id) : null,
        variant,
        angle_key: angleKey,
        hypothesis: String(input.hypothesis ?? ""),
        draft_json: {
          hook: String(input.hook ?? ""),
          caption: String(input.caption ?? ""),
          hashtags: Array.isArray(input.hashtags) ? input.hashtags.map(String) : [],
          image_prompt: String(input.image_prompt ?? ""),
          image_url: input.image_url ? String(input.image_url) : undefined,
          platforms,
          lesson_used: String(input.lesson_used ?? ""),
          what_changed: String(input.what_changed ?? ""),
        },
        utm_url: utmUrl,
        status: "draft",
        upload_job_id: null,
        scheduled_for: input.scheduled_for ? String(input.scheduled_for) : null,
      });

      return { ok: true, data: experiment };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to create draft",
      };
    }
  },
};
