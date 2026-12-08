"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Download,
  Eye,
  ImagePlus,
  Loader2,
  Paperclip,
  Sparkles,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import type {
  CanvasBlock,
  CanvasEvent,
  CanvasMessage,
  CanvasStep,
  VisionNotes,
} from "@/lib/canvas/types";
import type { Asset, Campaign, Creative, SocialPlatform } from "@/lib/types";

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

const STEP_ICON: Record<CanvasStep["status"], string> = {
  pending: "○",
  running: "◐",
  done: "✓",
  error: "✕",
  skipped: "–",
};

function nowId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The agent canvas.
 *
 * One surface instead of three CRUD tabs: the user drops a product photo or
 * types a goal, the agent narrates the real pipeline as it runs, and the
 * artifacts (copy, rendered ad image, approval gate) appear inline.
 */
export function AgentCanvas() {
  const [messages, setMessages] = useState<CanvasMessage[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [targetPlatforms, setTargetPlatforms] = useState<SocialPlatform[]>([
    "instagram",
    "tiktok",
  ]);
  const [variants, setVariants] = useState(2);
  const [running, setRunning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachment, setAttachment] = useState<Asset | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busyCreative, setBusyCreative] = useState<string | null>(null);
  const [newCampaignOpen, setNewCampaignOpen] = useState(false);
  const [newCampaign, setNewCampaign] = useState({
    name: "",
    product_name: "",
    offer: "",
    audience: "",
    product_url: "",
  });

  const fileInput = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const activeCampaign = useMemo(
    () => campaigns.find((c) => c.id === campaignId) ?? null,
    [campaigns, campaignId]
  );

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/campaigns", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { campaigns?: CampaignSummary[] };
      setCampaigns(data.campaigns ?? []);
      if (!campaignId && data.campaigns?.length) {
        setCampaignId(data.campaigns[0].id);
      }
    } catch {
      // keep last known state
    }
  }, [campaignId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  /* ------------------------------------------------------------- mutations */

  function applyEvent(event: CanvasEvent) {
    setMessages((prev) => {
      switch (event.type) {
        case "message":
          return [...prev, event.message];
        case "block":
          return prev.map((msg) =>
            msg.id === event.messageId
              ? { ...msg, blocks: [...msg.blocks, event.block] }
              : msg
          );
        case "step":
          return prev.map((msg) => {
            if (msg.id !== event.messageId) return msg;
            const blocks = [...msg.blocks];
            const stepIndex = blocks.findIndex(
              (block) => block.kind === "steps"
            );
            if (stepIndex === -1) {
              blocks.push({ kind: "steps", steps: [event.step] });
            } else {
              const block = blocks[stepIndex] as Extract<
                CanvasBlock,
                { kind: "steps" }
              >;
              const steps = [...block.steps];
              const existing = steps.findIndex((s) => s.id === event.step.id);
              if (existing === -1) steps.push(event.step);
              else steps[existing] = event.step;
              blocks[stepIndex] = { kind: "steps", steps };
            }
            return { ...msg, blocks };
          });
        default:
          return prev;
      }
    });
  }

  /** Replaces a creative artifact in place after an edit or publish. */
  function replaceCreative(id: string, creative: Creative) {
    setMessages((prev) =>
      prev.map((msg) => ({
        ...msg,
        blocks: msg.blocks.map((block) =>
          block.kind === "creative" && block.creative?.id === id
            ? { ...block, creative }
            : block
        ),
      }))
    );
  }

  async function uploadFile(file: File): Promise<Asset | null> {
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("campaign_id", campaignId ?? "");
      const res = await fetch("/api/assets/upload", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      setAttachment(data.asset as Asset);
      await refresh();
      return data.asset as Asset;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
      return null;
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function runPipeline() {
    if (running) return;
    if (!instruction.trim() && !attachment && !activeCampaign) {
      toast.error("Add a product photo or describe the product first");
      return;
    }
    if (targetPlatforms.length === 0) {
      toast.error("Pick at least one platform");
      return;
    }

    const userText = instruction.trim();
    const userBlocks: CanvasBlock[] = [];
    if (userText) userBlocks.push({ kind: "text", text: userText });
    if (attachment) userBlocks.push({ kind: "attachment", asset: attachment });

    setMessages((prev) => [
      ...prev,
      {
        id: nowId(),
        role: "user",
        createdAt: new Date().toISOString(),
        blocks: userBlocks,
      },
    ]);

    setRunning(true);
    setInstruction("");

    try {
      const res = await fetch("/api/canvas/pipeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campaign_id: campaignId,
          instruction: userText || undefined,
          asset_id: attachment?.id ?? null,
          platforms: targetPlatforms,
          variants,
        }),
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "The pipeline failed to start");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const line = frame.trim();
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            applyEvent(JSON.parse(payload) as CanvasEvent);
          } catch {
            // ignore malformed frame
          }
        }
      }

      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Pipeline failed");
    } finally {
      setRunning(false);
      setAttachment(null);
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
      replaceCreative(id, data.creative as Creative);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function renderAd(id: string, format: string) {
    setBusyCreative(`render-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Render failed");
      replaceCreative(id, data.creative as Creative);
      toast.success("Ad image rendered");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Render failed");
    } finally {
      setBusyCreative(null);
    }
  }

  async function publishCreative(id: string) {
    setBusyCreative(`publish-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Publishing failed");
      replaceCreative(id, data.creative as Creative);
      toast.success(
        data.post_urls?.length
          ? `Published to ${(data.platforms as string[]).join(", ")}`
          : "Published"
      );
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Publishing failed");
    } finally {
      setBusyCreative(null);
    }
  }

  async function fetchMetrics(id: string) {
    setBusyCreative(`metrics-${id}`);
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
      setBusyCreative(null);
    }
  }

  async function createCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!newCampaign.name.trim() || !newCampaign.product_name.trim()) {
      toast.error("Name and product are required");
      return;
    }
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newCampaign),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not create campaign");
      setCampaignId(data.campaign.id);
      setNewCampaignOpen(false);
      setNewCampaign({
        name: "",
        product_name: "",
        offer: "",
        audience: "",
        product_url: "",
      });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create campaign");
    }
  }

  /* ------------------------------------------------------------------ view */

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto flex w-full max-w-[860px] flex-col gap-6">
          {messages.length === 0 && (
            <div className="pt-8 text-center">
              <h1 className="font-display text-3xl font-bold tracking-tight">
                Drop a product. Roam does the rest.
              </h1>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                Add a photo or describe the product. Roam reads the brief,
                studies the image, writes platform-native ads, renders them
                and asks before anything goes live.
              </p>
            </div>
          )}

          {messages.map((msg) => (
            <CanvasBubble
              key={msg.id}
              message={msg}
              busyCreative={busyCreative}
              patchCreative={patchCreative}
              renderAd={renderAd}
              publishCreative={publishCreative}
              fetchMetrics={fetchMetrics}
            />
          ))}

          {running && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/favicon.svg" width={18} height={18} alt="roam" />
              <span className="font-medium text-primary">
                working
                <span aria-hidden className="roam-cursor" />
              </span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer */}
      <footer className="shrink-0 border-t border-border bg-card px-4 py-3">
        <div className="mx-auto w-full max-w-[860px]">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <select
              value={campaignId ?? ""}
              onChange={(e) => setCampaignId(e.target.value || null)}
              className="h-7 rounded-md border border-border bg-background px-2 text-xs"
            >
              <option value="">New campaign</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.product_name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setNewCampaignOpen((v) => !v)}
            >
              {newCampaignOpen ? "Close" : "New campaign"}
            </Button>

            <div className="flex items-center gap-1">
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
                  className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                    targetPlatforms.includes(platform)
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {PLATFORM_LABEL[platform]}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
              variants
              <Input
                type="number"
                min={1}
                max={4}
                value={variants}
                onChange={(e) =>
                  setVariants(
                    Math.min(4, Math.max(1, Number(e.target.value) || 1))
                  )
                }
                className="h-7 w-14 text-xs"
              />
            </label>
          </div>

          {newCampaignOpen && (
            <form
              onSubmit={createCampaign}
              className="mb-2 grid gap-2 rounded-md border border-border bg-background p-3 sm:grid-cols-2"
            >
              <Input
                placeholder="Campaign name"
                value={newCampaign.name}
                onChange={(e) =>
                  setNewCampaign({ ...newCampaign, name: e.target.value })
                }
                className="h-8 text-xs"
              />
              <Input
                placeholder="Product name"
                value={newCampaign.product_name}
                onChange={(e) =>
                  setNewCampaign({
                    ...newCampaign,
                    product_name: e.target.value,
                  })
                }
                className="h-8 text-xs"
              />
              <Input
                placeholder="Offer"
                value={newCampaign.offer}
                onChange={(e) =>
                  setNewCampaign({ ...newCampaign, offer: e.target.value })
                }
                className="h-8 text-xs"
              />
              <Input
                placeholder="Audience"
                value={newCampaign.audience}
                onChange={(e) =>
                  setNewCampaign({ ...newCampaign, audience: e.target.value })
                }
                className="h-8 text-xs"
              />
              <div className="sm:col-span-2">
                <Input
                  placeholder="Product URL (optional)"
                  value={newCampaign.product_url}
                  onChange={(e) =>
                    setNewCampaign({
                      ...newCampaign,
                      product_url: e.target.value,
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>
              <Button type="submit" size="sm" className="sm:col-span-2">
                Create campaign
              </Button>
            </form>
          )}

          {attachment && (
            <div className="mb-2 flex items-center gap-2 rounded-md border border-border bg-background p-2">
              {attachment.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={attachment.public_url}
                  alt={attachment.filename}
                  className="size-10 rounded object-cover"
                />
              ) : (
                <div className="flex size-10 items-center justify-center rounded bg-muted text-[10px] text-muted-foreground">
                  video
                </div>
              )}
              <span className="min-w-0 flex-1 truncate text-xs">
                {attachment.filename}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setAttachment(null)}
                aria-label="Remove attachment"
              >
                <X className="size-3.5" />
              </Button>
            </div>
          )}

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) uploadFile(file);
            }}
            className={`rounded-md border bg-background transition-colors ${
              dragging ? "border-primary bg-primary/5" : "border-border"
            }`}
          >
            <Textarea
              rows={2}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey || !e.shiftKey) && e.key === "Enter") {
                  e.preventDefault();
                  runPipeline();
                }
              }}
              placeholder="Describe the product or say what the ad should do…"
              className="min-h-[64px] resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
            />
            <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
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
                size="sm"
                variant="ghost"
                onClick={() => fileInput.current?.click()}
                disabled={uploading}
              >
                {uploading ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Paperclip className="size-3.5" />
                )}
                {attachment ? "Replace media" : "Add product photo"}
              </Button>
              <Button size="sm" onClick={runPipeline} disabled={running}>
                {running ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Sparkles className="size-3.5" />
                )}
                {running ? "Running" : "Run agent"}
              </Button>
            </div>
          </div>

          <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">
            Roam drafts and renders everything. Publishing always needs your
            approval.
          </p>
        </div>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------- message view */

