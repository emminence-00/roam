"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, Loader2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ContentPlan, ContentPlanSlot } from "@/lib/types";

interface PlanIdea {
  instruction: string;
  campaignId: string | null;
}

const PLATFORM_LABEL: Record<ContentPlanSlot["platform"], string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

const FORMAT_LABEL: Record<ContentPlanSlot["format"], string> = {
  reel: "Reel",
  carousel: "Carousel",
  single: "Single image",
  story: "Story",
};

function formatDay(day: string): string {
  const date = new Date(`${day}T12:00:00`);
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function instructionFor(slot: ContentPlanSlot): string {
  return [
    `Create a ${FORMAT_LABEL[slot.format].toLowerCase()} for ${PLATFORM_LABEL[slot.platform]}${slot.campaign_name ? ` about ${slot.campaign_name}` : ""}.`,
    `Pillar: ${slot.pillar}.`,
    `Hook direction: ${slot.hook}.`,
    `Angle: ${slot.angle}`,
    `CTA: ${slot.cta}.`,
    "Make it native to the platform and keep the account voice.",
  ].join("\n");
}

/**
 * Easel-style content planner.
 *
 * Builds a cadence across the account's products and pillars. Using an idea
 * only prefills the composer: generation still goes through the normal
 * pipeline and its single approval gate.
 */
export function ContentPlanDialog({
  open,
  onOpenChange,
  campaignId,
  onUseIdea,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaignId?: string | null;
  onUseIdea: (idea: PlanIdea) => void;
}) {
  const [days, setDays] = useState(7);
  const [perDay, setPerDay] = useState(1);
  const [loading, setLoading] = useState(false);
  const [plan, setPlan] = useState<ContentPlan | null>(null);
  const [consumedIds, setConsumedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch("/api/agent/plan", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { plan?: ContentPlan | null; consumed_slot_ids?: string[] } | null) => {
        if (!active || !data) return;
        if (data.plan) setPlan(data.plan);
        setConsumedIds(new Set(data.consumed_slot_ids ?? []));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [open]);

  async function generate() {
    setLoading(true);
    try {
      const res = await fetch("/api/agent/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          days,
          posts_per_day: perDay,
          ...(campaignId ? { campaign_id: campaignId } : {}),
        }),
      });
      const data = (await res.json()) as { plan?: ContentPlan; error?: string };
      if (!res.ok || !data.plan) {
        throw new Error(data.error ?? "Could not build a plan");
      }
      setPlan(data.plan);
      setConsumedIds(new Set());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Plan failed");
    } finally {
      setLoading(false);
    }
  }

  const grouped = (plan?.slots ?? []).reduce<Record<string, ContentPlanSlot[]>>(
    (acc, slot) => {
      (acc[slot.day] ??= []).push(slot);
      return acc;
    },
    {}
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Plan the next few days</DialogTitle>
          <DialogDescription>
            A cadence across your products and pillars. Pick an idea to draft it
            in the canvas.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                Days
              </span>
              <select
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="h-9 rounded-md border border-input bg-card px-2 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
              >
                {[3, 7, 14].map((value) => (
                  <option key={value} value={value}>
                    {value} days
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                Posts per day
              </span>
              <select
                value={perDay}
                onChange={(e) => setPerDay(Number(e.target.value))}
                className="h-9 rounded-md border border-input bg-card px-2 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
              >
                {[1, 2, 3].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              size="sm"
              onClick={() => void generate()}
              disabled={loading}
            >
              {loading ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <CalendarDays className="mr-1.5 size-3.5" />
              )}
              Generate plan
            </Button>
          </div>

          {!plan && (
            <p className="rounded border border-dashed border-border px-3 py-6 text-center text-[11px] text-muted-foreground">
              {loading
                ? "Reading the Brand Brain and the product list…"
                : "Generate a plan to see suggested posts, formats and timing."}
            </p>
          )}

          {plan && (
            <div className="space-y-4">
              {Object.entries(grouped).map(([day, slots]) => (
                <div key={day} className="space-y-2">
                  <p className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
                    {formatDay(day)}
                  </p>
                  {slots.map((slot) => (
                    <article
                      key={slot.id}
                      className="rounded-md border border-border bg-card p-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="secondary" className="text-[10px]">
                          {PLATFORM_LABEL[slot.platform]}
                        </Badge>
                        <Badge variant="outline" className="text-[10px]">
                          {FORMAT_LABEL[slot.format]}
                        </Badge>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {slot.time}
                        </span>
                        {slot.campaign_name && (
                          <span className="truncate text-[10px] text-muted-foreground">
                            {slot.campaign_name}
                          </span>
                        )}
                        {consumedIds.has(slot.id) && (
                          <Badge variant="outline" className="ml-auto text-[10px]">
                            Drafted by Roam
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 text-xs font-medium">{slot.hook}</p>
                      <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                        {slot.angle}
                      </p>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {slot.pillar}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            onUseIdea({
                              instruction: instructionFor(slot),
                              campaignId: slot.campaign_id,
                            });
                            onOpenChange(false);
                          }}
                        >
                          <Sparkles className="mr-1 size-3" />
                          Draft this
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              ))}
            </div>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
