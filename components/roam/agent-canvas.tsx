"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Download,
  Eye,
  ImagePlus,
  Loader2,
  Paperclip,
  Rocket,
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

const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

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
 * The user drops a product photo or types a goal. Everything else is the
 * agent's job: it picks the platforms, writes the copy, renders the ad
 * images, and only stops to ask for approval before anything goes live.
 */
export function AgentCanvas() {
  const [messages, setMessages] = useState<CanvasMessage[]>([]);
  const [instruction, setInstruction] = useState("");
  const [running, setRunning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachment, setAttachment] = useState<Asset | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busyCreative, setBusyCreative] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  /** The product the agent is currently working on. */
  const [activeCampaign, setActiveCampaign] = useState<Campaign | null>(null);

  const fileInput = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const runRef = useRef(0);

  const creatives = useMemo(() => {
    const out: Creative[] = [];
    for (const message of messages) {
      for (const block of message.blocks) {
        if (block.kind !== "creative" || !block.creative) continue;
        const existing = out.findIndex((c) => c.id === block.creative.id);
        if (existing === -1) out.push(block.creative);
        else out[existing] = block.creative;
      }
    }
    return out;
  }, [messages]);

  const publishable = useMemo(
    () => creatives.filter((c) => c.status === "draft" || c.status === "approved"),
    [creatives]
  );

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
          return prev.map((msg) => {
            if (msg.id !== event.messageId) return msg;
            // A creative block is replaced in place when the agent re-sends
            // the same creative (for example after rendering the image).
            if (event.block.kind === "creative" && event.block.creative) {
              const creativeId = event.block.creative.id;
              const index = msg.blocks.findIndex(
                (block) =>
                  block.kind === "creative" && block.creative?.id === creativeId
              );
              if (index !== -1) {
                const blocks = [...msg.blocks];
                blocks[index] = event.block;
                return { ...msg, blocks };
              }
            }
            return { ...msg, blocks: [...msg.blocks, event.block] };
          });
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

  function removeCreative(id: string) {
    setMessages((prev) =>
      prev.map((msg) => ({
        ...msg,
        blocks: msg.blocks.filter(
          (block) => block.kind !== "creative" || block.creative?.id !== id
        ),
      }))
    );
  }

  async function uploadFile(file: File): Promise<Asset | null> {
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("campaign_id", activeCampaign?.id ?? "");
      const res = await fetch("/api/assets/upload", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      setAttachment(data.asset as Asset);
      return data.asset as Asset;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
      return null;
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function runPipeline(options?: { asset?: Asset | null }) {
    if (running) return;

    const userText = instruction.trim();
    let asset = options?.asset ?? attachment;

    if (asset) {
      try {
        const check = await fetch(`/api/assets/file/${asset.id}`, {
          method: "HEAD",
          cache: "no-store",
        });
        if (!check.ok) {
          setAttachment(null);
          asset = null;
          toast.warning("The previous media file is no longer available. Re-upload it.");
        }
      } catch {
        setAttachment(null);
        asset = null;
        toast.warning("The previous media file could not be accessed. Re-upload it.");
      }
    }

    if (!userText && !asset) {
      toast.error("Drop a product photo or describe the product first");
      return;
    }

    const userBlocks: CanvasBlock[] = [];
    if (userText) userBlocks.push({ kind: "text", text: userText });
    if (asset) userBlocks.push({ kind: "attachment", asset });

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
    const runId = ++runRef.current;

    try {
      const res = await fetch("/api/canvas/pipeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // A new photo means a new product. Text-only follow-ups keep
          // working on the product already in progress.
          campaign_id: asset ? null : activeCampaign?.id,
          instruction: userText || undefined,
          asset_id: asset?.id ?? null,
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
            const event = JSON.parse(payload) as CanvasEvent;
            if (event.type === "campaign" && event.campaign) {
              setActiveCampaign(event.campaign);
            }
            applyEvent(event);
          } catch {
            // ignore malformed frame
          }
        }
      }
    } catch (err) {
      if (runId === runRef.current) {
        toast.error(err instanceof Error ? err.message : "Pipeline failed");
      }
    } finally {
      if (runId === runRef.current) {
        setRunning(false);
        setAttachment(null);
      }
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
      if (!res.ok) {
        if (res.status === 404) {
          removeCreative(id);
          toast.error("That ad is no longer available. Generate it again.");
          return;
        }
        throw new Error(data.error ?? "Update failed");
      }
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
      if (!res.ok) {
        if (res.status === 404) {
          removeCreative(id);
          toast.error("That ad is no longer available. Generate it again.");
          return;
        }
        throw new Error(data.error ?? "Render failed");
      }
      replaceCreative(id, data.creative as Creative);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Render failed");
    } finally {
      setBusyCreative(null);
    }
  }

  /** Publishes one creative and then pulls its live numbers. */
  async function publishCreative(id: string) {
    setBusyCreative(`publish-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 404) {
          removeCreative(id);
          toast.error("That ad is no longer available. Generate it again.");
          return;
        }
        throw new Error(data.error ?? "Publishing failed");
      }
      replaceCreative(id, data.creative as Creative);
      toast.success(
        data.post_urls?.length
          ? `Published to ${(data.platforms as string[]).join(", ")}`
          : "Published"
      );
      void pullMetrics(id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Publishing failed");
    } finally {
      setBusyCreative(null);
    }
  }

  async function pullMetrics(id: string) {
    try {
      const res = await fetch(`/api/creatives/${id}/analytics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ window: "24h" }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const views = Number(data.metric?.data_json?.views ?? 0);
      toast.success(`Live: ${views} views`);
    } catch {
      // Metrics are pulled again later; never block publishing on them.
    }
  }

  /**
   * One-click path: approve every ad the agent produced and publish it.
   * This is the whole point of the canvas, the user should not have to
   * walk a list of cards clicking approve and publish one by one.
   */
  async function approveAndPublishAll() {
    if (publishing || publishable.length === 0) return;
    setPublishing(true);
    let published = 0;
    let staleCount = 0;
    const failures: string[] = [];

    let liveCreatives: Creative[];
    try {
      const refresh = await fetch("/api/creatives", { cache: "no-store" });
      const data = (await refresh.json()) as {
        creatives?: Creative[];
        error?: string;
      };
      if (!refresh.ok || !Array.isArray(data.creatives)) {
        throw new Error(data.error ?? "Could not refresh saved ads");
      }
      liveCreatives = data.creatives;
    } catch (err) {
      setPublishing(false);
      toast.error(err instanceof Error ? err.message : "Could not refresh saved ads");
      return;
    }

    const savedById = new Map(liveCreatives.map((creative) => [creative.id, creative]));
    const currentCreatives: Creative[] = [];
    for (const creative of publishable) {
      const saved = savedById.get(creative.id);
      if (!saved) {
        removeCreative(creative.id);
        staleCount += 1;
        continue;
      }
      currentCreatives.push(saved);
      replaceCreative(creative.id, saved);
    }

    if (currentCreatives.length === 0) {
      setPublishing(false);
      toast.error("These ads are no longer saved. Run the agent again to create fresh ads.");
      return;
    }

    let connectedPlatforms: Set<string>;
    try {
      const platformsResponse = await fetch("/api/platforms", {
        cache: "no-store",
      });
      const platformsData = (await platformsResponse.json()) as {
        platforms?: Array<{ id: string; connected: boolean }>;
        error?: string;
      };
      if (!platformsResponse.ok || !Array.isArray(platformsData.platforms)) {
        throw new Error(platformsData.error ?? "Could not check connected platforms");
      }
      connectedPlatforms = new Set(
        platformsData.platforms
          .filter((platform) => platform.connected)
          .map((platform) => platform.id)
      );
    } catch (err) {
      setPublishing(false);
      toast.error(
        err instanceof Error ? err.message : "Could not check connected platforms"
      );
      return;
    }

    let approvedOnly = 0;
    for (const creative of currentCreatives) {
      try {
        if (creative.status !== "approved") {
          const approveRes = await fetch(`/api/creatives/${creative.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "approved" }),
          });
          const approveData = await approveRes.json();
          if (!approveRes.ok) {
            if (approveRes.status === 404) {
              removeCreative(creative.id);
              staleCount += 1;
              continue;
            }
            failures.push(approveData.error ?? "Could not approve");
            continue;
          }
          replaceCreative(creative.id, approveData.creative as Creative);
        }

        if (!connectedPlatforms.has(creative.platform)) {
          approvedOnly += 1;
          continue;
        }

        const res = await fetch(`/api/creatives/${creative.id}/publish`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 404) {
            removeCreative(creative.id);
            staleCount += 1;
            continue;
          }
          failures.push(data.error ?? "Could not publish");
          continue;
        }
        replaceCreative(creative.id, data.creative as Creative);
        published += 1;
        void pullMetrics(creative.id);
      } catch (err) {
        failures.push(err instanceof Error ? err.message : "Could not publish");
      }
    }

    setPublishing(false);

    if (published > 0) {
      toast.success(`Published ${published} ad${published === 1 ? "" : "s"}`);
    }
    if (approvedOnly > 0) {
      toast.warning(
        `${approvedOnly} ad${approvedOnly === 1 ? " was" : "s were"} approved, but the platform account isn't connected. Connect it in Settings → Platforms to publish.`
      );
    }
    if (staleCount > 0 && failures.length === 0 && published === 0) {
      toast.error("Those ads are no longer saved. Run the agent again to create fresh ads.");
    }
    if (failures.length > 0) {
      toast.error(failures[0]);
    }
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const asset = await uploadFile(file);
    // Dropping a photo starts the agent immediately: no extra click needed.
    if (asset) void runPipeline({ asset });
  }

  /* ------------------------------------------------------------------ view */

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6">
          {messages.length === 0 && (
            <div className="pt-10 text-center">
              <h1 className="font-display text-3xl font-bold tracking-tight">
                Drop a product. Roam does the rest.
              </h1>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                Drop a photo of what you are selling. Roam picks the channels,
                writes the ads, renders them, and asks once before anything
                goes live.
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

      {/* One-click approval gate */}
      {!running && publishable.length > 0 && (
        <div className="shrink-0 border-t border-border bg-card/95 px-4 py-2.5 backdrop-blur">
          <div className="mx-auto flex w-full max-w-[880px] flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {publishable.length} ad{publishable.length === 1 ? "" : "s"} ready.
              Review them, then publish in one go.
            </p>
            <Button size="sm" onClick={approveAndPublishAll} disabled={publishing}>
              {publishing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Rocket className="size-3.5" />
              )}
              {publishing ? "Publishing" : "Approve & publish all"}
            </Button>
          </div>
        </div>
      )}

      {/* Composer */}
      <footer className="shrink-0 border-t border-border bg-card px-4 py-3">
        <div className="mx-auto w-full max-w-[880px]">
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
            onDrop={handleDrop}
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
                  void runPipeline();
                }
              }}
              placeholder={
                activeCampaign
                  ? `Anything else about ${activeCampaign.product_name}?`
                  : "What are you selling? Drop a photo or type it."
              }
              className="min-h-[64px] resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
            />
            <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
              <input
                ref={fileInput}
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const asset = await uploadFile(file);
                  if (asset) void runPipeline({ asset });
                }}
              />
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => fileInput.current?.click()}
                  disabled={uploading || running}
                >
                  {uploading ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Paperclip className="size-3.5" />
                  )}
                  Add product photo
                </Button>
                {activeCampaign && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setActiveCampaign(null)}
                    title="Start a new product"
                  >
                    <X className="size-3.5" />
                    New product
                  </Button>
                )}
              </div>
              <Button
                size="sm"
                onClick={() => void runPipeline()}
                disabled={running || uploading}
              >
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
            Roam drafts, renders and measures everything. Publishing needs one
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
}: {
  message: CanvasMessage;
  busyCreative: string | null;
  patchCreative: (id: string, patch: Record<string, unknown>) => Promise<void>;
  renderAd: (id: string, format: string) => Promise<void>;
  publishCreative: (id: string) => Promise<void>;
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
}: {
  block: CanvasBlock;
  busyCreative: string | null;
  patchCreative: (id: string, patch: Record<string, unknown>) => Promise<void>;
  renderAd: (id: string, format: string) => Promise<void>;
  publishCreative: (id: string) => Promise<void>;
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
}: {
  creative: Creative;
  campaign: Campaign | null;
  busyKey: string | null;
  onPatch: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onRender: (id: string, format: string) => Promise<void>;
  onPublish: (id: string) => Promise<void>;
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
              no image yet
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
          <span className="inline-flex items-center gap-1 text-[11px] text-measured">
            <Eye className="size-3.5" />
            live
          </span>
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
