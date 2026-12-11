import { NextResponse } from "next/server";
import {
  createCampaign,
  getAsset,
  getCampaign,
  getSettings,
  saveToolResult,
  updateCampaign,
} from "@/lib/db";
import {
  analyzeAsset,
  extractSourceContextFromInstruction,
  generateCreatives,
} from "@/lib/creative/engine";
import { brandBrief } from "@/lib/creative/brand";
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
  asset_ids?: string[];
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

function productNameAnswerFrom(instruction: string): string | null {
  const answer = instruction.match(
    /(?:^|\n)[ \t]*What is the product or brand name\?[ \t]*(.*)/i
  )?.[1]?.trim();
  return answer || null;
}

function isQuestionnaireResponse(instruction: string): boolean {
  return /(?:^|\n)\s*(?:What is the product or brand name|Who is the target audience|What is the main offer or campaign goal|Which platforms should we target)\?/im.test(
    instruction
  );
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

        const assetIds = body.asset_ids?.length
          ? body.asset_ids
          : body.asset_id
            ? [body.asset_id]
            : [];
        const assets = (
          await Promise.all(assetIds.map((id) => getAsset(id)))
        ).filter((a): a is NonNullable<typeof a> => a !== null);
        const asset = assets[0] ?? null;
        const hasInstruction = Boolean(body.instruction?.trim());

        let campaign = body.campaign_id
          ? await getCampaign(body.campaign_id)
          : null;

        // If the user dropped media with no text, look at the media first,
        // ask follow-up questions, and wait for their reply before generating ads.
        if (!campaign && asset && !hasInstruction) {
          pushStep(
            "vision",
            "Look at the media",
            "Reading the uploaded media with the vision model",
            "running"
          );
          const visionResults = (
            await Promise.all(assets.map((a) => analyzeAsset(a)))
          ).filter((v): v is NonNullable<typeof v> => v !== null);
          const vision = visionResults[0] ?? null;
          const combinedSummary = visionResults
            .map((v, i) =>
              visionResults.length > 1
                ? `Media ${i + 1}: ${v.product_summary}`
                : v.product_summary
            )
            .join(" ");
          if (vision) {
            pushStep(
              "vision",
              "Look at the media",
              `${combinedSummary.slice(0, 120)}`,
              "done"
            );
            for (const v of visionResults) {
              send({
                type: "block",
                messageId,
                block: { kind: "vision", notes: v },
              });
            }
          } else {
            pushStep(
              "vision",
              "Look at the media",
              "No vision analysis available for this file",
              "skipped"
            );
          }

          const draftName = vision?.product_summary
            ? campaignNameFrom(vision.product_summary)
            : "New product";
          campaign = await createCampaign({
            name: draftName,
            product_name: draftName,
            product_url: null,
            audience: null,
            brand_voice: null,
            notes: vision?.product_summary ?? null,
          });
          send({ type: "campaign", campaign });

          pushStep(
            "brief",
            "Read the brief",
            "Waiting for product details and target audience",
            "done"
          );

          send({
            type: "block",
            messageId,
            block: {
              kind: "questions",
              intro: combinedSummary
                ? `I looked at your upload (${combinedSummary}). Help me tailor the campaign before I write the ads:`
                : "I received your upload. Help me tailor the campaign before I write the ads:",
              questions: [
                {
                  id: "product",
                  prompt: "What is the product or brand name?",
                  options: [],
                  allowCustom: true,
                  customPlaceholder: "e.g. Aura Skincare, Acme Coffee...",
                },
                {
                  id: "audience",
                  prompt: "Who is the target audience? (Select all that apply)",
                  multiSelect: true,
                  options: [
                    "Gen Z / Young Adults",
                    "Busy Professionals",
                    "Parents & Families",
                    "Fitness & Wellness",
                    "Small Business Owners",
                  ],
                  allowCustom: true,
                  customPlaceholder: "Or describe your ideal customer...",
                },
                {
                  id: "goal",
                  prompt: "What is the main offer or campaign goal?",
                  multiSelect: true,
                  options: [
                    "Drive Sales / Conversions",
                    "Limited-Time Discount",
                    "Product Launch",
                    "Brand Awareness",
                    "Free Trial / Signups",
                  ],
                  allowCustom: true,
                  customPlaceholder: "Or type your offer / hook...",
                },
                {
                  id: "platforms",
                  prompt: "Which platforms should we target?",
                  multiSelect: true,
                  options: ["Instagram", "TikTok", "YouTube Shorts"],
                  allowCustom: false,
                },
              ],
            },
          });
          send({ type: "done", messageId });
          controller.close();
          return;
        }

        if (!campaign) {
          const productName =
            sourceContext?.title ||
            body.instruction?.trim() ||
            "New product";
          campaign = await createCampaign({
            name: campaignNameFrom(
              sourceContext?.title || body.instruction || productName
            ),
            product_name: productName,
            product_url: sourceContext?.url ?? null,
            audience: null,
            brand_voice: null,
            notes: enrichedInstruction || null,
          });
        } else if (hasInstruction && enrichedInstruction) {
          const updatedNotes = [campaign.notes, enrichedInstruction]
            .filter(Boolean)
            .join("\n\n");
          const shouldRename =
            campaign.product_name === "New product" ||
            campaign.product_name.endsWith("…");
          const productNameAnswer = productNameAnswerFrom(
            [campaign.notes, body.instruction].filter(Boolean).join("\n")
          );
          const updatedName = productNameAnswer
            ? campaignNameFrom(productNameAnswer)
            : shouldRename && !isQuestionnaireResponse(body.instruction!)
              ? campaignNameFrom(body.instruction!)
              : campaign.product_name;
          campaign =
            (await updateCampaign(campaign.id, {
              name: updatedName,
              product_name: updatedName,
              notes: updatedNotes,
            })) ?? campaign;
        }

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
          brandContext: brandBrief(settings.brand_profile),
          brand: settings.brand_profile,
        });

        const scored = creatives
          .map((creative) => creative.payload.preflight)
          .filter((report): report is NonNullable<typeof report> => Boolean(report));
        const bestScore = scored.length
          ? Math.max(...scored.map((report) => report.total))
          : null;
        const flagged = scored.filter((report) => report.grade === "D").length;

        pushStep(
          "copy",
          "Write the ads",
          [
            `${creatives.length} creatives across ${platforms.length} platforms`,
            bestScore !== null ? `best preflight ${bestScore}/10` : null,
            flagged > 0 ? `${flagged} need a fix` : null,
          ]
            .filter(Boolean)
            .join(" · "),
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
          "Render the ads",
          "Compositing the product photo into PNG ads and MP4 reels",
          "running"
        );

        let rendered = 0;
        let reels = 0;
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

            send({
              type: "block",
              messageId,
              block: { kind: "creative", creative: updated, campaign },
            });
            rendered += 1;
            pushStep(
              "render",
              "Render the ads",
              `${rendered} image${rendered === 1 ? "" : "s"} ready; rendering reel`,
              "running"
            );

            // Organic-first: every ad also ships as an MP4 reel. Instagram and
            // TikTok get a 9:16 cut, YouTube gets a 16:9 Short. Video is
            // additive, so a failed encode still leaves the image usable.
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
              reels += 1;
              send({
                type: "block",
                messageId,
                block: { kind: "creative", creative: updated, campaign },
              });
            } catch {
              // Keep the rendered image usable if ffmpeg is unavailable.
            }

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
          "Render the ads",
          rendered > 0
            ? `${rendered} image${rendered === 1 ? "" : "s"} and ${reels} reel${reels === 1 ? "" : "s"} ready to review`
            : renderErrors[0]
              ? `Could not render: ${renderErrors[0]}`
              : "Could not render the ads, you can retry from the card",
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
