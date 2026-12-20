import { NextResponse } from "next/server";
import { getSettings, listCampaigns, listToolResults, saveToolResult } from "@/lib/db";
import { brandBrief } from "@/lib/creative/brand";
import { generateStrictJson } from "@/lib/llm";
import type {
  Campaign,
  ContentFormat,
  ContentPlan,
  ContentPlanSlot,
  SocialPlatform,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const PLATFORMS: SocialPlatform[] = ["instagram", "tiktok", "youtube"];
const FORMATS: ContentFormat[] = ["reel", "carousel", "single", "story"];
const TIMES = ["09:00", "12:30", "18:00"];

interface RawSlot {
  day_offset?: number;
  time?: string;
  platform?: string;
  format?: string;
  pillar?: string;
  hook?: string;
  angle?: string;
  cta?: string;
  campaign_id?: string | null;
  why_now?: string;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function clean(value: unknown, fallback: string, max = 220): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : fallback;
}

function dayString(offset: number): string {
  // Use the server's local calendar date, not UTC: a plan generated late in
  // the evening must still start "today" for the user, not yesterday.
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeTime(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const match = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hours = Math.min(23, Math.max(0, Number(match[1])));
  const minutes = Math.min(59, Math.max(0, Number(match[2])));
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function normalizePlatform(value: unknown, fallback: SocialPlatform): SocialPlatform {
  return PLATFORMS.includes(value as SocialPlatform)
    ? (value as SocialPlatform)
    : fallback;
}

function normalizeFormat(value: unknown, fallback: ContentFormat): ContentFormat {
  return FORMATS.includes(value as ContentFormat)
    ? (value as ContentFormat)
    : fallback;
}

function fallbackPlan(
  campaigns: Campaign[],
  pillars: string[],
  cta: string,
  days: number,
  perDay: number
): ContentPlanSlot[] {
  const slots: ContentPlanSlot[] = [];
  let index = 0;

  for (let day = 0; day < days; day += 1) {
    for (let slot = 0; slot < perDay; slot += 1) {
      const campaign = campaigns.length
        ? campaigns[index % campaigns.length]
        : null;
      const product = campaign?.product_name ?? "the product";
      const format = FORMATS[index % FORMATS.length];
      const pillar = pillars.length
        ? pillars[index % pillars.length]
        : "education";
      const platform: SocialPlatform =
        format === "reel" ? (index % 2 === 0 ? "instagram" : "tiktok") : "instagram";
      const time = normalizeTime(TIMES[slot], "09:00");
      const dayValue = dayString(day);
      const hooks: Record<ContentFormat, string> = {
        reel: `The 10-second test that shows why ${product} is different`,
        carousel: `3 details people miss about ${product}`,
        single: `What ${product} looks like after a week`,
        story: `Quick check: would you use this every day?`,
      };

      slots.push({
        id: crypto.randomUUID(),
        day: dayValue,
        time,
        scheduled_for: new Date(`${dayValue}T${time}:00`).toISOString(),
        platform,
        format,
        pillar,
        hook: hooks[format],
        angle: `Show one concrete ${pillar} moment instead of a feature list.`,
        cta,
        campaign_id: campaign?.id ?? null,
        campaign_name: campaign?.product_name ?? null,
        why_now: "Keeps the account posting while the agent tests a new angle.",
      });
      index += 1;
    }
  }

  return slots;
}

/**
 * Plans an organic posting cadence across the account's products.
 *
 * This is the Easel-style "plan" step: it returns slots (day, platform,
 * format, pillar, hook, angle, CTA), not creatives. Turning a slot into a real
 * post still goes through the normal pipeline and its single approval gate.
 *
 * It is also the agent-facing entry point: an external agent can call this
 * endpoint, review the calendar, and only then trigger generation.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const days = clampInt(body.days, 1, 14, 7);
    const perDay = clampInt(body.posts_per_day, 1, 3, 1);
    const requestedCampaign =
      typeof body.campaign_id === "string" ? body.campaign_id : null;

    const [settings, allCampaigns] = await Promise.all([
      getSettings(),
      listCampaigns(50),
    ]);

    const campaigns = requestedCampaign
      ? allCampaigns.filter((campaign) => campaign.id === requestedCampaign)
      : allCampaigns;

    const brand = settings.brand_profile ?? {};
    const pillars =
      brand.content_pillars?.length && brand.content_pillars.length > 0
        ? brand.content_pillars
        : ["education", "proof", "behind the scenes", "offer"];
    const cta = brand.primary_cta ?? "Save this for later";
    const total = days * perDay;

    const prompt = [
      brandBrief(brand),
      `Niche: ${settings.niche}`,
      "Products/campaigns available:",
      ...(campaigns.length
        ? campaigns.map(
            (campaign) =>
              `- ${campaign.id}: ${campaign.product_name}${campaign.offer ? ` (${campaign.offer})` : ""}${campaign.audience ? ` for ${campaign.audience}` : ""}`
          )
        : ["- none yet; plan account-level content that does not depend on a product"]),
      "",
      `Plan ${total} organic posts across ${days} days (${perDay} per day), starting today.`,
      "Mix formats: reels, carousels, single-image posts and stories. Instagram is primary; use TikTok for reels and YouTube only for video-first ideas.",
      "Rotate across the products above so the account does not look like one product. Leave campaign_id null for account-level content.",
      "Every slot must have a distinct angle. No two hooks may start the same way.",
      "",
      "Return JSON: {\"slots\": [ ... ]}",
      "Each slot: { day_offset (0-based integer), time ('HH:mm'), platform ('instagram'|'tiktok'|'youtube'), format ('reel'|'carousel'|'single'|'story'), pillar, hook (under 100 chars), angle (one sentence), cta, campaign_id (id or null), why_now (one sentence tied to the format or audience) }.",
    ]
      .filter(Boolean)
      .join("\n");

    let slots: ContentPlanSlot[] = [];
    try {
      const result = await generateStrictJson<{ slots: RawSlot[] }>({
        system: [
          "You are an organic social strategist planning a realistic posting cadence.",
          "Plan what the account should post, not a batch of identical ads.",
          "Stay inside the Brand Brain: use its pillars, voice and guardrails.",
          "Never invent product claims, prices, or trends you cannot support.",
        ].join(" "),
        userPrompt: prompt,
        maxTokens: 2500,
      });

      const raw = Array.isArray(result.data.slots) ? result.data.slots : [];
      slots = raw.slice(0, total).flatMap((slot, index) => {
        const offset = clampInt(slot.day_offset, 0, days - 1, Math.floor(index / perDay));
        const time = normalizeTime(slot.time, TIMES[index % TIMES.length]);
        const day = dayString(offset);
        const campaign =
          campaigns.find((c) => c.id === slot.campaign_id) ??
          (campaigns.length ? campaigns[index % campaigns.length] : null);
        const platform = normalizePlatform(slot.platform, "instagram");
        // YouTube is a video surface; a still image slot there would be
        // unpublishable, so coerce it to a reel.
        const format =
          platform === "youtube" ? "reel" : normalizeFormat(slot.format, "single");

        const hook = clean(slot.hook, "", 140);
        if (!hook) return [];

        return [
          {
            id: crypto.randomUUID(),
            day,
            time,
            scheduled_for: new Date(`${day}T${time}:00`).toISOString(),
            platform,
            format,
            pillar: clean(slot.pillar, pillars[index % pillars.length], 60),
            hook,
            angle: clean(
              slot.angle,
              "Show one concrete moment instead of a feature list.",
              220
            ),
            cta: clean(slot.cta, cta, 120),
            campaign_id: campaign?.id ?? null,
            campaign_name: campaign?.product_name ?? null,
            why_now: clean(
              slot.why_now,
              "Keeps the cadence steady while testing a new angle.",
              200
            ),
          } satisfies ContentPlanSlot,
        ];
      });
    } catch {
      slots = [];
    }

    // A model call can return fewer slots than requested, or pile them all on
    // one day. Cap each day at the requested cadence, then fill empty days
    // from the deterministic plan so the calendar never has blank days.
    const perDayCount = new Map<string, number>();
    const capped: ContentPlanSlot[] = [];
    for (const slot of slots) {
      const count = perDayCount.get(slot.day) ?? 0;
      if (count >= perDay) continue;
      perDayCount.set(slot.day, count + 1);
      capped.push(slot);
    }
    slots = capped.slice(0, total);

    if (slots.length > 0 && slots.length < total && days > 1) {
      const covered = new Set(slots.map((slot) => slot.day));
      for (const fill of fallbackPlan(campaigns, pillars, cta, days, perDay)) {
        if (!covered.has(fill.day)) {
          slots.push(fill);
          covered.add(fill.day);
        }
      }
    }

    const plan: ContentPlan = {
      generated_at: new Date().toISOString(),
      days,
      slots:
        slots.length > 0
          ? slots.sort(
              (a, b) =>
                new Date(a.scheduled_for).getTime() -
                new Date(b.scheduled_for).getTime()
            )
          : fallbackPlan(campaigns, pillars, cta, days, perDay),
    };

    await saveToolResult("content_plan", {
      plan,
      campaign_id: requestedCampaign,
    });

    return NextResponse.json({ plan });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not build a plan" },
      { status: 500 }
    );
  }
}

/** Returns the most recently generated content plan and any slots consumed by Roam. */
export async function GET() {
  try {
    const results = await listToolResults(100);
    const latestPlanRow = results.find(
      (row) => row.source === "content_plan" && row.payload?.plan
    );
    const consumedSlotIds = results
      .filter((row) => row.source === "content_plan_consumption" && typeof row.payload?.slot_id === "string")
      .map((row) => String(row.payload.slot_id));

    return NextResponse.json({
      plan: (latestPlanRow?.payload?.plan as ContentPlan | undefined) ?? null,
      consumed_slot_ids: [...new Set(consumedSlotIds)],
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not load plan" },
      { status: 500 }
    );
  }
}
