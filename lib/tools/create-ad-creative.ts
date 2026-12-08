import { getAsset, getCampaign, listCampaigns, listCreatives } from "@/lib/db";
import { generateCreatives } from "@/lib/creative/engine";
import { saveToolResult } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import type { SocialPlatform } from "@/lib/types";

export const createAdCreativeTool: Tool = {
  name: "create_ad_creative",
  description:
    "Generate organic ad creatives for a product campaign. Reads the uploaded product media with the vision model and writes platform-native copy (hook, caption, script, hashtags, YouTube title/description). Returns the created creatives.",
  schema: {
    type: "object",
    properties: {
      campaign_id: { type: "string", description: "Campaign id (product being advertised)" },
      asset_id: {
        type: "string",
        description: "Uploaded product photo/video to build the ad from",
      },
      platforms: {
        type: "array",
        items: { type: "string", enum: ["instagram", "tiktok", "youtube"] },
        description: "Platforms to write for",
      },
      variants: {
        type: "number",
        description: "Variants per platform (1-4, default 2)",
      },
      notes: {
        type: "string",
        description: "Extra direction, e.g. 'focus on the price drop'",
      },
    },
    required: ["campaign_id"],
  },
  async run(input) {
    const campaignId = String(input.campaign_id ?? "").trim();
    if (!campaignId) return { ok: false, error: "campaign_id is required" };

    try {
      const campaign = await getCampaign(campaignId);
      if (!campaign) {
        const campaigns = await listCampaigns(10);
        return {
          ok: false,
          error: `Campaign ${campaignId} not found. Available campaigns: ${
            campaigns.map((c) => `${c.id} (${c.name})`).join(", ") || "none"
          }. Create one from the Studio tab first.`,
        };
      }

      const assetId = input.asset_id ? String(input.asset_id).trim() : "";
      const asset = assetId ? await getAsset(assetId) : null;
      if (assetId && !asset) {
        return { ok: false, error: `Asset ${assetId} not found.` };
      }

      const platforms = (
        Array.isArray(input.platforms) && input.platforms.length
          ? input.platforms
          : ["instagram", "tiktok"]
      ) as SocialPlatform[];
      const variants = Math.min(
        4,
        Math.max(1, Math.round(Number(input.variants ?? 2) || 2))
      );

      const { creatives, vision, tokensUsed } = await generateCreatives({
        campaign,
        asset,
        platforms,
        variantsPerPlatform: variants,
        extraNotes: input.notes ? String(input.notes) : undefined,
      });

      const saved = await saveToolResult("create_ad_creative", {
        campaign_id: campaign.id,
        asset_id: asset?.id ?? null,
        platforms,
        variants,
        creative_ids: creatives.map((c) => c.id),
      });

      const existing = await listCreatives(campaign.id);

      return {
        ok: true,
        tool_result_id: saved.id,
        tokensUsed,
        data: {
          tool_result_id: saved.id,
          campaign: { id: campaign.id, name: campaign.name },
          vision_analysis: vision,
          creatives: creatives.map((c) => ({
            id: c.id,
            platform: c.platform,
            variant: c.variant,
            hook: c.payload.hook,
            caption: c.payload.caption,
          })),
          total_creatives_for_campaign: existing.length,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Creative generation failed",
      };
    }
  },
};
