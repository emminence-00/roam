"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Clock,
  Film,
  Link2,
  Loader2,
  RefreshCw,
  Sparkles,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AgentAvatar } from "@/components/roam/agent-avatar";

interface HomePayload {
  model?: {
    provider: string;
    copy_model: string;
    vision_model: string;
  };
  autonomy?: {
    kill_switch: boolean;
    daily_post_cap: number;
    daily_token_budget: number;
    cron_configured: boolean;
    jobs: Array<{
      id: string;
      name: string;
      detail: string;
      cadence: string;
      enabled: boolean;
    }>;
  };
  totals: {
    campaigns: number;
    creatives: number;
    draft_creatives: number;
    published_creatives: number;
    views: number;
  };
  activity?: Array<{
    id: string;
    source: string;
    summary: string;
    created_at: string;
  }>;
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

const STARTER_ACTIONS = [
  {
    label: "Make a 9:16 video reel",
    icon: Film,
    prompt:
      "Create a 9:16 vertical reel script with delayed-reveal tease, reveal, and payoff, plus a rendered MP4 reel for Instagram, TikTok, and YouTube Shorts.",
  },
  {
    label: "Remix a product URL",
    icon: Link2,
    prompt:
      "Remix this product page into Instagram, TikTok, and YouTube ads with distinct angles: https://",
  },
  {
    label: "Launch organic ad batch",
    icon: Sparkles,
    prompt:
      "Write 2 distinct organic ad variants per platform using different persuasion frameworks and render ready-to-publish creatives.",
  },
];

/**
 * The agent's welcome surface.
 *
 * Keeps the hero focused on one action while surfacing Roam's autonomous
 * background loop, connected channels, and recent work so the agent feels alive.
 */
export function HomeScreen({
  onChooseFile,
  onPrefillPrompt,
  onOpenCampaign,
  onOpenSettings,
  onShowResults,
}: {
  onChooseFile: () => void;
  onPrefillPrompt?: (prompt: string) => void;
  onOpenCampaign?: (campaignId: string) => void;
  onOpenSettings: (tab?: "platforms") => void;
  onShowResults: () => void;
}) {
  const [home, setHome] = useState<HomePayload | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/home", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not reach the workspace");
      setHome(data as HomePayload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach the workspace");
    } finally {
      setLoading(false);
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

  const missing = channels.filter((channel) => !channel.connected);
  const connected = channels.filter((channel) => channel.connected);
  const totals = home?.totals;
  const jobs = home?.autonomy?.jobs ?? [];
  const products = home?.products ?? [];

  return (
    <div className="mx-auto flex w-full max-w-[780px] flex-1 flex-col items-center justify-center py-8 text-center">
      <div className="flex w-full max-w-[580px] items-center gap-2 text-xs text-muted-foreground">
        <AgentAvatar size={18} />
        <span className="font-medium text-foreground">roam</span>
        <span className="font-mono text-[10px]">
          {loading
            ? "checking workspace"
            : home?.autonomy?.kill_switch
              ? "paused (kill switch)"
              : "autonomous loop ready"}
        </span>
        {connected.length > 0 && (
          <div className="hidden items-center gap-1 sm:flex">
            {connected.map((ch) => (
              <Badge
                key={ch.id}
                variant="outline"
                className="border-measured/40 bg-measured/10 font-mono text-[10px] text-measured"
              >
                {ch.label}
              </Badge>
            ))}
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-6 px-1.5"
          onClick={load}
          disabled={loading}
          aria-label="Refresh workspace"
        >
          {loading ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <RefreshCw className="size-3" />
          )}
        </Button>
      </div>

      <h1 className="mt-6 font-display text-4xl leading-[1.08] font-bold tracking-tight sm:text-5xl">
        Give me a product.
        <br />
        I will do the rest.
        <span aria-hidden className="roam-cursor" />
      </h1>

      <p className="mt-4 max-w-[540px] text-sm leading-6 text-muted-foreground">
        Drop a product photo, video, or URL. Roam reads the media, hunts
        platform-native angles, renders ad cards and 9:16 video reels, waits for
        one approval, then measures live numbers and drafts the next challenger.
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
        <Button onClick={onChooseFile} className="shadow-pixel">
          <Upload className="size-4" />
          Drop a product photo
        </Button>
        {totals && totals.published_creatives > 0 && (
          <Button variant="outline" onClick={onShowResults}>
            See what is live ({totals.views} views)
            <ArrowRight className="size-4" />
          </Button>
        )}
        {missing.length > 0 && (
          <Button variant="outline" onClick={() => onOpenSettings("platforms")}>
            Connect {missing[0].label}
          </Button>
        )}
      </div>

      {/* Starter modes for quick agent runs without guessing what to type */}
      {onPrefillPrompt && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
          {STARTER_ACTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => onPrefillPrompt(item.prompt)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-muted-foreground shadow-pixel-sm transition-[transform,box-shadow,color,border-color] duration-100 hover:border-primary hover:text-foreground active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
              >
                <Icon className="size-3.5 text-primary" />
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Autonomous background loop visibility */}
      {jobs.length > 0 && (
        <div className="mt-7 grid w-full max-w-[680px] gap-2 text-left sm:grid-cols-3">
          {jobs.map((job) => (
            <div
              key={job.id}
              className="rounded-md border border-border bg-card p-2.5"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-medium text-foreground">
                  {job.name}
                </span>
                <span
                  className={`inline-flex items-center gap-1 font-mono text-[10px] ${
                    job.enabled ? "text-measured" : "text-muted-foreground"
                  }`}
                >
                  <Clock className="size-2.5" />
                  {job.cadence}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                {job.detail}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Recent products so the user can resume work in one click */}
      {products.length > 0 && onOpenCampaign && (
        <div className="mt-5 flex w-full max-w-[680px] flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card/70 px-3 py-2 text-left">
          <span className="font-mono text-[11px] text-muted-foreground">
            Resume product:
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {products.slice(0, 3).map((product) => (
              <button
                key={product.id}
                type="button"
                onClick={() => onOpenCampaign(product.id)}
                className="inline-flex items-center gap-1.5 rounded border border-border bg-background px-2 py-1 text-[11px] transition-colors hover:border-primary"
              >
                <span className="max-w-[140px] truncate font-medium">
                  {product.name}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {product.creatives} ads
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="mt-4 font-mono text-[11px] text-muted-foreground">
        photos, video or URLs · drag anywhere · press / to focus · ⌘K commands
      </p>

      {error && (
        <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
