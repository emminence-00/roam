import { NextResponse } from "next/server";
import {
  createCampaign,
  getAsset,
  getCampaign,
  getSettings,
  saveToolResult,
} from "@/lib/db";
import {
  analyzeAsset,
  extractSourceContextFromInstruction,
  generateCreatives,
} from "@/lib/creative/engine";
import { formatForPlatform, renderCreativeAd } from "@/lib/creative/render";
import { renderCreativeReel } from "@/lib/creative/video";
import type { CanvasEvent, CanvasMessage, CanvasStep } from "@/lib/canvas/types";
import type { SocialPlatform } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface PipelineRequest {
  campaign_id?: string;
  /** Free-form instruction from the user ("make it punchier for TikTok"). */
  instruction?: string;
  asset_id?: string | null;
  platforms?: string[];
  variants?: number;
}

function sseEvent(event: CanvasEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/** Turns a free-form instruction into a short, human-readable campaign name. */
function campaignNameFrom(instruction: string): string {
  const firstSentence = instruction.split(/[.\n!?]/)[0]?.trim() ?? "";
  const cleaned = firstSentence.replace(/\s+/g, " ");
  if (!cleaned) return "New product";
  return cleaned.length > 42 ? `${cleaned.slice(0, 41).trimEnd()}…` : cleaned;
}

/**
 * Chooses where the ad should run.
 *
 * The user does not pick platforms: photos go to Instagram and TikTok,
 * footage also goes to YouTube because YouTube only accepts video.
 */
function choosePlatforms(assetKind: "image" | "video" | null): SocialPlatform[] {
  if (assetKind === "video") return ["instagram", "tiktok", "youtube"];
  return ["instagram", "tiktok"];
}

/**
 * The agent's product pipeline, streamed.
 *
 * The user drops a product photo (or asks for a new campaign) and Roam walks
 * through the real work: read the brief, look at the media, write the copy,
 * render the ad image, then stop and wait for a human to approve publishing.
 *
 * Every step emits an event as it happens, so the UI can narrate the work
 * instead of showing a spinner.
 */
export async function POST(req: Request) {
  let body: PipelineRequest;
  try {
    body = (await req.json()) as PipelineRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const messageId = crypto.randomUUID();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: CanvasEvent) => {
        controller.enqueue(encoder.encode(sseEvent(event)));
      };

      const steps: CanvasStep[] = [];
      const pushStep = (
        id: string,
        label: string,
        detail: string,
        status: CanvasStep["status"]
      ) => {
        const existing = steps.find((s) => s.id === id);
        const next: CanvasStep = { id, label, detail, status };
        if (existing) {
          Object.assign(existing, next);
        } else {
          steps.push(next);
        }
        send({ type: "step", messageId, step: next });
      };

      const message: CanvasMessage = {
        id: messageId,
        role: "agent",
        createdAt: new Date().toISOString(),
        blocks: [],
      };
      send({ type: "message", message });

      const fail = (messageText: string) => {
        pushStep("pipeline", "Pipeline", messageText, "error");
        send({
          type: "block",
          messageId,
          block: { kind: "error", message: messageText },
        });
        send({ type: "error", message: messageText });
        controller.close();
      };

      try {
        /* ------------------------------------------------------ 1. the brief */
        pushStep(
          "brief",
          "Read the brief",
          "Collecting product, offer and audience",
          "running"
        );

        const settings = await getSettings();
        const sourceContext = await extractSourceContextFromInstruction(
          body.instruction
        );
        const enrichedInstruction = [
          body.instruction?.trim(),
          sourceContext
            ? `Extracted reference from ${sourceContext.url} (${sourceContext.title}): ${sourceContext.summary.slice(0, 1200)}`
            : null,
        ]
          .filter(Boolean)
          .join("\n\n");

        let campaign = body.campaign_id
          ? await getCampaign(body.campaign_id)
          : null;

        if (!campaign) {
          const productName =
            sourceContext?.title ||
            body.instruction?.trim() ||
            settings.brand_profile?.name ||
            "New product";
          campaign = await createCampaign({
            name: campaignNameFrom(
              sourceContext?.title || body.instruction || productName
            ),
            product_name: productName,
            product_url: sourceContext?.url ?? settings.brand_profile?.offer_url ?? null,
            audience: settings.brand_profile?.audience ?? null,
            brand_voice: settings.brand_profile?.voice ?? null,
            notes: enrichedInstruction || null,
          });
        }

        const asset = body.asset_id ? await getAsset(body.asset_id) : null;

        // The client keeps working on this product for follow-up requests.
        send({ type: "campaign", campaign });

        pushStep(
          "brief",
          "Read the brief",
          `${campaign.product_name}${campaign.offer ? ` · ${campaign.offer}` : ""}`,
          "done"
        );

        /* --------------------------------------------------- 2. look at media */
        pushStep(
          "vision",
          "Look at the media",
          asset
            ? "Reading the product shot with the vision model"
            : "No media attached, writing from the brief alone",
          "running"
        );

        const vision = await analyzeAsset(asset);
        if (vision) {
          pushStep(
            "vision",
            "Look at the media",
            `${vision.product_summary.slice(0, 120)}`,
            "done"
          );
          send({
            type: "block",
            messageId,
            block: { kind: "vision", notes: vision },
          });
        } else {
          pushStep(
            "vision",
            "Look at the media",
            asset
              ? "No vision analysis available for this file"
              : "Skipped, no media attached",
            "skipped"
          );
        }

        /* ------------------------------------------------------ 3. write copy */
        pushStep(
          "copy",
          "Write the ads",
          "Generating platform-native hooks and captions",
          "running"
        );

        const wantsReelVideo =
          /\b(reel|video|short|shorts|tiktok|mp4)\b/i.test(
            body.instruction ?? ""
          );
        const platforms =
          asset?.kind === "video" || wantsReelVideo
            ? (["instagram", "tiktok", "youtube"] as SocialPlatform[])
            : choosePlatforms(asset?.kind ?? null);
        const variants = 2;

        const { creatives, tokensUsed } = await generateCreatives({
          campaign,
          asset,
          platforms,
          variantsPerPlatform: variants,
          extraNotes: enrichedInstruction || body.instruction,
          vision,
          lockedStyle: vision?.suggested_style,
        });

        pushStep(
          "copy",
          "Write the ads",
          `${creatives.length} creatives across ${platforms.length} platforms`,
          "done"
        );

        for (const creative of creatives) {
          send({
            type: "block",
            messageId,
            block: { kind: "creative", creative, campaign },
          });
        }

        /* ----------------------------------------------------- 4. render ads */
        pushStep(
          "render",
          "Render the ad image",
          "Compositing the product photo with hook and CTA",
          "running"
        );

        let rendered = 0;
        const renderErrors: string[] = [];
        for (const creative of creatives) {
          try {
            const productAsset =
              asset ?? (creative.asset_id ? await getAsset(creative.asset_id) : null);

            let updated = await renderCreativeAd(
              creative,
              campaign,
              productAsset,
              formatForPlatform(creative.platform),
              vision?.suggested_style
            );

            // Auto-produce an MP4 reel for YouTube Shorts or when the user asked for a video/reel.
            if (
              creative.platform === "youtube" ||
              (wantsReelVideo && creative.variant === 1)
            ) {
              try {
                const reel = await renderCreativeReel(
                  updated,
                  campaign,
                  productAsset,
                  {
                    format:
                      creative.platform === "youtube" ? "landscape" : "story",
                    style: vision?.suggested_style,
                  }
                );
                updated = reel.creative;
              } catch {
                // Video synthesis is additive; keep the rendered image usable.
              }
            }

            send({
              type: "block",
              messageId,
              block: { kind: "creative", creative: updated, campaign },
            });
            rendered += 1;
          } catch (err) {
            // A render failure should not sink the whole batch: the copy is
            // still usable and can be rendered again from the canvas.
            renderErrors.push(
              err instanceof Error ? err.message : "Unknown render error"
            );
          }
        }

        pushStep(
          "render",
          "Render the ad image",
          rendered > 0
            ? `${rendered} ad images ready to review`
            : renderErrors[0]
              ? `Could not render: ${renderErrors[0]}`
              : "Could not render images, you can retry from the card",
          rendered > 0 ? "done" : "error"
        );

        /* --------------------------------------------------- 5. human gate */
        pushStep(
          "publish",
          "Publish",
          "Waiting for your approval before anything goes live",
          "pending"
        );

        await saveToolResult("canvas_pipeline", {
          campaign_id: campaign.id,
          asset_id: asset?.id ?? null,
          platforms,
          variants,
          creative_ids: creatives.map((c) => c.id),
          tokens_used: tokensUsed,
        });

        send({ type: "done", messageId });
        controller.close();
      } catch (err) {
        fail(
          err instanceof Error
            ? err.message
            : "The pipeline failed. Check that an LLM provider is configured in Settings."
        );
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
