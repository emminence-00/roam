import { NextResponse } from "next/server";
import {
  createCampaign,
  getAsset,
  getCampaign,
  getSettings,
  saveToolResult,
  updateCampaign,
  updateCreative,
} from "@/lib/db";
import {
  analyzeAssets,
  extractSourceContextFromInstruction,
  generateCreatives,
  inspectRenderedCreativeVideo,
  reviewCreativeBatch,
} from "@/lib/creative/engine";
import { brandBrief } from "@/lib/creative/brand";
import { researchMarketLandscape, researchTrendSignals } from "@/lib/intelligence/trends";
import { generateProductMotionClip } from "@/lib/creative/generative-video";
import { formatForPlatform, renderCreativeAd } from "@/lib/creative/render";
import { renderCreativeReel } from "@/lib/creative/video";
import { generateStrictJson } from "@/lib/llm";
import type { CanvasBlock, CanvasEvent, CanvasMessage, CanvasStep } from "@/lib/canvas/types";
import type { Asset, Creative, SocialPlatform } from "@/lib/types";
import type { VisionNotes } from "@/lib/creative/engine";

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

type RequestIntent =
  | { intent: "conversation"; reply: string }
  | { intent: "production" };

async function decideRequestIntent(
  instruction: string,
  hasCampaign: boolean
): Promise<RequestIntent> {
  const result = await generateStrictJson<unknown>({
    system: [
      "You are the decision-making assistant inside Roam, an AI social-ad workspace.",
      "Classify the user's latest message as either conversation or production.",
      "Choose production only when the user clearly asks to create, revise, render, or plan marketing content.",
      "Greetings, thanks, opinions, complaints, and questions are conversation; never launch production for them.",
      hasCampaign
        ? "An active campaign exists, so clear instructions about changing or creating its ads are production."
        : "No active campaign is selected; if the request lacks a clear product or marketing task, respond conversationally and ask a useful follow-up.",
      "For conversation, address the actual message briefly. Avoid generic 'How can I help?' filler; for a greeting, introduce one relevant Roam capability and ask one specific follow-up. Do not claim work was done or use a fixed response template.",
      "Use concise Markdown with clear paragraphs, headings, or bullets when they improve readability. If the user supplies a numerical category breakdown, preserve it in a two-column Markdown table; never invent metrics.",
      'Return one JSON object: {"intent":"conversation"|"production","reply":"natural response for conversation"}',
    ].join(" "),
    userPrompt: JSON.stringify({ message: instruction }),
    maxTokens: 500,
  });

  const value = result.data;
  if (!value || typeof value !== "object") {
    throw new Error("The agent could not decide how to handle this message. Please try again.");
  }
  const intent = (value as { intent?: unknown }).intent;
  if (intent === "production") return { intent };
  if (intent === "conversation") {
    const reply = (value as { reply?: unknown }).reply;
    if (typeof reply !== "string" || !reply.trim()) {
      throw new Error("The agent returned an empty conversational reply. Please try again.");
    }
    return { intent, reply: reply.trim().slice(0, 1200) };
  }
  throw new Error("The agent returned an invalid request decision. Please try again.");
}

function isLegacyDemoBrand(profile: Record<string, unknown> | null | undefined, instruction?: string): boolean {
  if (!profile) return false;
  const text = [profile.name, profile.positioning, profile.audience].filter(Boolean).join(" ");
  const isCoffeeDemo = /indie coffee gear|home espresso rituals|northline coffee|espresso/i.test(text);
  if (!isCoffeeDemo) return false;
  return !/coffee|espresso|roast|barista|cafe/i.test(instruction ?? "");
}

function researchNiche(settingsNiche: string | null | undefined, vision: VisionNotes | null, productName: string): string {
  const configured = (settingsNiche ?? "").trim();
  // Ignore the accidental demo default seeded by older Roam versions.
  const legacyDemoNiche = /indie coffee gear|home espresso rituals/i.test(configured);
  const userNiche = configured && !legacyDemoNiche ? configured : "";
  return [vision?.product_summary, userNiche, productName]
    .filter(Boolean)
    .join(" ")
    .slice(0, 700);
}

