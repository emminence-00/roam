"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowRight,
  Brain,
  Check,
  ChevronDown,
  Loader2,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { brandBrief } from "@/lib/creative/brand";
import type { AdStyle, BrandProfile } from "@/lib/types";

const STYLES: Array<{ id: AdStyle | ""; label: string; hint: string }> = [
  { id: "", label: "None", hint: "Agent picks" },
  { id: "editorial", label: "Editorial", hint: "Calm, magazine" },
  { id: "swiss", label: "Swiss", hint: "Grid, type-led" },
  { id: "noir", label: "Noir", hint: "High contrast" },
  { id: "bold", label: "Bold", hint: "Loud color" },
];

const CORE_FIELDS: Array<{ key: keyof BrandProfile; label: string }> = [
  { key: "name", label: "Brand name" },
  { key: "positioning", label: "Positioning" },
  { key: "audience", label: "Audience" },
  { key: "voice", label: "Voice" },
  { key: "primary_cta", label: "Default CTA" },
  { key: "content_pillars", label: "Content pillars" },
  { key: "hashtags", label: "Hashtags" },
];

function hasValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * A compact tag editor.
 *
 * Comma-separated text inputs force the user to parse their own list and make
 * it easy to leave a trailing empty item. Chips show exactly what the agent
 * will receive and let each entry be removed in one click.
 */