function CanvasBubble({
  message,
  busyCreative,
  patchCreative,
  renderAd,
  publishCreative,
  fetchMetrics,
}: {
  message: CanvasMessage;
  busyCreative: string | null;
  patchCreative: (id: string, patch: Record<string, unknown>) => Promise<void>;
  renderAd: (id: string, format: string) => Promise<void>;
  publishCreative: (id: string) => Promise<void>;
  fetchMetrics: (id: string) => Promise<void>;
}) {
  const isUser = message.role === "user";

  return (
    <div
      className={`flex flex-col gap-2 ${isUser ? "items-end" : "items-start"}`}
    >
      {!isUser && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/favicon.svg" width={18} height={18} alt="roam" />
          <span className="font-medium text-foreground">roam</span>
        </div>
      )}

      <div className={isUser ? "max-w-[80%] space-y-2" : "w-full space-y-3"}>
        {message.blocks.map((block, index) => (
          <CanvasBlockView
            key={index}
            block={block}
            busyCreative={busyCreative}
            patchCreative={patchCreative}
            renderAd={renderAd}
            publishCreative={publishCreative}
            fetchMetrics={fetchMetrics}
          />
        ))}
      </div>
    </div>
  );
}

function CanvasBlockView({
  block,
  busyCreative,
  patchCreative,
  renderAd,
  publishCreative,
  fetchMetrics,
}: {
  block: CanvasBlock;
  busyCreative: string | null;
  patchCreative: (id: string, patch: Record<string, unknown>) => Promise<void>;
  renderAd: (id: string, format: string) => Promise<void>;
  publishCreative: (id: string) => Promise<void>;
  fetchMetrics: (id: string) => Promise<void>;
}) {
  switch (block.kind) {
    case "text":
      return (
        <div className="rounded-lg bg-primary px-4 py-2.5 text-sm text-primary-foreground">
          <p className="whitespace-pre-wrap">{block.text}</p>
        </div>
      );

    case "attachment":
      return (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {block.asset.kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={block.asset.public_url}
              alt={block.asset.filename}
              className="max-h-64 w-full object-cover"
            />
          ) : (
            <div className="flex h-24 items-center justify-center text-xs text-muted-foreground">
              video · {block.asset.filename}
            </div>
          )}
        </div>
      );

    case "steps":
      return <StepTrail steps={block.steps} />;

    case "vision":
      return <VisionCard notes={block.notes} />;

    case "creative":
      return (
        <CreativeCard
          creative={block.creative}
          campaign={block.campaign}
          busyKey={busyCreative}
          onPatch={patchCreative}
          onRender={renderAd}
          onPublish={publishCreative}
          onMetrics={fetchMetrics}
        />
      );

    case "error":
      return (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {block.message}
        </div>
      );

    default:
      return null;
  }
}

