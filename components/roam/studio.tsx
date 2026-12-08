"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Download,
  Eye,
  ImagePlus,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import type {
  Asset,
  Campaign,
  Creative,
  SocialPlatform,
} from "@/lib/types";

const PLATFORMS: SocialPlatform[] = ["instagram", "tiktok", "youtube"];

const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

interface CampaignSummary extends Campaign {
  asset_count: number;
  creative_count: number;
  published_count: number;
}

const EMPTY_FORM = {
  name: "",
  product_name: "",
  product_url: "",
  offer: "",
  price: "",
  audience: "",
  brand_voice: "",
  goal: "",
  notes: "",
};

export function StudioPanel() {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [creatives, setCreatives] = useState<Creative[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [targetPlatforms, setTargetPlatforms] = useState<SocialPlatform[]>([
    "instagram",
    "tiktok",
  ]);
  const [variants, setVariants] = useState(2);
  const [notes, setNotes] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => campaigns.find((c) => c.id === selectedId) ?? null,
    [campaigns, selectedId]
  );

  const campaignAssets = useMemo(
    () => assets.filter((a) => a.campaign_id === selectedId),
    [assets, selectedId]
  );
  const campaignCreatives = useMemo(
    () => creatives.filter((c) => c.campaign_id === selectedId),
    [creatives, selectedId]
  );

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/campaigns", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        campaigns?: CampaignSummary[];
        assets?: Asset[];
        creatives?: Creative[];
      };
      setCampaigns(data.campaigns ?? []);
      setAssets(data.assets ?? []);
      setCreatives(data.creatives ?? []);
      if (!selectedId && data.campaigns?.length) {
        setSelectedId(data.campaigns[0].id);
      }
    } catch {
      // keep the last known state
    }
  }, [selectedId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function createCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.product_name.trim()) {
      toast.error("Name and product are required");
      return;
    }
    setBusy("campaign");
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not create campaign");
      setForm({ ...EMPTY_FORM });
      setShowForm(false);
      setSelectedId(data.campaign.id);
      toast.success("Campaign created");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create campaign");
    } finally {
      setBusy(null);
    }
  }

  async function uploadFile(file: File) {
    if (!selectedId) {
      toast.error("Pick a campaign first");
      return;
    }
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("campaign_id", selectedId);
      const res = await fetch("/api/assets/upload", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      toast.success(`Uploaded ${data.asset.filename}`);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function generateAds() {
    if (!selected) return;
    if (targetPlatforms.length === 0) {
      toast.error("Pick at least one platform");
      return;
    }
    const assetId = campaignAssets[0]?.id ?? null;
    setBusy("generate");
    try {
      const res = await fetch("/api/creatives", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campaign_id: selected.id,
          asset_id: assetId,
          platforms: targetPlatforms,
          variants,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Generation failed");
      toast.success(`${data.creatives.length} creatives generated`);
      setNotes("");
      await refresh();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Generation failed. Check the LLM provider in Settings."
      );
    } finally {
      setBusy(null);
    }
  }

  async function patchCreative(id: string, patch: Record<string, unknown>) {
    try {
      const res = await fetch(`/api/creatives/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Update failed");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function renderAd(id: string, format: string) {
    setBusy(`render-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Render failed");
      toast.success("Ad image rendered");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Render failed");
    } finally {
      setBusy(null);
    }
  }

  async function publishCreative(id: string) {
    setBusy(`publish-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Publishing failed");
      toast.success("Published");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Publishing failed");
    } finally {
      setBusy(null);
    }
  }

  async function fetchMetrics(id: string) {
    setBusy(`metrics-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/analytics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ window: "24h" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "No metrics yet");
      toast.success(
        `Views ${data.metric?.data_json?.views ?? 0} · likes ${
          data.metric?.data_json?.likes ?? 0
        }`
      );
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No metrics yet");
    } finally {
      setBusy(null);
    }
  }

  async function removeCreative(id: string) {
    try {
      const res = await fetch(`/api/creatives/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-4 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-bold">Studio</h1>
          <p className="text-xs text-muted-foreground">
            Upload the product, generate organic ads, render them, publish.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => setShowForm((v) => !v)}
          disabled={busy === "campaign"}
        >
          <Plus className="size-4" />
          New campaign
        </Button>
      </div>

      {showForm && (
        <form
          onSubmit={createCampaign}
          className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-2"
        >
          <Input
            placeholder="Campaign name (e.g. Spring launch)"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <Input
            placeholder="Product name"
            value={form.product_name}
            onChange={(e) => setForm({ ...form, product_name: e.target.value })}
          />
          <Input
            placeholder="Product URL"
            value={form.product_url}
            onChange={(e) => setForm({ ...form, product_url: e.target.value })}
          />
          <Input
            placeholder="Offer (e.g. 20% off this week)"
            value={form.offer}
            onChange={(e) => setForm({ ...form, offer: e.target.value })}
          />
          <Input
            placeholder="Price"
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
          />
          <Input
            placeholder="Audience (who buys this)"
            value={form.audience}
            onChange={(e) => setForm({ ...form, audience: e.target.value })}
          />
          <Input
            placeholder="Brand voice (e.g. direct, no hype)"
            value={form.brand_voice}
            onChange={(e) => setForm({ ...form, brand_voice: e.target.value })}
          />
          <Input
            placeholder="Goal (e.g. drive signups)"
            value={form.goal}
            onChange={(e) => setForm({ ...form, goal: e.target.value })}
          />
          <div className="sm:col-span-2">
            <Textarea
              rows={2}
              placeholder="Anything else the writer should know (claims to avoid, proof points...)"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={busy === "campaign"}>
              {busy === "campaign" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              Create campaign
            </Button>
            <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <aside className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Campaigns
          </p>
          {campaigns.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No campaigns yet. Create one to start.
            </p>
          )}
          {campaigns.map((campaign) => (
            <button
              key={campaign.id}
              type="button"
              onClick={() => setSelectedId(campaign.id)}
              className={`w-full rounded-md border px-2.5 py-2 text-left text-xs transition-colors ${
                campaign.id === selectedId
                  ? "border-primary bg-primary/10"
                  : "border-border hover:bg-muted"
              }`}
            >
              <span className="block font-medium">{campaign.name}</span>
              <span className="text-[11px] text-muted-foreground">
                {campaign.product_name} · {campaign.creative_count} creatives
                {campaign.published_count > 0
                  ? ` · ${campaign.published_count} live`
                  : ""}
              </span>
            </button>
          ))}
        </aside>

        <div className="space-y-4">
          {!selected ? (
            <div className="rounded-md border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              Pick a campaign or create one.
            </div>
          ) : (
            <>
              <section className="rounded-md border border-border bg-card p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold">
                      {selected.name}
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {selected.product_name}
                      {selected.offer ? ` · ${selected.offer}` : ""}
                      {selected.audience ? ` · for ${selected.audience}` : ""}
                    </p>
                  </div>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {selected.creative_count} creatives
                  </Badge>
                </div>

                <div className="mt-3">
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Media
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={fileInput}
                      type="file"
                      accept="image/*,video/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) uploadFile(file);
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => fileInput.current?.click()}
                      disabled={uploading}
                    >
                      {uploading ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Upload className="size-4" />
                      )}
                      Upload photo or video
                    </Button>
                    <span className="text-[11px] text-muted-foreground">
                      JPG/PNG/WebP or MP4/MOV/WebM, up to 200 MB
                    </span>
                  </div>

                  {campaignAssets.length > 0 && (
                    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {campaignAssets.map((asset) => (
                        <div
                          key={asset.id}
                          className="overflow-hidden rounded-md border border-border bg-muted/40"
                        >
                          {asset.kind === "image" ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={asset.public_url}
                              alt={asset.filename}
                              className="h-24 w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-24 items-center justify-center text-[11px] text-muted-foreground">
                              video
                            </div>
                          )}
                          <p className="truncate px-1.5 py-1 text-[10px] text-muted-foreground">
                            {asset.filename}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-border pt-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Platforms
                    </label>
                    <div className="flex gap-1.5">
                      {PLATFORMS.map((platform) => (
                        <button
                          key={platform}
                          type="button"
                          onClick={() =>
                            setTargetPlatforms((prev) =>
                              prev.includes(platform)
                                ? prev.filter((p) => p !== platform)
                                : [...prev, platform]
                            )
                          }
                          className={`rounded-md border px-2 py-1 text-[11px] ${
                            targetPlatforms.includes(platform)
                              ? "border-primary bg-primary/15 text-primary"
                              : "border-border text-muted-foreground"
                          }`}
                        >
                          {PLATFORM_LABEL[platform]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Variants per platform
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={4}
                      value={variants}
                      onChange={(e) =>
                        setVariants(Math.min(4, Math.max(1, Number(e.target.value) || 1)))
                      }
                      className="h-8 w-20"
                    />
                  </div>
                  <div className="min-w-[180px] flex-1 space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Direction (optional)
                    </label>
                    <Input
                      placeholder="e.g. lead with the price drop"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="h-8"
                    />
                  </div>
                  <Button onClick={generateAds} disabled={busy === "generate"}>
                    {busy === "generate" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Sparkles className="size-4" />
                    )}
                    Generate ads
                  </Button>
                </div>
              </section>

              {campaignCreatives.length === 0 ? (
                <div className="rounded-md border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                  No creatives yet. Upload media and press Generate ads.
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {campaignCreatives.map((creative) => {
                    const rendered = creative.payload.rendered_url as
                      | string
                      | undefined;
                    return (
                      <article
                        key={creative.id}
                        className="space-y-2 rounded-md border border-border bg-card p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <Badge variant="secondary" className="text-[10px]">
                              {PLATFORM_LABEL[creative.platform]}
                            </Badge>
                            <Badge
                              variant={
                                creative.status === "published" ? "default" : "outline"
                              }
                              className="text-[10px]"
                            >
                              {creative.status}
                            </Badge>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              v{creative.variant}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label="Delete creative"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => removeCreative(creative.id)}
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>

                        {rendered && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={rendered}
                            alt="Rendered ad"
                            className="w-full rounded-md border border-border"
                          />
                        )}

                        <Input
                          value={creative.payload.hook ?? ""}
                          onChange={(e) =>
                            patchCreative(creative.id, {
                              payload: { hook: e.target.value },
                            })
                          }
                          className="h-8 text-xs font-medium"
                        />
                        <Textarea
                          rows={4}
                          value={creative.payload.caption ?? ""}
                          onChange={(e) =>
                            patchCreative(creative.id, {
                              payload: { caption: e.target.value },
                            })
                          }
                          className="text-xs"
                        />

                        {creative.platform === "youtube" && (
                          <Input
                            placeholder="YouTube title"
                            value={creative.payload.youtube_title ?? ""}
                            onChange={(e) =>
                              patchCreative(creative.id, {
                                payload: { youtube_title: e.target.value },
                              })
                            }
                            className="h-8 text-xs"
                          />
                        )}

                        {(creative.payload.hashtags ?? []).length > 0 && (
                          <p className="text-[11px] text-muted-foreground">
                            {(creative.payload.hashtags ?? []).join(" ")}
                          </p>
                        )}

                        {creative.payload.script ? (
                          <details className="text-[11px] text-muted-foreground">
                            <summary className="cursor-pointer">Script</summary>
                            <pre className="mt-1 whitespace-pre-wrap font-sans">
                              {creative.payload.script}
                            </pre>
                          </details>
                        ) : null}

                        <div className="flex flex-wrap gap-1.5 border-t border-border pt-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => renderAd(creative.id, "story")}
                            disabled={busy === `render-${creative.id}`}
                          >
                            <Wand2 className="size-3.5" />
                            Render 9:16
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => renderAd(creative.id, "feed")}
                            disabled={busy === `render-${creative.id}`}
                          >
                            <ImagePlus className="size-3.5" />
                            1:1
                          </Button>
                          {creative.status !== "published" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                patchCreative(creative.id, { status: "approved" })
                              }
                            >
                              <Eye className="size-3.5" />
                              Approve
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => fetchMetrics(creative.id)}
                              disabled={busy === `metrics-${creative.id}`}
                            >
                              <Eye className="size-3.5" />
                              Fetch metrics
                            </Button>
                          )}
                          <Button
                            size="sm"
                            onClick={() => publishCreative(creative.id)}
                            disabled={busy === `publish-${creative.id}`}
                          >
                            {busy === `publish-${creative.id}` ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Upload className="size-3.5" />
                            )}
                            Publish
                          </Button>
                          {rendered && (
                            <a
                              href={rendered}
                              download
                              className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-accent"
                            >
                              <Download className="size-3.5" />
                              PNG
                            </a>
                          )}
                        </div>

                        {creative.post_url && (
                          <a
                            href={creative.post_url}
                            target="_blank"
                            rel="noreferrer"
                            className="block text-[11px] text-primary underline"
                          >
                            View live post
                          </a>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