function ChipInput({
  label,
  value,
  onChange,
  placeholder,
  max,
  hint,
  normalize,
}: {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  max: number;
  hint?: string;
  normalize?: (raw: string) => string;
}) {
  const [draft, setDraft] = useState("");

  function commit(raw: string) {
    const parts = raw
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      setDraft("");
      return;
    }
    const next = [...value];
    for (const part of parts) {
      const cleaned = (normalize ? normalize(part) : part).trim();
      if (!cleaned) continue;
      if (next.some((item) => item.toLowerCase() === cleaned.toLowerCase())) {
        continue;
      }
      if (next.length >= max) break;
      next.push(cleaned);
    }
    onChange(next);
    setDraft("");
  }

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium text-foreground">{label}</span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {value.length}/{max}
        </span>
      </div>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-input bg-card p-1.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/25">
        {value.map((item) => (
          <span
            key={item}
            className="inline-flex items-center gap-1 rounded border border-border bg-muted px-1.5 py-0.5 text-[11px] text-foreground"
          >
            {item}
            <button
              type="button"
              aria-label={`Remove ${item}`}
              onClick={() => onChange(value.filter((current) => current !== item))}
              className="text-muted-foreground hover:text-destructive"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          value={draft}
          aria-label={`Add ${label.toLowerCase()}`}
          onChange={(e) => {
            if (e.target.value.includes(",")) {
              commit(e.target.value);
              return;
            }
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              commit(draft);
            } else if (e.key === "Backspace" && !draft && value.length > 0) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => {
            if (draft.trim()) commit(draft);
          }}
          placeholder={value.length === 0 ? placeholder : undefined}
          disabled={value.length >= max}
          className="min-w-[7rem] flex-1 bg-transparent px-1 py-0.5 text-xs text-foreground outline-none placeholder:text-muted-foreground disabled:hidden"
        />
        {value.length < max && (
          <button
            type="button"
            aria-label={`Add ${label.toLowerCase()}`}
            onClick={() => commit(draft)}
            className="ml-auto text-muted-foreground hover:text-primary"
          >
            <Plus className="size-3.5" />
          </button>
        )}
      </div>
      {hint && (
        <p className="text-[10px] leading-4 text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

/**
 * Brand Brain editor.
 *
 * The persistent context the agent uses for every campaign, so the account
 * keeps one voice instead of sounding like a different brand each time.
 *
 * Layout is intentionally import-first: most people have a website but do not
 * want to write a positioning statement from scratch, so the site draft is the
 * primary action and the manual fields are the review step.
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
  const [showPreview, setShowPreview] = useState(false);

  const filled = CORE_FIELDS.filter((field) => hasValue(profile[field.key])).length;
  const total = CORE_FIELDS.length;
  const percent = Math.round((filled / total) * 100);
  const active = hasValue(profile.name) && hasValue(profile.voice);
  const status = active ? "Active" : filled > 0 ? "Draft" : "Not set up";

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
      setUrl(target);
      setShowPreview(true);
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

  const brief = brandBrief(profile);

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <header className="flex items-start gap-3 border-b border-border bg-muted/30 p-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-md border border-primary/40 bg-primary/10 text-primary">
          <Brain className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground">Brand Brain</h3>
            <Badge
              variant={active ? "secondary" : "outline"}
              className="gap-1 text-[10px]"
            >
              {active ? (
                <Check className="size-2.5 text-measured" />
              ) : (
                <span className="size-1.5 rounded-full bg-muted-foreground/60" />
              )}
              {status}
            </Badge>
          </div>
          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
            The voice, audience and guardrails every campaign inherits.
          </p>
        </div>
      </header>

      <div className="space-y-4 p-3">
        {/* Import-first entry point */}
        <div className="rounded-md border border-dashed border-primary/40 bg-primary/[0.04] p-3">
          <div className="flex items-center gap-1.5">
            <Sparkles className="size-3.5 text-primary" />
            <span className="text-xs font-medium text-foreground">
              Draft it from your website
            </span>
          </div>
          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
            Paste a public URL and the agent fills in positioning, audience,
            voice, pillars and hashtags. You review everything before saving.
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void importFromUrl();
                }
              }}
              placeholder="https://yourbrand.com"
              className="h-9 flex-1 text-xs"
              aria-label="Brand website URL"
            />
            <Button
              type="button"
              size="sm"
              onClick={() => void importFromUrl()}
              disabled={importing}
              className="shrink-0"
            >
              {importing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              {importing ? "Reading site…" : "Draft from site"}
            </Button>
          </div>
        </div>

        {/* Completeness */}
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between text-[11px]">
            <span className="font-medium text-foreground">Profile strength</span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {filled}/{total}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${percent}%` }}
            />
          </div>
          {!active && (
            <p className="text-[10px] leading-4 text-muted-foreground">
              Add a brand name and voice to activate the Brand Brain. Until then
              the agent writes in a neutral voice.
            </p>
          )}
        </div>

        {/* The basics */}
        <div className="space-y-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            The basics
          </p>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-foreground">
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
              <span className="text-[11px] font-medium text-foreground">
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

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-foreground">
              Positioning
            </span>
            <Textarea
              rows={2}
              maxLength={320}
              value={profile.positioning ?? ""}
              onChange={(e) => patch({ positioning: e.target.value })}
              className="text-xs"
              placeholder="What the account stands for, who it is for, and why it is different."
            />
            <span
              aria-hidden
              className="block text-right font-mono text-[10px] text-muted-foreground"
            >
              {(profile.positioning ?? "").length}/320
            </span>
          </label>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-foreground">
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
              <span className="text-[11px] font-medium text-foreground">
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
        </div>

        {/* Content engine */}
        <div className="space-y-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Content engine
          </p>
          <ChipInput
            label="Content pillars"
            value={profile.content_pillars ?? []}
            onChange={(content_pillars) => patch({ content_pillars })}
            placeholder="rituals, gear tests, morning routines"
            max={6}
            hint="Recurring themes the agent rotates through. Press Enter to add."
          />
          <ChipInput
            label="Preferred hashtags"
            value={profile.hashtags ?? []}
            onChange={(hashtags) => patch({ hashtags })}
            placeholder="homeespresso, slowmornings"
            max={15}
            normalize={(raw) => raw.replace(/^#+/, "").toLowerCase().replace(/\s+/g, "")}
            hint="Stored without the #. The agent uses a few per post."
          />
          <ChipInput
            label="Banned words"
            value={profile.banned_words ?? []}
            onChange={(banned_words) => patch({ banned_words })}
            placeholder="cheap, hack, guilt-free"
            max={20}
            hint="Words and phrases the agent must never use."
          />
        </div>

        {/* Visual style */}
        <div className="space-y-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Default visual style
          </p>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
            {STYLES.map((style) => {
              const selected = (profile.visual_style ?? "") === style.id;
              return (
                <button
                  key={style.label}
                  type="button"
                  aria-pressed={selected}
                  onClick={() =>
                    patch({
                      visual_style: style.id === "" ? undefined : style.id,
                    })
                  }
                  className={`rounded-md border px-2 py-1.5 text-left transition-colors ${
                    selected
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-primary/50"
                  }`}
                >
                  <span className="block text-[11px] font-medium">
                    {style.label}
                  </span>
                  <span className="block text-[10px] leading-4 text-muted-foreground">
                    {style.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Website + preview */}
        <div className="space-y-2.5">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-foreground">
              Website
            </span>
            <Input
              value={profile.website ?? ""}
              onChange={(e) => patch({ website: e.target.value })}
              className="h-9 text-xs"
              placeholder="https://yourbrand.com"
            />
          </label>

          <div className="overflow-hidden rounded-md border border-border">
            <button
              type="button"
              onClick={() => setShowPreview((value) => !value)}
              aria-expanded={showPreview}
              className="flex w-full items-center justify-between gap-2 bg-muted/40 px-2.5 py-2 text-left"
            >
              <span className="text-[11px] font-medium text-foreground">
                What the agent sees
              </span>
              <span className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                {brief ? "brief" : "empty"}
                <ChevronDown
                  className={`size-3 transition-transform ${
                    showPreview ? "rotate-180" : ""
                  }`}
                />
              </span>
            </button>
            {showPreview && (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words bg-card p-2.5 font-mono text-[10px] leading-5 text-muted-foreground">
                {brief ||
                  "Nothing yet. Fill in the fields above or draft from your website to give the agent context."}
              </pre>
            )}
          </div>
        </div>

        <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
          <ArrowRight className="size-3 text-primary" />
          Changes apply to new campaigns after you save these settings.
        </p>
      </div>
    </section>
  );
}