function StepTrail({ steps }: { steps: CanvasStep[] }) {
  return (
    <ol className="overflow-hidden rounded-md border border-border bg-card">
      {steps.map((step, index) => (
        <li
          key={step.id}
          className={`flex items-start gap-2.5 px-3 py-2 text-xs ${
            index > 0 ? "border-t border-border" : ""
          }`}
        >
          <span
            className={`mt-px font-mono ${
              step.status === "done"
                ? "text-measured"
                : step.status === "running"
                  ? "text-primary"
                  : step.status === "error"
                    ? "text-destructive"
                    : "text-muted-foreground"
            }`}
          >
            {STEP_ICON[step.status]}
          </span>
          <div className="min-w-0 flex-1">
            <p
              className={`font-medium ${
                step.status === "pending" ? "text-muted-foreground" : ""
              }`}
            >
              {step.label}
            </p>
            {step.detail && (
              <p className="text-[11px] leading-5 text-muted-foreground">
                {step.detail}
              </p>
            )}
          </div>
          {step.status === "running" && (
            <Loader2 className="mt-0.5 size-3 animate-spin text-primary" />
          )}
        </li>
      ))}
    </ol>
  );
}

function VisionCard({ notes }: { notes: VisionNotes }) {
  return (
    <div className="rounded-md border border-border bg-card p-3 text-xs">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        What Roam saw
      </p>
      <p className="leading-5">{notes.product_summary}</p>

      {notes.visible_features?.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {notes.visible_features.slice(0, 6).map((feature, index) => (
            <Badge key={index} variant="secondary" className="text-[10px]">
              {feature}
            </Badge>
          ))}
        </div>
      )}

      {notes.hook_angles?.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Angles it will test
          </p>
          <ul className="space-y-0.5">
            {notes.hook_angles.slice(0, 4).map((angle, index) => (
              <li key={index} className="flex gap-1.5 leading-5">
                <span className="text-primary">→</span>
                <span>{angle}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {notes.risks?.length > 0 && (
        <div className="mt-3 rounded border border-unknown/40 bg-unknown/10 px-2 py-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-unknown">
            Watch out
          </p>
          <ul className="mt-0.5 space-y-0.5">
            {notes.risks.slice(0, 3).map((risk, index) => (
              <li key={index} className="leading-5">
                {risk}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function CreativeCard({
  creative,
  campaign,
  busyKey,
  onPatch,
  onRender,
  onPublish,
  onMetrics,
}: {
  creative: Creative;
  campaign: Campaign | null;
  busyKey: string | null;
  onPatch: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onRender: (id: string, format: string) => Promise<void>;
  onPublish: (id: string) => Promise<void>;
  onMetrics: (id: string) => Promise<void>;
}) {
  const rendered = creative.payload.rendered_url as string | undefined;
  const isApproved = creative.status === "approved";
  const isPublished = creative.status === "published";
  const [hook, setHook] = useState(creative.payload.hook ?? "");
  const [caption, setCaption] = useState(creative.payload.caption ?? "");

  useEffect(() => {
    setHook(creative.payload.hook ?? "");
    setCaption(creative.payload.caption ?? "");
  }, [creative.id, creative.payload.hook, creative.payload.caption]);

  // Inline edits are debounced so every keystroke does not hit the API.
  const hookTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function commitHook(value: string) {
    setHook(value);
    if (hookTimer.current) clearTimeout(hookTimer.current);
    hookTimer.current = setTimeout(() => {
      void onPatch(creative.id, { payload: { hook: value } });
    }, 600);
  }

  function commitCaption(value: string) {
    setCaption(value);
    if (captionTimer.current) clearTimeout(captionTimer.current);
    captionTimer.current = setTimeout(() => {
      void onPatch(creative.id, { payload: { caption: value } });
    }, 600);
  }

  return (
    <article className="overflow-hidden rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-1.5">
          <Badge variant="secondary" className="text-[10px]">
            {PLATFORM_LABEL[creative.platform]}
          </Badge>
          <Badge
            variant={isPublished ? "default" : "outline"}
            className="text-[10px]"
          >
            {creative.status}
          </Badge>
          <span className="font-mono text-[10px] text-muted-foreground">
            v{creative.variant}
          </span>
        </div>
        {campaign && (
          <span className="truncate text-[11px] text-muted-foreground">
            {campaign.product_name}
          </span>
        )}
      </div>

      <div className="grid gap-3 p-3 sm:grid-cols-[180px_1fr]">
        <div>
          {rendered ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={rendered}
              alt="Rendered ad"
              className="w-full rounded border border-border"
            />
          ) : (
            <div className="flex aspect-[9/16] items-center justify-center rounded border border-dashed border-border text-[11px] text-muted-foreground">
              not rendered
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Input
            value={hook}
            onChange={(e) => commitHook(e.target.value)}
            className="h-8 text-xs font-medium"
          />
          <Textarea
            rows={5}
            value={caption}
            onChange={(e) => commitCaption(e.target.value)}
            className="text-xs"
          />

          {creative.platform === "youtube" && (
            <Input
              placeholder="YouTube title"
              defaultValue={creative.payload.youtube_title ?? ""}
              className="h-8 text-xs"
            />
          )}

          {(creative.payload.hashtags ?? []).length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {(creative.payload.hashtags ?? []).join(" ")}
            </p>
          )}

          {creative.payload.why_it_works && (
            <p className="rounded border border-border bg-muted/40 px-2 py-1.5 text-[11px] leading-5 text-muted-foreground">
              <span className="font-medium text-foreground">Why: </span>
              {creative.payload.why_it_works}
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
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-3 py-2">
        {!isPublished && (
          <Button
            size="sm"
            variant={isApproved ? "ghost" : "outline"}
            onClick={() =>
              void onPatch(creative.id, {
                status: isApproved ? "draft" : "approved",
              })
            }
          >
            <Check className="size-3.5" />
            {isApproved ? "Approved" : "Approve"}
          </Button>
        )}

        <Button
          size="sm"
          variant="outline"
          onClick={() => void onRender(creative.id, "story")}
          disabled={busyKey === `render-${creative.id}`}
        >
          <Wand2 className="size-3.5" />
          9:16
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void onRender(creative.id, "feed")}
          disabled={busyKey === `render-${creative.id}`}
        >
          <ImagePlus className="size-3.5" />
          1:1
        </Button>

        {isPublished ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void onMetrics(creative.id)}
            disabled={busyKey === `metrics-${creative.id}`}
          >
            <Eye className="size-3.5" />
            Metrics
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={() => void onPublish(creative.id)}
            disabled={!isApproved || busyKey === `publish-${creative.id}`}
            title={
              isApproved
                ? "Publish this ad"
                : "Approve the ad before publishing"
            }
          >
            {busyKey === `publish-${creative.id}` ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5" />
            )}
            Publish
          </Button>
        )}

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

        {creative.post_url && (
          <a
            href={creative.post_url}
            target="_blank"
            rel="noreferrer"
            className="text-[11px] text-primary underline"
          >
            View live post
          </a>
        )}
      </div>
    </article>
  );
}