function serializeVisionNotes(vision: VisionNotes | null): string | null {
  if (!vision) return null;
  return `${vision.product_summary}\n\n[ROAM_VISION_JSON]\n${JSON.stringify(vision)}\n[/ROAM_VISION_JSON]`;
}

function parseVisionNotes(notes: string | null | undefined): VisionNotes | null {
  if (!notes) return null;
  const match = notes.match(/\[ROAM_VISION_JSON\]\s*([\s\S]*?)\s*\[\/ROAM_VISION_JSON\]/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]) as VisionNotes;
    return parsed && typeof parsed.product_summary === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function productNameAnswerFrom(instruction: string): string | null {
  const answer = instruction.match(
    /(?:^|\n)[ \t]*What is the product or brand name\?[ \t]*(.*)/i
  )?.[1]?.trim();
  return answer || null;
}

function isQuestionnaireResponse(instruction: string): boolean {
  return /(?:^|\n)\s*(?:What is the product or brand name|Who is the target audience|What is the main offer or campaign goal|Which platforms should we target|What should this video focus on or what question should it answer|Which platform should it be made for|Which platforms should these videos be made for)\?/im.test(
    instruction
  );
}

function answerForQuestion(instruction: string, prompt: string): string {
  const line = instruction
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.toLowerCase().startsWith(prompt.toLowerCase()));
  return line?.slice(prompt.length).trim() ?? "";
}

function videoIntakeAnswers(
  instruction: string | undefined
): { focus: string; platforms: SocialPlatform[] } | null {
  if (!instruction) return null;
  const focus = answerForQuestion(
    instruction,
    "What should this video focus on or what question should it answer?"
  );
  const platformAnswer = answerForQuestion(
    instruction,
    "Which platforms should these videos be made for?"
  );
  const mentioned = (["instagram", "tiktok", "youtube"] as SocialPlatform[]).filter(
    (platform) => platformAnswer.toLowerCase().includes(platform)
  );
  if (!focus) return null;
  // Older conversations used a single-platform prompt; keep accepting it.
  const legacyAnswer = answerForQuestion(
    instruction,
    "Which platform should it be made for?"
  );
  const legacy = (["instagram", "tiktok", "youtube"] as SocialPlatform[]).find(
    (platform) => legacyAnswer.toLowerCase().startsWith(platform)
  );
  const platforms = mentioned.length ? mentioned : legacy ? [legacy] : [];
  if (!platforms.length) return null;
  return { focus, platforms };
}

function isExplicitProductionRequest(instruction: string): boolean {
  const isDirectRequest =
    /^\s*(?:(?:please|can you|could you|i want you to|help me)\s+)?(?:create|generate|render|write|draft|produce|make)\b/i.test(
      instruction
    );
  const mentionsCreative =
    /\b(?:ad|video|reel|shorts?|creative|campaign|post|content|caption|script|instagram|tiktok|youtube)\b/i.test(
      instruction
    );
  return isDirectRequest && mentionsCreative;
}

/**
 * Chooses where the ad should run.
 *
 * Picks the platforms named in the request; otherwise defaults to a sensible
 * short-form set based on the supplied media (video can go to YouTube too).
 */
function choosePlatforms(
  instruction: string | undefined,
  requested: string[] | undefined,
  hasVideoAsset: boolean
): SocialPlatform[] {
  const allowed: SocialPlatform[] = ["instagram", "tiktok", "youtube"];
  const fromRequest = (requested ?? [])
    .map((value) => value.toLowerCase().trim())
    .filter((value): value is SocialPlatform => (allowed as string[]).includes(value));
  if (fromRequest.length > 0) return [...new Set(fromRequest)].slice(0, 3);

  const mentions = (instruction ?? "").toLowerCase();
  const mentioned = allowed.filter((platform) => mentions.includes(platform));
  if (mentioned.length > 0) return mentioned.slice(0, 3);

  // Default: build the core short-form deliverables. YouTube is included when
  // footage was supplied, since it's the natural home for video.
  return hasVideoAsset ? ["instagram", "tiktok", "youtube"] : ["instagram", "tiktok"];
}

