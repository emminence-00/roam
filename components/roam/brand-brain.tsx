"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import type { AdStyle, BrandProfile } from "@/lib/types";

const STYLES: Array<{ id: AdStyle | ""; label: string }> = [
  { id: "", label: "No default" },
  { id: "editorial", label: "Editorial" },
  { id: "swiss", label: "Swiss" },
  { id: "noir", label: "Noir" },
  { id: "bold", label: "Bold" },
];

function joinList(value?: string[]): string {
  return (value ?? []).join(", ");
}

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Brand Brain editor (adapted from OpenAdKit's Brand Brain and Easel's account
 * persona). This is the persistent context the agent uses for every campaign,
 * so the account keeps one voice instead of sounding like a different brand
 * each time.
 */
export function BrandBrainPanel({
  profile,
  onChange,
}: {
  profile: BrandProfile;
  onChange: (profile: BrandProfile) => void;
}) {
  const [url, setUrl] = useState(profile.website ?? "");
  const [importing, setImporting] = useState(false);

  function patch(update: Partial<BrandProfile>) {
    onChange({ ...profile, ...update });
  }

  async function importFromUrl() {
    const target = url.trim();
    if (!target) {
      toast.error("Paste a website URL first");
      return;
    }
    setImporting(true);
    try {
      const res = await fetch("/api/brand/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target }),
      });
      const data = (await res.json()) as {
        profile?: BrandProfile;
        source_title?: string;
        error?: string;
      };
      if (!res.ok || !data.profile) {
        throw new Error(data.error ?? "Could not build a Brand Brain");
      }
      onChange({ ...profile, ...data.profile });
      toast.success(
        data.source_title
          ? `Brand Brain drafted from ${data.source_title}`
          : "Brand Brain drafted"
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="space-y-3 rounded-md border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-foreground">Brand Brain</p>
          <p className="text-[11px] leading-4 text-muted-foreground">
            Persistent account context. Every campaign inherits this voice,
            audience and guardrails.
          </p>
        </div>
        <span className="font-mono text-[10px] text-muted-foreground">
          {profile.name ? "active" : "not set"}
        </span>
      </div>

      <div className="flex gap-2">
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://yourbrand.com"
          className="h-9 text-xs"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void importFromUrl()}
          disabled={importing}
          className="shrink-0"
        >
          {importing ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="mr-1.5 h-3.5 w-3.5" />
          )}
          Draft from site
        </Button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted-foreground">
            Brand / account name
          </span>
          <Input
            value={profile.name ?? ""}
            onChange={(e) => patch({ name: e.target.value })}
            className="h-9 text-xs"
            placeholder="e.g. Northline Coffee"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted-foreground">
            Default CTA
          </span>
          <Input
            value={profile.primary_cta ?? ""}
            onChange={(e) => patch({ primary_cta: e.target.value })}
            className="h-9 text-xs"
            placeholder="Save this for your next trip"
          />
        </label>
      </div>

      <label className="space-y-1 block">
        <span className="text-[11px] font-medium text-muted-foreground">
          Positioning
        </span>
        <Textarea
          rows={2}
          value={profile.positioning ?? ""}
          onChange={(e) => patch({ positioning: e.target.value })}
          className="text-xs"
          placeholder="What the account stands for, who it is for, and why it is different."
        />
      </label>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted-foreground">
            Audience
          </span>
          <Input
            value={profile.audience ?? ""}
            onChange={(e) => patch({ audience: e.target.value })}
            className="h-9 text-xs"
            placeholder="Time-poor home baristas"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted-foreground">
            Voice
          </span>
          <Input
            value={profile.voice ?? ""}
            onChange={(e) => patch({ voice: e.target.value })}
            className="h-9 text-xs"
            placeholder="Warm, specific, never salesy"
          />
        </label>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted-foreground">
            Content pillars (comma separated)
          </span>
          <Input
            value={joinList(profile.content_pillars)}
            onChange={(e) =>
              patch({ content_pillars: splitList(e.target.value).slice(0, 6) })
            }
            className="h-9 text-xs"
            placeholder="rituals, gear tests, morning routines"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted-foreground">
            Preferred hashtags (comma separated)
          </span>
          <Input
            value={joinList(profile.hashtags)}
            onChange={(e) =>
              patch({
                hashtags: splitList(e.target.value)
                  .map((tag) => tag.replace(/^#+/, "").toLowerCase())
                  .slice(0, 15),
              })
            }
            className="h-9 text-xs"
            placeholder="homeespresso, slowmornings"
          />
        </label>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted-foreground">
            Banned words (comma separated)
          </span>
          <Input
            value={joinList(profile.banned_words)}
            onChange={(e) =>
              patch({ banned_words: splitList(e.target.value).slice(0, 20) })
            }
            className="h-9 text-xs"
            placeholder="cheap, hack, guilt-free"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] font-medium text-muted-foreground">
            Default visual style
          </span>
          <select
            value={profile.visual_style ?? ""}
            onChange={(e) =>
              patch({ visual_style: (e.target.value || undefined) as AdStyle | undefined })
            }
            className="h-9 w-full rounded-md border border-input bg-card px-2 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
          >
            {STYLES.map((style) => (
              <option key={style.id} value={style.id}>
                {style.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="space-y-1 block">
        <span className="text-[11px] font-medium text-muted-foreground">
          Website
        </span>
        <Input
          value={profile.website ?? ""}
          onChange={(e) => patch({ website: e.target.value })}
          className="h-9 text-xs"
          placeholder="https://yourbrand.com"
        />
      </label>
    </section>
  );
}
