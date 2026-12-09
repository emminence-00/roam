"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  Layers,
  Loader2,
  MessageSquareText,
  Play,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/* ------------------------------------------------------------------ types */

interface CampaignRow {
  id: string;
  name: string;
  product_name: string;
  product_url: string | null;
  offer: string | null;
  price: string | null;
  audience: string | null;
  brand_voice: string | null;
  goal: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  asset_count: number;
  creative_count: number;
  published_count: number;
}

interface CreativeRow {
  id: string;
  campaign_id: string;
  platform: "instagram" | "tiktok" | "youtube";
  status: "draft" | "approved" | "published" | "failed";
  variant: number;
  post_url: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

interface AssetRow {
  id: string;
  campaign_id: string | null;
  kind: "image" | "video";
  filename: string;
  public_url: string;
}

interface CampaignsPayload {
  campaigns: CampaignRow[];
  assets: AssetRow[];
  creatives: CreativeRow[];
}

/* --------------------------------------------------------------- helpers */

/** The real shape of each rendered ad, so nothing gets cropped. */
const FORMAT_ASPECT: Record<string, string> = {
  story: "aspect-[9/16]",
  portrait: "aspect-[4/5]",
  feed: "aspect-square",
  landscape: "aspect-video",
};

function aspectFor(format: unknown): string {
  return FORMAT_ASPECT[String(format ?? "")] ?? "aspect-square";
}

function relativeTime(iso: string): string {
  const delta = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(delta / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/* ----------------------------------------------------------------- screen */

/**
 * Every product Roam has worked on, and the ads it made for each one.
 *
 * This is the memory of the agent: pick a campaign and you can see what it
 * saw, what it wrote, what went live, and pick the work back up from the
 * canvas.
 */
export function CampaignsPanel({
  onOpenInCanvas,
}: {
  onOpenInCanvas: (campaignId: string) => void;
}) {
  const [data, setData] = useState<CampaignsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/campaigns", { cache: "no-store" });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to load campaigns");
      setData(payload as CampaignsPayload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load campaigns");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const campaigns = data?.campaigns ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[1000px] flex-col gap-4 pb-8">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Campaigns</h1>
          <p className="text-xs text-muted-foreground">
            Every product Roam has worked on, with the ads it made.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          {loading ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          Refresh
        </Button>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading campaigns
        </div>
      ) : campaigns.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border py-16 text-center">
          <Layers className="size-5 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">
            No campaigns yet. Drop a product photo in the agent canvas and the
            first one is created automatically.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {campaigns.map((campaign) => {
            const expanded = open === campaign.id;
            const creatives = (data?.creatives ?? []).filter(
              (creative) => creative.campaign_id === campaign.id
            );
            const assets = (data?.assets ?? []).filter(
              (asset) => asset.campaign_id === campaign.id
            );
            const cover = creatives.find(
              (creative) => creative.payload?.rendered_url
            );

            return (
              <article
                key={campaign.id}
                className="overflow-hidden rounded-md border border-border bg-card"
              >
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : campaign.id)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-accent/40"
                >
                  <span className="shrink-0 text-muted-foreground">
                    {expanded ? (
                      <ChevronDown className="size-4" />
                    ) : (
                      <ChevronRight className="size-4" />
                    )}
                  </span>

                  <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-muted">
                    {cover?.payload?.rendered_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={String(cover.payload.rendered_url)}
                        alt={campaign.product_name}
                        className="size-full object-cover"
                      />
                    ) : assets[0] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={assets[0].public_url}
                        alt={campaign.product_name}
                        className="size-full object-cover"
                      />
                    ) : (
                      <Layers className="size-4 text-muted-foreground" />
                    )}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {campaign.product_name}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {campaign.offer ?? campaign.audience ?? campaign.goal ?? campaign.name}
                    </span>
                  </span>

                  <span className="hidden shrink-0 items-center gap-1.5 sm:flex">
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {campaign.creative_count} ad
                      {campaign.creative_count === 1 ? "" : "s"}
                    </Badge>
                    {campaign.published_count > 0 && (
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {campaign.published_count} live
                      </Badge>
                    )}
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {relativeTime(campaign.created_at)}
                    </span>
                  </span>
                </button>

                {expanded && (
                  <div className="border-t border-border bg-background p-3">
                    {/* The brief the agent worked from. */}
                    <dl className="grid gap-x-6 gap-y-1.5 text-[11px] sm:grid-cols-2">
                      {campaign.audience && (
                        <div className="flex gap-2">
                          <dt className="shrink-0 text-muted-foreground">
                            Audience
                          </dt>
                          <dd className="min-w-0 flex-1">{campaign.audience}</dd>
                        </div>
                      )}
                      {campaign.offer && (
                        <div className="flex gap-2">
                          <dt className="shrink-0 text-muted-foreground">
                            Offer
                          </dt>
                          <dd className="min-w-0 flex-1">{campaign.offer}</dd>
                        </div>
                      )}
                      {campaign.price && (
                        <div className="flex gap-2">
                          <dt className="shrink-0 text-muted-foreground">
                            Price
                          </dt>
                          <dd className="min-w-0 flex-1">{campaign.price}</dd>
                        </div>
                      )}
                      {campaign.goal && (
                        <div className="flex gap-2">
                          <dt className="shrink-0 text-muted-foreground">
                            Goal
                          </dt>
                          <dd className="min-w-0 flex-1">{campaign.goal}</dd>
                        </div>
                      )}
                      {campaign.product_url && (
                        <div className="flex gap-2">
                          <dt className="shrink-0 text-muted-foreground">
                            Link
                          </dt>
                          <dd className="min-w-0 flex-1 truncate">
                            {campaign.product_url}
                          </dd>
                        </div>
                      )}
                    </dl>

                    {/* The ads it made. */}
                    {creatives.length === 0 ? (
                      <p className="mt-3 text-[11px] text-muted-foreground">
                        No ads for this campaign yet.
                      </p>
                    ) : (
                      <div className="mt-3 grid grid-cols-2 items-start gap-2 sm:grid-cols-3 lg:grid-cols-5">
                        {creatives.map((creative) => {
                          const rendered = creative.payload?.rendered_url;
                          const format = creative.payload?.rendered_format;
                          return (
                            <a
                              key={creative.id}
                              href={creative.post_url ?? String(rendered ?? "#")}
                              target={creative.post_url ? "_blank" : undefined}
                              rel={creative.post_url ? "noreferrer" : undefined}
                              className="overflow-hidden rounded-md border border-border bg-card transition-shadow hover:shadow-pixel-sm"
                            >
                              <div
                                className={`relative overflow-hidden bg-muted ${aspectFor(
                                  format
                                )}`}
                              >
                                {rendered ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={String(rendered)}
                                    alt={String(creative.payload?.hook ?? "")}
                                    className="size-full object-cover"
                                  />
                                ) : (
                                  <div className="flex size-full items-center justify-center text-[10px] text-muted-foreground">
                                    no image
                                  </div>
                                )}
                                <span className="absolute top-1 left-1 rounded-sm bg-background/90 px-1 py-0.5 font-mono text-[9px] uppercase">
                                  {creative.platform}
                                </span>
                                {creative.status === "published" && (
                                  <span className="absolute top-1 right-1 inline-flex items-center gap-1 rounded-sm bg-measured px-1 py-0.5 font-mono text-[9px] uppercase text-background">
                                    <Play className="size-2.5" />
                                    live
                                  </span>
                                )}
                              </div>
                              <div className="p-1.5">
                                <p className="line-clamp-2 text-[10px] leading-4">
                                  {String(creative.payload?.hook ?? "")}
                                </p>
                                <p className="mt-1 font-mono text-[9px] text-muted-foreground">
                                  {creative.status} · v{creative.variant}
                                </p>
                              </div>
                            </a>
                          );
                        })}
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button size="sm" onClick={() => onOpenInCanvas(campaign.id)}>
                        <Sparkles className="size-3.5" />
                        Continue in the agent
                      </Button>
                      {campaign.product_url && (
                        <Button size="sm" variant="outline" asChild>
                          <a
                            href={campaign.product_url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <Eye className="size-3.5" />
                            Product link
                          </a>
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* The composer hint lives at the bottom of the canvas, but the
          campaigns list is where people look for what is already done. */}
      <p className="flex items-center gap-1.5 border-t border-border pt-3 text-[11px] text-muted-foreground">
        <MessageSquareText className="size-3.5" />
        Campaigns are created by the agent when you drop a product photo.
      </p>
    </div>
  );
}