/** Bounded parallelism keeps concurrent Remotion renders from thrashing CPUs. */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Math.max(1, Math.min(limit, items.length));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        const index = cursor++;
        if (index >= items.length) return;
        results[index] = await fn(items[index], index);
      }
    })
  );
  return results;
}

function videoProgressBlock(
  creativeId: string,
  stage: "preparing" | "rendering" | "audio" | "done" | "error",
  detail: string,
  shots: string[],
  progress?: number
): CanvasBlock {
  return { kind: "video_progress", creativeId, stage, detail, shots, progress };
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
        const hasSubmittedMedia = Boolean(
          (typeof body.asset_id === "string" && body.asset_id.trim()) ||
          body.asset_ids?.some((id) => typeof id === "string" && id.trim())
        );
        if (
          !hasSubmittedMedia &&
          body.instruction?.trim() &&
          !isQuestionnaireResponse(body.instruction)
        ) {
          if (!isExplicitProductionRequest(body.instruction)) {
            const decision = await decideRequestIntent(
              body.instruction.trim(),
              Boolean(body.campaign_id)
            );
            if (decision.intent === "conversation") {
              send({
                type: "block",
                messageId,
                block: { kind: "text", text: decision.reply },
              });
              send({ type: "done", messageId });
              controller.close();
              return;
            }
          }
        }

        /* ------------------------------------------------------ 1. the brief */
        pushStep(
          "brief",
          "Read the brief",
          "Collecting product, offer and audience",
          "running"
        );

        const [settings, sourceContext] = await Promise.all([
          getSettings(),
          extractSourceContextFromInstruction(body.instruction),
        ]);
        const enrichedInstruction = [
          body.instruction?.trim(),
          sourceContext
            ? `Extracted reference from ${sourceContext.url} (${sourceContext.title}): ${sourceContext.summary.slice(0, 1200)}`
            : null,
        ]
          .filter(Boolean)
          .join("\n\n");

        const requestedAssetIds = body.asset_ids?.length
          ? body.asset_ids
          : body.asset_id
            ? [body.asset_id]
            : [];
        const assetIds = [...new Set(requestedAssetIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))];
        if (assetIds.length > 12) throw new Error("A campaign can include up to 12 media files. Remove some files and try again.");
        const [loadedAssets, existingCampaign] = await Promise.all([
          Promise.all(assetIds.map((id) => getAsset(id))),
          body.campaign_id ? getCampaign(body.campaign_id) : Promise.resolve(null),
        ]);
        const assets = loadedAssets.filter(
          (a): a is NonNullable<typeof a> => a !== null
        );
        const asset = assets[0] ?? null;
        const hasInstruction = Boolean(body.instruction?.trim());

        let campaign = existingCampaign;

        // If the user dropped media with no text, look at the media first,
        // ask follow-up questions, and wait for their reply before generating ads.
        if (!campaign && asset && !hasInstruction) {
          pushStep(
            "vision",
            "Look at the media",
            "Reading the uploaded media with the vision model",
            "running"
          );
          let vision: VisionNotes | null = null;
          let visionWarning: string | null = null;
          try {
            vision = await analyzeAssets(assets);
          } catch (error) {
            // A transient upstream vision outage should not kill the run:
            // keep the upload, tell the user, and continue with the brief.
            visionWarning = error instanceof Error ? error.message : "Uploaded media could not be analyzed.";
          }
          const combinedSummary = vision?.product_summary ?? "";
          if (vision) {
            pushStep("vision", "Look at the media", combinedSummary.slice(0, 120), "done");
            send({ type: "block", messageId, block: { kind: "vision", notes: vision } });
          } else if (visionWarning) {
            pushStep(
              "vision",
              "Look at the media",
              `Vision provider temporarily unavailable, continuing without image analysis: ${visionWarning.slice(0, 180)}`,
              "skipped"
            );
          } else {
            pushStep("vision", "Look at the media", "No vision analysis available for the supplied files", "skipped");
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
            goal: "Organic reach and product discovery",
            notes: serializeVisionNotes(vision),
          });
          send({ type: "campaign", campaign });

          pushStep(
            "brief",
            "Read the brief",
            "Waiting for the product or brand name",
            "done"
          );

          send({
            type: "block",
            messageId,
            block: {
              kind: "questions",
              intro: combinedSummary
                ? `I inspected your media (${combinedSummary}). I only need the product or brand name. I'll infer the rest from the brief and research.`
                : "I received your upload. What is the product or brand name? I'll handle the campaign strategy.",
              questions: [
                {
                  id: "product",
                  prompt: "Product or brand name:",
                  options: [],
                  allowCustom: true,
                  customPlaceholder: "Enter the name, or the name you want customers to remember...",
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
            goal: "Organic reach and product discovery",
            notes: enrichedInstruction || null,
          });
        } else if (hasInstruction && enrichedInstruction) {
          const updatedNotes = [campaign.notes, enrichedInstruction]
            .filter(Boolean)
            .join("\n\n");
          const suppliedProductName = body.instruction?.match(/(?:product or brand name|product name)\s*:\s*(.+)/i)?.[1]?.trim();
          const shouldRename =
            campaign.product_name === "New product" ||
            campaign.product_name.endsWith("…");
          const productNameAnswer = productNameAnswerFrom(
            [campaign.notes, body.instruction].filter(Boolean).join("\n")
          );
          const updatedName = productNameAnswer
            ? campaignNameFrom(productNameAnswer)
            : suppliedProductName
              ? suppliedProductName.slice(0, 100)
              : shouldRename && !isQuestionnaireResponse(body.instruction!)
                ? campaignNameFrom(body.instruction!)
                : campaign.product_name;
          campaign =
            (await updateCampaign(campaign.id, {
              name: updatedName,
              product_name: updatedName,
              notes: updatedNotes,
              goal: campaign.goal || "Organic reach and product discovery",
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

        // New uploads always win over a campaign's previously cached vision
        // notes. Otherwise a follow-up upload can silently reuse the old
        // product analysis and never dispatch the new image to the model.
        let vision: VisionNotes | null = null;
        let visionWarning: string | null = null;
        if (assets.length) {
          try {
            vision = await analyzeAssets(assets);
          } catch (error) {
            visionWarning = error instanceof Error ? error.message : "Uploaded media could not be analyzed.";
            // Reuse the campaign's earlier analysis when the live vision
            // models are momentarily unavailable.
            vision = parseVisionNotes(campaign.notes);
          }
        } else {
          vision = parseVisionNotes(campaign.notes);
        }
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
          const detectedName = (vision.product_name ?? "").trim();
          if (detectedName && detectedName.length <= 80 && !/^(unknown|not visible|unclear|n\/a)$/i.test(detectedName)) {
            campaign = (await updateCampaign(campaign.id, {
              product_name: detectedName,
              name: detectedName,
              notes: serializeVisionNotes(vision),
            })) ?? campaign;
            send({ type: "campaign", campaign });
          }
        } else {
          pushStep(
            "vision",
            "Look at the media",
            visionWarning
              ? `Vision provider temporarily unavailable, continuing from the brief: ${visionWarning.slice(0, 180)}`
              : asset
                ? "No vision analysis available for this file"
                : "Skipped, no media attached",
            "skipped"
          );
        }

        const wantsReelVideo =
          /\b(reel|video|short|shorts|tiktok|mp4)\b/i.test(
            body.instruction ?? ""
          );
        const hasVideoFootage = assets.some((item) => item.kind === "video");
        const isVideoRequest = hasVideoFootage || wantsReelVideo;
        const videoAnswers = videoIntakeAnswers(body.instruction);
        if (isVideoRequest && !videoAnswers) {
          send({
            type: "block",
            messageId,
            block: {
              kind: "questions",
              intro: "Tell me what the videos should focus on and which platforms to build for. Each platform gets its own format and edit.",
              questions: [
                {
                  id: "video_focus",
                  prompt: "What should this video focus on or what question should it answer?",
                  options: [
                    "Show how the product works",
                    "Explain a specific benefit",
                    "Answer a customer question",
                  ],
                  required: true,
                  allowCustom: true,
                  customPlaceholder: "Describe the story or question...",
                },
                {
                  id: "video_platform",
                  prompt: "Which platforms should these videos be made for?",
                  options: ["Instagram", "TikTok", "YouTube"],
                  required: true,
                  multiSelect: true,
                },
              ],
              submitLabel: "Build the videos",
            },
          });
          send({ type: "done", messageId });
          controller.close();
          return;
        }

        /* ------------------------------------------------------ 3. write copy */
        pushStep(
          "copy",
          "Write the ads",
          "Generating platform-native hooks and captions",
          "running"
        );

        const hasVideoAsset = assets.some((item) => item.kind === "video");
        const platforms = videoAnswers
          ? videoAnswers.platforms
          : choosePlatforms(body.instruction, body.platforms, hasVideoAsset);
        const variants = Math.max(
          1,
          Math.min(3, videoAnswers ? 1 : Number(body.variants) || 1)
        );
        let trendContext: NonNullable<Parameters<typeof generateCreatives>[0]["trendContext"]> = [];
        let trendBrief = "";
        let marketBrief = "";
        if (process.env.TAVILY_API_KEY?.trim()) {
          pushStep(
            "trends",
            "Research the market",
            "Scanning platform-native formats, category conversations and competitor positioning",
            "running"
          );
          const niche = researchNiche(
            settings.niche,
            vision,
            campaign.product_name
          );
          const [research, market] = await Promise.all([
            Promise.all(
              platforms.map((platform) =>
                researchTrendSignals(niche, platform, campaign.product_name)
              )
            ),
            researchMarketLandscape(
              campaign.product_name,
              niche,
              campaign.product_url
            ),
          ]);
          const uniqueSignals = research
            .flatMap((result) => result.signals)
            .filter((signal, index, all) => all.findIndex((item) => item.url === signal.url) === index)
            .sort((a, b) => b.priorityScore - a.priorityScore)
            .slice(0, 8);
          trendContext = uniqueSignals.map((signal) => ({
            title: signal.title,
            url: signal.url,
            published_at: signal.publishedAt,
            summary: signal.summary,
            priority_score: signal.priorityScore,
            priority_reasons: signal.priorityReasons,
            breakdown: signal.breakdown,
          }));
          // Preserve a reference explicitly selected in the discovery UI.
          const selectedReference = (body.instruction ?? "").match(/https?:\/\/[^\s)]+/i)?.[0];
          if (selectedReference && !trendContext.some((item) => item.url === selectedReference)) {
            trendContext.unshift({ title: "User-selected creative reference", url: selectedReference });
          }
          trendBrief = [
            selectedReference ? `USER-SELECTED REFERENCE TO STUDY: ${selectedReference}` : "",
            uniqueSignals.length
              ? [
                  "SOURCE-BACKED TREND SIGNALS (search-index evidence, not official platform rankings):",
                  ...uniqueSignals.map((signal) => `- ${signal.title} | ${signal.publishedAt ?? "date not supplied"} | research priority ${signal.priorityScore}/100 | ${signal.summary} | creative breakdown: ${JSON.stringify(signal.breakdown)} | Source: ${signal.url}`),
                ].join("\n")
              : research.map((result) => result.note).join(" "),
            "Analyze the selected reference's high-level hook, pacing, storytelling mechanic, shot language, transitions, and payoff. Adapt the principles to this product. Do not copy footage, script, creator identity, watermark, or distinctive exact execution.",
          ].filter(Boolean).join("\n\n");
          pushStep(
            "trends",
            "Research the market",
            uniqueSignals.length
              ? `${uniqueSignals.length} trend references found across ${platforms.length} platforms`
              : "No verified trend sources found; no trend claims will be invented",
            "done"
          );
          marketBrief = [
            "COMPETITOR AND CATEGORY RESEARCH (public indexed sources; not verified market-share data):",
            market.note,
            ...market.competitors.map((item) => `Competitor/alternative lead: ${item.title} | ${item.summary} | ${item.url}`),
            ...market.categorySignals.map((item) => `Category signal: ${item.title} | ${item.summary} | ${item.url}`),
            "Use this research to identify category conventions, underserved customer questions, and differentiation opportunities. Do not copy competitors' claims or imply these sources prove market leadership.",
          ].join("\n");
        } else {
          pushStep("trends", "Research the market", "TAVILY_API_KEY is not configured; proceeding without pretending live research happened", "skipped");
        }
        if (trendContext.length || marketBrief) {
          const researchSummary = [
            trendContext.length ? `Trend references reviewed: ${trendContext.length}.` : "No source-backed trend references found.",
            marketBrief ? marketBrief.slice(0, 2200) : "Competitor research unavailable.",
            trendContext.slice(0, 5).map((item) => `• ${item.title}: ${item.url}`).join("\n"),
          ].filter(Boolean).join("\n\n");
          send({ type: "block", messageId, block: { kind: "text", text: `Market research\n${researchSummary}` } });
        }

        const { creatives, tokensUsed } = await generateCreatives({
          campaign,
          asset,
          platforms,
          variantsPerPlatform: variants,
          extraNotes: [
            videoAnswers
              ? `Create a distinct platform-native video for each of: ${videoAnswers.platforms.join(", ")}. Focus: ${videoAnswers.focus}.`
              : enrichedInstruction || body.instruction,
            trendBrief,
            marketBrief,
          ].filter(Boolean).join("\n\n"),
          trendContext,
          vision,
          lockedStyle: vision?.suggested_style,
          brandContext: isLegacyDemoBrand(settings.brand_profile as Record<string, unknown>, body.instruction)
            ? ""
            : brandBrief(settings.brand_profile),
          brand: isLegacyDemoBrand(settings.brand_profile as Record<string, unknown>, body.instruction)
            ? {}
            : settings.brand_profile,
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

        /* ----------------------------------------------- 4. produce the video */
        pushStep(
          "production",
          "Plan the production",
          "Checking the storyboard, spoken script, shot direction and sound cues",
          "running"
        );
        const plannedScenes = creatives.reduce(
          (total, creative) => total + (creative.payload.scene_plan?.length ?? 0), 0
        );
        const narratedCreatives = creatives.filter(
          (creative) => Boolean(creative.payload.voiceover?.trim() || creative.payload.scene_plan?.some((scene) => scene.voiceover?.trim()))
        ).length;
        const missingStoryboards = creatives.filter(
          (creative) => (creative.payload.scene_plan?.length ?? 0) < 3
        ).length;
        pushStep(
          "production",
          "Plan the production",
          `${plannedScenes} planned shots · ${narratedCreatives}/${creatives.length} voiceover scripts${missingStoryboards ? ` · ${missingStoryboards} need storyboard attention` : ""}`,
          "done"
        );

        /* ----------------------------------------------------- 5. render ads */
        pushStep(
          "render",
          "Render the ads",
          "Compositing the product photo into PNG ads and MP4 reels",
          "running"
        );

        let rendered = 0;
        let reels = 0;
        const renderErrors: string[] = [];
        const qualityReports: Array<NonNullable<Creative["payload"]["production_qa"]>> = [];
        const productionCreatives: Creative[] = [];
        const imageAssets = assets.filter((item) => item.kind === "image");
        const videoAssets = assets.filter((item) => item.kind === "video");
        // One billed generative hero clip per run, reused as source footage for
        // the variant edits. A shared promise prevents parallel renders from
        // each starting a duplicate provider job.
        let generatedMotionPromise: Promise<import("@/lib/types").Asset | null> | null = null;
        const maxParallelRenders = Math.max(
          1,
          Math.min(3, Number(process.env.ROAM_MAX_PARALLEL_RENDERS) || 2)
        );
        await mapWithConcurrency(creatives, maxParallelRenders, async (creative, index) => {
          try {
            const imageAsset = imageAssets.length
              ? imageAssets[index % imageAssets.length]
              : asset?.kind === "image" ? asset : null;
            const productAsset = imageAsset ?? asset ??
              (creative.asset_id ? await getAsset(creative.asset_id) : null);
            const rawFootage = videoAssets.length
              ? videoAssets[index % videoAssets.length]
              : null;

            // The reel is the one deliverable. Its end card is composited inside
            // the reel pipeline, so no separate still is rendered up front.
            let updated: Creative = creative;

            // If no raw footage was supplied, optionally generate a real motion
            // clip from the product image. This is opt-in because provider usage
            // is billed; without it Roam assembles the user's footage locally.
            let reelSource = rawFootage ?? productAsset;
            if (!rawFootage && productAsset?.kind === "image" && process.env.ROAM_GENERATIVE_VIDEO_ENABLED === "true") {
              if (!generatedMotionPromise) {
                generatedMotionPromise = generateProductMotionClip(creative, campaign, productAsset)
                  .catch((generationError: unknown) => {
                    renderErrors.push(
                      generationError instanceof Error ? generationError.message : "Generative video failed"
                    );
                    return null;
                  });
              }
              reelSource = (await generatedMotionPromise) ?? productAsset;
            }
            const generatedMotionAsset = generatedMotionPromise
              ? await generatedMotionPromise
              : null;

            const videoFormat = creative.platform === "youtube" ? "landscape" : "story";
            const shots = (creative.payload.scene_plan ?? [])
              .slice(0, 6)
              .map((scene) => scene.shot?.trim() || scene.overlay?.trim() || "Shot");
            let lastProgressStage = "";
            let lastProgressPercent = -1;
            const pushVideoProgress = (
              stage: "preparing" | "rendering" | "audio" | "done" | "error",
              detail: string,
              progress?: number
            ) => {
              const percent = Math.round((progress ?? 0) * 100);
              if (stage === lastProgressStage && percent - lastProgressPercent < 5) return;
              lastProgressStage = stage;
              lastProgressPercent = percent;
              send({
                type: "block",
                messageId,
                block: videoProgressBlock(creative.id, stage, detail, shots, progress),
              });
            };

            // Every concept gets a platform-specific MP4 cut. Raw uploaded footage
            // is preferred; otherwise the optional image-to-video provider is used,
            // then the local motion-graphics renderer is the honest fallback.
            try {
              pushVideoProgress("preparing", "Preparing the storyboard frames", 0.05);
              const reel = await renderCreativeReel(
                updated,
                campaign,
                reelSource,
                {
                  format: videoFormat,
                  style: vision?.suggested_style,
                  assets: [
                    ...(generatedMotionAsset ? [generatedMotionAsset] : []),
                    ...assets,
                  ],
                  brandColors: vision?.dominant_colors,
                  onProgress: (stage, progress) => {
                    const details: Record<typeof stage, string> = {
                      preparing: "Preparing media and narration",
                      rendering: "Compositing the Remotion frames",
                      audio: "Mixing voiceover, music and sound",
                      done: "Finalizing the MP4",
                    };
                    pushVideoProgress(stage, details[stage], progress);
                  },
                }
              );
              updated = reel.creative;
              if (updated.payload.production_qa) qualityReports.push(updated.payload.production_qa);
              reels += 1;
            } catch (reelError) {
              pushVideoProgress("error", "Video render failed; falling back to a still");
              renderErrors.push(reelError instanceof Error ? reelError.message : "Video render failed");
              // Only when the video fails: render a still so the card is not empty.
              try {
                updated = await renderCreativeAd(
                  creative,
                  campaign,
                  productAsset,
                  formatForPlatform(creative.platform),
                  vision?.suggested_style
                );
              } catch {
                // Keep the text-only draft.
              }
            }

            productionCreatives.push(updated);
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
        });

        pushStep(
          "render",
          "Render the ads",
          rendered > 0
            ? `${rendered} image${rendered === 1 ? "" : "s"} and ${reels} vertical video${reels === 1 ? "" : "s"} ready to review${renderErrors.length ? ` · ${renderErrors.length} production issue(s)` : ""}`
            : renderErrors[0]
              ? `Could not render: ${renderErrors[0]}`
              : "Could not render the ads, you can retry from the card",
          rendered > 0 ? "done" : "error"
        );

        /* ---------------------------------------- 6. inspect rendered frames */
        pushStep(
          "visual_review",
          "Inspect the rendered video",
          "Sampling the exported MP4s to check product visibility, framing, text placement and visual continuity",
          "running"
        );
        // Extra AI review passes are slow; opt in with ROAM_FULL_REVIEW=true.
        const fullReview = process.env.ROAM_FULL_REVIEW === "true";
        const visuallyReviewedCreatives: Creative[] = [];
        for (const creative of fullReview ? productionCreatives : []) {
          const videoId = creative.payload.rendered_video_id;
          if (!videoId) {
            visuallyReviewedCreatives.push(creative);
            continue;
          }
          const videoAsset = await getAsset(videoId);
          const visualReview = videoAsset ? await inspectRenderedCreativeVideo(videoAsset) : null;
          const updated = visualReview
            ? await updateCreative(creative.id, {
                payload: { ...creative.payload, rendered_visual_review: visualReview },
              })
            : creative;
          visuallyReviewedCreatives.push(updated);
        }
        const visualReviewCount = visuallyReviewedCreatives.filter((creative) => creative.payload.rendered_visual_review).length;
        pushStep(
          "visual_review",
          "Inspect the rendered video",
          `${visualReviewCount}/${visuallyReviewedCreatives.length} exports received visual frame inspection; full playback still requires a human`,
          visualReviewCount === visuallyReviewedCreatives.length && visualReviewCount > 0 ? "done" : "skipped"
        );

        /* --------------------------------------------- 7. technical quality */
        pushStep(
          "quality",
          "Check the exports",
          "Inspecting runtime, platform dimensions and audio tracks",
          "running"
        );
        const technicalPasses = qualityReports.filter((report) => report.score === 100).length;
        const silentExports = qualityReports.filter((report) => report.audio_mode === "silent").length;
        pushStep(
          "quality",
          "Check the exports",
          qualityReports.length
            ? `${technicalPasses}/${qualityReports.length} passed technical checks${silentExports ? ` · ${silentExports} silent export(s)` : ""}`
            : "Remotion exports do not include a technical QA report",
          qualityReports.length
            ? technicalPasses === qualityReports.length ? "done" : "error"
            : "skipped"
        );

        /* ------------------------------------------ 8. creative director QA */
        pushStep(
          "review",
          "Review the creative",
          "Checking concept originality, claim support, storyboard feasibility, pacing and export evidence",
          "running"
        );
        const reviewInputs = creatives.map((creative) =>
          visuallyReviewedCreatives.find((item) => item.id === creative.id) ??
          productionCreatives.find((item) => item.id === creative.id) ?? creative
        );
        const reviewedCreatives = fullReview
          ? await reviewCreativeBatch(reviewInputs, campaign)
          : reviewInputs;
        const readyCount = reviewedCreatives.filter((creative) => creative.payload.production_review?.verdict === "ready").length;
        const reviseCount = reviewedCreatives.filter((creative) => creative.payload.production_review?.verdict === "revise").length;
        pushStep(
          "review",
          "Review the creative",
          fullReview
            ? `${readyCount} ready for human review · ${reviseCount} flagged for revision · all exports still require your approval`
            : "Quick mode: extra AI review passes skipped. Watch the video yourself before approving.",
          "done"
        );
        for (const creative of reviewedCreatives) {
          send({ type: "block", messageId, block: { kind: "creative", creative, campaign } });
        }

        /* --------------------------------------------------- 9. human gate */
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
          reviewed_creative_ids: reviewedCreatives.map((c) => c.id),
          market_research_enabled: Boolean(process.env.TAVILY_API_KEY?.trim()),
          generative_video_enabled: process.env.ROAM_GENERATIVE_VIDEO_ENABLED === "true" && Boolean(process.env.FAL_KEY?.trim()),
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
