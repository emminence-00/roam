"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  ImagePlus,
  Link2,
  Plus,
  Sparkles,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface HomePayload {
  totals: {
    published_creatives: number;
    views: number;
  };
  products?: Array<{
    id: string;
    name: string;
    creatives: number;
    live: number;
    cover_url: string | null;
  }>;
}

interface Channel {
  id: "instagram" | "tiktok" | "youtube";
  label: string;
  connected: boolean;
}

export function HomeScreen({
  onChooseFile,
  onNewPrompt,
  onOpenCampaign,
  onOpenSettings,
  onShowResults,
  dragging,
}: {
  onChooseFile: () => void;
  onNewPrompt: () => void;
  onOpenCampaign?: (campaignId: string) => void;
  onOpenSettings: (tab?: "platforms") => void;
  onShowResults: () => void;
  dragging: boolean;
}) {
  const [home, setHome] = useState<HomePayload | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/home", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not reach the workspace");
      setHome(data as HomePayload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach the workspace");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/platforms", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { platforms?: Channel[] };
        if (!cancelled && Array.isArray(data.platforms)) {
          setChannels(data.platforms);
        }
      } catch {
        // Channel status is optional on initial paint.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const instagram = channels.find((channel) => channel.id === "instagram");
  const products = home?.products ?? [];
  const totals = home?.totals;

  return (
    <div className="roam-home mx-auto flex w-full max-w-[920px] mt-6 gap-y-3 flex-1 flex-col items-center justify-center py-4 text-center sm:py-6">
      <h1 className="flex items-center justify-center gap-2 text-3xl leading-[1.08] font-semibold tracking-[-0.04em] sm:text-5xl">
        <span>
          What are we{" "}
          <span className="bg-gradient-to-r from-primary via-primary to-fuchsia-400 bg-clip-text text-transparent">
            growing?
          </span>
        </span>
        <Sparkles
          aria-hidden="true"
          className="mb-auto mt-1 size-4 shrink-0 text-primary sm:size-5"
        />
      </h1>
      <p className="mt-3 max-w-[580px] text-sm leading-6 text-muted-foreground sm:text-base">
        Add a product photo, paste a link, or tell Roam what you have in mind.
        We&apos;ll turn it into social creative for your review.
      </p>

      <section
        aria-label="Add product media"
        className={`roam-drop-card relative isolate mt-6 w-full overflow-hidden rounded-2xl border px-4 py-6 transition-colors sm:mt-8 sm:rounded-3xl sm:px-8 sm:py-8 ${
          dragging
            ? "border-primary bg-primary/10"
            : "border-primary/15 bg-card/60"
        }`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_15%_90%,color-mix(in_oklch,var(--primary)_11%,transparent),transparent_42%),radial-gradient(ellipse_at_85%_10%,color-mix(in_oklch,var(--ring)_10%,transparent),transparent_40%)]"
        />
        <div className="pointer-events-none absolute -left-3 top-1/2 hidden -translate-y-1/2 -rotate-6 space-y-2 opacity-70 sm:block">
          <div className="h-20 w-16 rounded-lg border border-border/70 bg-background/80 p-2 shadow-lg">
            <div className="h-11 rounded bg-primary/15" />
            <div className="mt-1.5 h-1 w-8 rounded bg-muted-foreground/20" />
            <div className="mt-1 h-1 w-6 rounded bg-muted-foreground/15" />
          </div>
          <div className="ml-3 h-14 w-12 rounded-lg border border-border/70 bg-background/80 p-1.5 shadow-lg">
            <div className="h-8 rounded bg-fuchsia-400/15" />
          </div>
        </div>
        <div className="pointer-events-none absolute -right-3 top-1/2 hidden -translate-y-1/2 rotate-6 space-y-2 opacity-70 sm:block">
          <div className="ml-4 h-14 w-16 rounded-lg border border-border/70 bg-background/80 p-2 shadow-lg">
            <div className="h-full rounded bg-sky-400/15" />
          </div>
          <div className="h-20 w-20 rounded-lg border border-border/70 bg-background/80 p-2 shadow-lg">
            <div className="flex h-full items-start gap-1">
              <div className="size-7 rounded bg-primary/15" />
              <div className="flex-1 space-y-1 pt-1">
                <div className="h-1 rounded bg-muted-foreground/20" />
                <div className="h-1 w-3/4 rounded bg-muted-foreground/15" />
              </div>
            </div>
          </div>
        </div>

        <div className="relative mx-auto flex max-w-[520px] flex-col items-center">
          <div className="relative flex size-16 items-center justify-center rounded-2xl border border-primary/20 bg-background/80 text-primary shadow-sm sm:size-[72px]">
            <ImagePlus className="size-8 sm:size-9" strokeWidth={1.6} />
            <span className="absolute -bottom-2 -right-2 flex size-8 items-center justify-center rounded-full border border-background bg-primary text-primary-foreground shadow-sm">
              <Link2 className="size-4" />
            </span>
          </div>
          <p className="mt-5 text-sm font-medium sm:text-base">
            Paste or drop a product image, or add media or a link below
          </p>
          <Button className="mt-4 w-full max-w-[340px]" onClick={onChooseFile}>
            <Upload className="size-4" />
            Add product media
          </Button>

          <button
            type="button"
            onClick={() => onOpenSettings("platforms")}
            className="mt-3 inline-flex min-h-8 items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${
                instagram?.connected ? "bg-measured" : "bg-primary"
              }`}
            />
            {instagram?.connected
              ? "Instagram connected"
              : "Connect Instagram"}
          </button>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {[
              ["Instagram", "bg-fuchsia-500"],
              ["TikTok", "bg-foreground"],
              ["YouTube Shorts", "bg-red-500"],
              ["Ad creative", "bg-primary"],
            ].map(([label, color]) => (
              <span
                key={label}
                className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/65 px-2.5 py-1 text-[10px] text-muted-foreground sm:text-[11px]"
              >
                <span className={`size-1.5 rounded-full ${color}`} />
                {label}
              </span>
            ))}
          </div>
        </div>
      </section>

      {(products.length > 0 || (totals && totals.published_creatives > 0)) && (
        <section className="mt-5 w-full text-left sm:mt-6" aria-label="Recent work">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-xs font-medium text-muted-foreground sm:text-sm">
              Pick up where you left off
            </h2>
            {totals && totals.published_creatives > 0 && (
              <button
                type="button"
                onClick={onShowResults}
                className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                See what&apos;s live
                <ArrowRight className="size-3" />
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {products.slice(0, 3).map((product) => (
              <button
                key={product.id}
                type="button"
                onClick={() => onOpenCampaign?.(product.id)}
                disabled={!onOpenCampaign}
                className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl border border-border/70 bg-card/55 px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-card disabled:cursor-default"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Sparkles className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {product.name}
                  </span>
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {product.creatives} creative
                    {product.creatives === 1 ? "" : "s"}
                  </span>
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={onNewPrompt}
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
            >
              <Plus className="size-3.5" />
              New prompt
            </button>
          </div>
        </section>
      )}

      {products.length === 0 && (
        <button
          type="button"
          onClick={onNewPrompt}
          className="mt-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <Plus className="size-3.5" />
          Start with a prompt instead
        </button>
      )}

      {error && (
        <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
