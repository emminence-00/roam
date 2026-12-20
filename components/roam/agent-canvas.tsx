"use client";

import {
  Children,
  isValidElement,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import {
  Calendar,
  Check,
  Download,
  Eye,
  Film,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Rocket,
  Sparkles,
  TrendingUp,
  ExternalLink,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { AgentAvatar, AgentLabel } from "@/components/roam/agent-avatar";
import { ContentPlanDialog } from "@/components/roam/content-plan";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { HomeScreen } from "@/components/roam/home-screen";
import { PREFLIGHT_LABELS } from "@/lib/creative/preflight";
import type {
  CanvasBlock,
  CanvasEvent,
  CanvasMessage,
  CanvasQuestion,
  CanvasStep,
  VisionNotes,
} from "@/lib/canvas/types";
import type { AdStyle, Asset, Campaign, Creative, SocialPlatform } from "@/lib/types";

const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

const STYLE_OPTIONS: Array<{ id: AdStyle; label: string }> = [
  { id: "editorial", label: "Editorial" },
  { id: "swiss", label: "Swiss" },
  { id: "noir", label: "Noir" },
  { id: "bold", label: "Bold" },
];

type TrendSignal = {
  title: string;
  url: string;
  summary: string;
  publishedAt: string | null;
  relevance: number;
  priorityScore: number;
  priorityReasons: string[];
  sourceCount: number;
  metricEvidence: { views?: string; likes?: string; comments?: string; shares?: string; raw: string[] };
  breakdown: null | {
    hook: string; format: string; story: string; pacing: string; visualApproach: string;
    editing: string; audio: string; payoff: string; reusablePrinciple: string;
    confidence: "high" | "medium" | "low"; evidence: string;
  };
};
type TrendResearch = {
  provider: "tavily" | "unavailable";
  signals: TrendSignal[];
  note: string;
  researchedAt: string;
  limitations: string[];
};

const CAPTION_LIMIT: Record<SocialPlatform, number> = {
  instagram: 2200,
  tiktok: 2200,
  youtube: 5000,
};

/** One-click jobs, so the agent rarely needs a typed brief. */
const QUICK_PROMPTS = [
  {
    label: "Sharper hook",
    instruction:
      "Rewrite the hook so the first line stops the scroll. Keep the product and the offer, drop the setup.",
  },
  {
    label: "Remix as 9:16 reel",
    instruction:
      "Create one 9:16 delayed-reveal video with a tease, reveal, and loop-back payoff.",
  },
  {
    label: "More variants",
    instruction:
      "Write two more variants with untested persuasion frameworks and explain which angle should win.",
  },
  {
    label: "Shorter caption",
    instruction:
      "Rewrite the last caption to half the length. Keep the hook and the call to action.",
  },
];

const STEP_ICON: Record<CanvasStep["status"], string> = {
  pending: "○",
  running: "◐",
  done: "✓",
  error: "✕",
  skipped: "–",
};

const CHART_COLORS = ["#8b5cf6", "#06b6d4", "#f59e0b", "#ec4899", "#22c55e", "#64748b"];

function nowId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function markdownNodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(markdownNodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return markdownNodeText(node.props.children);
  }
  return "";
}

function MarkdownTable({ children }: { children?: ReactNode }) {
  const rows: string[][] = [];
  function collectRows(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<{ children?: ReactNode }>(child)) return;
      if (child.type === "tr") {
        rows.push(Children.toArray(child.props.children).map(markdownNodeText));
      } else {
        collectRows(child.props.children);
      }
    });
  }
  collectRows(children);

  const chartRows = rows.slice(1).map(([label, rawValue]) => ({
    label: label?.trim() ?? "",
    value: Number.parseFloat((rawValue ?? "").replace(/[,$%\s]/g, "")),
  }));
  const total = chartRows.reduce((sum, row) => sum + row.value, 0);
  const canChart =
    rows[0]?.length === 2 &&
    chartRows.length >= 2 &&
    chartRows.length <= 6 &&
    chartRows.every((row) => row.label && Number.isFinite(row.value) && row.value > 0) &&
    Number.isFinite(total);

  let chart = "";
  if (canChart) {
    let position = 0;
    chart = `conic-gradient(${chartRows.map((row, index) => {
      const start = position;
      position += (row.value / total) * 100;
      return `${CHART_COLORS[index]} ${start}% ${position}%`;
    }).join(", ")})`;
  }

  return (
    <div className="my-4 space-y-3">
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-left text-xs">{children}</table>
      </div>
      {canChart && (
        <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-muted/20 p-3">
          <div
            role="img"
            aria-label={`Pie chart of ${rows[0]?.[0] ?? "categories"} by ${rows[0]?.[1] ?? "value"}`}
            className="size-24 shrink-0 rounded-full border border-border/70"
            style={{ background: chart }}
          />
          <ul className="grid min-w-36 flex-1 grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
            {chartRows.map((row, index) => (
              <li key={`${row.label}-${index}`} className="flex min-w-0 items-center gap-2 text-xs">
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: CHART_COLORS[index] }}
                />
                <span className="truncate">{row.label}</span>
                <span className="ml-auto shrink-0 font-medium text-muted-foreground">
                  {((row.value / total) * 100).toFixed(1)}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The agent canvas.
 *
 * The user drops a product photo or types a goal. For video requests, Roam
 * asks for the focus and platform, then creates one video; ad requests retain
 * automatic platform selection and batch generation.
 */
export function AgentCanvas({
  activeCampaignId,
  onActiveCampaignChange,
  onOpenSettings,
  onShowResults,
}: {
  activeCampaignId?: string | null;
  onActiveCampaignChange?: (id: string | null) => void;
  onOpenSettings?: (tab?: "platforms") => void;
  onShowResults?: () => void;
}) {
  const [messages, setMessages] = useState<CanvasMessage[]>([]);
  const [instruction, setInstruction] = useState("");
  const [running, setRunning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachments, setAttachments] = useState<Asset[]>([]);
  const uploadLockRef = useRef(false);
  const instructionRef = useRef(instruction);
  const [dragging, setDragging] = useState(false);
  const [busyCreative, setBusyCreative] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [trendOpen, setTrendOpen] = useState(false);
  const [trendLoading, setTrendLoading] = useState(false);
  const [trendPlatform, setTrendPlatform] = useState<SocialPlatform>("instagram");
  const [trendResearch, setTrendResearch] = useState<TrendResearch | null>(null);
  /** The product the agent is currently working on. */
  const [activeCampaign, setActiveCampaign] = useState<Campaign | null>(null);

  const fileInput = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const attachmentPreviewUrls = useRef(new Map<string, string>());
  const runRef = useRef(0);
  /** The campaign currently being loaded, used to drop stale responses. */
  const campaignRequest = useRef<string | null>(null);
  /**
   * Synchronous run guard.
   *
   * `running` is React state, so it is still `false` inside a second handler
   * that fires before the next render (double click, drop + Enter, etc.).
   * Two pipelines then run at once and the thread shows every message twice.
   * This ref closes that window.
   */
  const runningRef = useRef(false);
  /**
   * When an idea from the content plan targets a specific product, the next
   * pipeline run should reuse that campaign even if another one is open.
   * `undefined` means "use the active campaign".
   */
  const plannedCampaignRef = useRef<string | null | undefined>(undefined);
  /**
   * The campaign the canvas is already showing. When the pipeline creates or
   * selects a campaign it tells the shell, which sends the id back down as a
   * prop. Without this, the load effect would rebuild the thread from the
   * database mid-stream and erase the user's message and the agent's trail.
   */
  const activeCampaignRef = useRef<Campaign | null>(null);
  const lastAssetIdRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      for (const url of attachmentPreviewUrls.current.values()) {
        URL.revokeObjectURL(url);
      }
      attachmentPreviewUrls.current.clear();
    },
    []
  );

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

  // Keep the ref aligned with programmatic prompt changes (quick prompts,
  // content-plan ideas, and prefilled briefs), not only textarea typing.
  useEffect(() => {
    instructionRef.current = instruction;
  }, [instruction]);

  // Press "/" anywhere outside an input to jump straight to the composer (design.md §9).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      composerRef.current?.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /**
   * Loading a campaign from the Campaigns tab.
   *
   * The thread is rebuilt from what the agent already produced, so the
   * conversation continues where it left off instead of starting over.
   *
   * The request is guarded by a token rather than a cleanup flag: React
   * runs effects twice in development, and a cleanup flag would throw away
   * the result of the run that actually mattered.
   */
  useEffect(() => {
    if (!activeCampaignId) return;
    // This id came from the canvas' own pipeline (or it is the campaign we are
    // already showing). The live stream owns the thread, so do not reload it.
    if (activeCampaignRef.current?.id === activeCampaignId) return;
    // Never replace a conversation that is still streaming in.
    if (runningRef.current) return;

    const requested = activeCampaignId;
    campaignRequest.current = requested;

    (async () => {
      try {
        const res = await fetch(`/api/campaigns/${requested}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok || !data.campaign) return;
        // A newer request came in while this one was in flight.
        if (campaignRequest.current !== requested) return;

        const campaign = data.campaign as Campaign;
        const creatives = (data.creatives ?? []) as Creative[];

        activeCampaignRef.current = campaign;
        setActiveCampaign(campaign);
        onActiveCampaignChange?.(campaign.id);

        // Rebuild the thread: what the agent made, in one message.
        setMessages([
          {
            id: `campaign-${campaign.id}`,
            role: "agent",
            createdAt: campaign.created_at,
            blocks: [
              {
                kind: "text",
                text:
                  `Picking up ${campaign.product_name} again.` +
                  (campaign.offer ? ` Offer: ${campaign.offer}.` : "") +
                  (campaign.audience ? ` Audience: ${campaign.audience}.` : "") +
                  (creatives.length
                    ? ` I wrote ${creatives.length} ad${creatives.length === 1 ? "" : "s"} for it. Tell me what to change and I will rewrite them.`
                    : ` There are no ads for it yet, so tell me what to change and I will write them.`),
              },
              ...creatives.map((creative) => ({
                kind: "creative" as const,
                creative,
                campaign,
              })),
            ],
          },
        ]);
      } catch {
        // A campaign that cannot be loaded simply does not open.
      }
    })();
    // Only react to a new selection, not to every canvas state change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCampaignId]);

  /* ------------------------------------------------------------- mutations */

  function applyEvent(event: CanvasEvent) {
    setMessages((prev) => {
      switch (event.type) {
        case "message":
          // The stream is the source of truth, but a retried/replayed frame
          // must never append the same message twice.
          if (prev.some((existing) => existing.id === event.message.id)) {
            return prev;
          }
          return [...prev, event.message];
        case "block":
          return prev.map((msg) => {
            if (msg.id !== event.messageId) return msg;
            // A creative block is replaced in place when the agent re-sends
            // the same creative (for example after rendering the image).
            if (event.block.kind === "creative" && event.block.creative) {
              const creativeId = event.block.creative.id;
              // Once the finished MP4 arrives, its progress card is obsolete.
              const blocks = msg.blocks.filter(
                (block) =>
                  !(
                    block.kind === "video_progress" &&
                    block.creativeId === creativeId
                  )
              );
              const index = blocks.findIndex(
                (block) =>
                  block.kind === "creative" && block.creative?.id === creativeId
              );
              if (index !== -1) {
                blocks[index] = event.block;
                return { ...msg, blocks };
              }
              return { ...msg, blocks: [...blocks, event.block] };
            }
            if (event.block.kind === "video_progress") {
              const progressBlock = event.block;
              const index = msg.blocks.findIndex(
                (block) =>
                  block.kind === "video_progress" &&
                  block.creativeId === progressBlock.creativeId
              );
              const blocks = [...msg.blocks];
              if (index !== -1) blocks[index] = progressBlock;
              else blocks.push(progressBlock);
              return { ...msg, blocks };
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

  async function findTrendingFormats() {
    setTrendLoading(true);
    setTrendResearch(null);
    try {
      const res = await fetch("/api/intelligence/trends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform: trendPlatform,
          niche: activeCampaign?.product_name || undefined,
          focus: activeCampaign?.audience || undefined,
        }),
      });
      const data = (await res.json()) as TrendResearch & { error?: string };
      if (!res.ok) throw new Error(data.error || "Trend research failed");
      setTrendResearch(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Trend research failed");
    } finally {
      setTrendLoading(false);
    }
  }

  function adaptTrend(signal: TrendSignal) {
    const product = activeCampaign?.product_name || "my product";
    plannedCampaignRef.current = undefined;
    const adaptationPrompt =
      `Study this public ${trendPlatform} reference: ${signal.url}\n\n` +
      `Indexed source summary: ${signal.summary}\n` +
      `Evidence-led creative breakdown: ${JSON.stringify(signal.breakdown)}\n` +
      `Explicit performance text (if any): ${JSON.stringify(signal.metricEvidence)}\n\n` +
      `Create an original, high-quality ${trendPlatform} organic ad for ${product}. Use only supported observations from the breakdown; label unknown audio, edits, or visuals as unknown rather than inventing them. Do not imply the listed performance figures prove why it worked. Adapt the underlying storytelling principle, not the creator's footage, script, identity, watermark, or exact execution. Make the result feel native to the platform. Give me a scene-by-scene plan with exact durations, visual direction, voiceover, captions, sound design, transitions, and a strong payoff. Explain why the adaptation fits the product.`;
    setTrendOpen(false);
    // One click moves straight from discovery into production; no copy/paste step.
    void runPipeline({ instruction: adaptationPrompt });
  }

  async function uploadFile(
    file: File
  ): Promise<{ asset: Asset; previewUrl: string | null } | null> {
    const previewUrl = file.type.startsWith("image/")
      ? URL.createObjectURL(file)
      : null;
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("campaign_id", activeCampaign?.id ?? "");
      const res = await fetch("/api/assets/upload", { method: "POST", body });
      const responseText = await res.text();
      let data: { asset?: Asset; error?: string };
      try {
        data = responseText
          ? (JSON.parse(responseText) as { asset?: Asset; error?: string })
          : {};
      } catch {
        const detail = responseText.trim().slice(0, 200);
        throw new Error(
          res.ok
            ? "Upload server returned an invalid response."
            : `Upload failed (${res.status})${detail ? `: ${detail}` : ""}`
        );
      }
      if (!res.ok) {
        throw new Error(data.error ?? `Upload failed (${res.status})`);
      }
      if (!data.asset) {
        throw new Error("Upload server did not return the saved asset.");
      }
      return { asset: data.asset, previewUrl };
    } catch (err) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      toast.error(err instanceof Error ? err.message : "Upload failed");
      return null;
    }
  }

  function releasePreviewIfUnused(assetId: string) {
    const usedInMessages = messages.some((message) =>
      message.blocks.some(
        (block) => block.kind === "attachment" && block.asset.id === assetId
      )
    );
    if (usedInMessages) return;
    const url = attachmentPreviewUrls.current.get(assetId);
    if (url) URL.revokeObjectURL(url);
    attachmentPreviewUrls.current.delete(assetId);
  }

  async function uploadFiles(files: File[]) {
    // A ref prevents two bubbling drop events or rapid picker interactions from
    // starting duplicate uploads before React has rendered the loading state.
    if (!files.length || uploadLockRef.current || runningRef.current) return;
    const capacity = Math.max(0, 12 - attachments.length);
    if (capacity === 0) {
      toast.error("A campaign can include up to 12 files. Remove one before adding more.");
      return;
    }
    const acceptedFiles = files.slice(0, capacity);
    if (acceptedFiles.length < files.length) {
      toast.warning(`Only ${capacity} more file${capacity === 1 ? "" : "s"} can be added. The queue limit is 12.`);
    }
    uploadLockRef.current = true;
    setUploading(true);
    try {
      const results = (await Promise.all(acceptedFiles.map(uploadFile))).filter(
        (
          result
        ): result is { asset: Asset; previewUrl: string | null } =>
          result !== null
      );
      const uploaded = results.map(({ asset, previewUrl }) => {
        if (previewUrl) attachmentPreviewUrls.current.set(asset.id, previewUrl);
        return asset;
      });
      if (uploaded.length) {
        setAttachments((current) => {
          const ids = new Set(current.map((asset) => asset.id));
          return [...current, ...uploaded.filter((asset) => !ids.has(asset.id))];
        });
        toast.success(`${uploaded.length} file${uploaded.length === 1 ? "" : "s"} added to your queue.`);
      }
    } finally {
      uploadLockRef.current = false;
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const itemFiles = Array.from(e.clipboardData.items)
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    const files =
      itemFiles.length > 0
        ? itemFiles
        : Array.from(e.clipboardData.files);
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (images.length === 0) return;

    e.preventDefault();
    if (uploadLockRef.current || runningRef.current) {
      toast.info("Wait for the current upload or run to finish before pasting images.");
      return;
    }

    const extensions: Record<string, string> = {
      "image/avif": "avif",
      "image/gif": "gif",
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
    };
    const namedImages = images.map((file, index) => {
      if (file.name.trim()) return file;
      const extension = extensions[file.type] ?? "png";
      return new File([file], `pasted-image-${index + 1}.${extension}`, {
        type: file.type,
      });
    });
    void uploadFiles(namedImages);
  }

  async function runPipeline(options?: {
    asset?: Asset | null;
    assets?: Asset[];
    instruction?: string;
  }) {
    // Check both the state and the synchronous ref so a second trigger cannot
    // slip through before React commits `running`.
    if (running || runningRef.current || uploadLockRef.current) return;
    runningRef.current = true;
    setRunning(true);

    const userText = (options?.instruction ?? instructionRef.current).trim();
    const assets = [...(options?.assets ?? (options?.asset ? [options.asset] : attachments))];
    const submittedInstruction = userText;
    const validChecks = await Promise.all(assets.map(async (candidate) => {
      try {
        const check = await fetch(`/api/assets/file/${candidate.id}`, { method: "HEAD", cache: "no-store" });
        return check.ok ? candidate : null;
      } catch {
        // A transient HEAD failure should not silently discard an uploaded file.
        return candidate;
      }
    }));
    const validAssets = validChecks.filter((candidate): candidate is Asset => candidate !== null);
    const asset: Asset | null = validAssets[0] ?? null;
    if (validAssets.length !== assets.length) {
      const candidateIds = new Set(assets.map((item) => item.id));
      const validIds = new Set(validAssets.map((item) => item.id));
      setAttachments((current) => current.filter((item) => !candidateIds.has(item.id) || validIds.has(item.id)));
      toast.warning("One or more files could not be accessed and were removed from the queue.");
    }

    if (!userText && validAssets.length === 0) {
      runningRef.current = false;
      setRunning(false);
      toast.error("Drop a product photo or describe the product first");
      return;
    }

    // Clear a submitted composer prompt immediately, rather than waiting for
    // the pipeline to finish. A follow-up typed after submission will have a
    // different value in the ref and must remain untouched.
    if (options?.instruction == null && instructionRef.current.trim() === submittedInstruction) {
      instructionRef.current = "";
      setInstruction("");
    }

    const userBlocks: CanvasBlock[] = [];
    if (userText) userBlocks.push({ kind: "text", text: userText });
    for (const a of validAssets) {
      userBlocks.push({ kind: "attachment", asset: a });
    }

    setMessages((prev) => [
      ...prev,
      {
        id: nowId(),
        role: "user",
        createdAt: new Date().toISOString(),
        blocks: userBlocks,
      },
    ]);
    const submittedIds = new Set(assets.map((item) => item.id));
    setAttachments((current) =>
      current.filter((item) => !submittedIds.has(item.id))
    );

    if (asset) {
      lastAssetIdRef.current = asset.id;
    }

    const runId = ++runRef.current;

    try {
      const targetCampaignId = asset
        ? null
        : plannedCampaignRef.current !== undefined
          ? plannedCampaignRef.current
          : activeCampaign?.id;
      const res = await fetch("/api/canvas/pipeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // A new photo means a new product. Text-only follow-ups keep
          // working on the product already in progress, or on the product the
          // content plan slot explicitly targets.
          campaign_id: targetCampaignId,
          instruction: userText || undefined,
          asset_id: asset?.id ?? (targetCampaignId ? lastAssetIdRef.current : null),
          asset_ids: validAssets.length > 0 ? validAssets.map((a) => a.id) : undefined,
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
              // Mark it as ours before notifying the shell, so the campaign
              // load effect knows not to rebuild a live thread.
              activeCampaignRef.current = event.campaign;
              setActiveCampaign(event.campaign);
              onActiveCampaignChange?.(event.campaign.id);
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
      runningRef.current = false;
      plannedCampaignRef.current = undefined;
      if (runId === runRef.current) {
        setRunning(false);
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

  async function renderAd(id: string, format: string, style?: AdStyle) {
    setBusyCreative(`render-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, ...(style ? { style } : {}) }),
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

  async function makeReelVideo(
    id: string,
    format: "story" | "landscape",
    style?: AdStyle
  ) {
    setBusyCreative(`video-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/video`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, ...(style ? { style } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 404) {
          removeCreative(id);
          toast.error("That ad is no longer available. Generate it again.");
          return;
        }
        throw new Error(data.error ?? "Video render failed");
      }
      replaceCreative(id, data.creative as Creative);
      toast.success(`MP4 rendered · ${Math.round(Number(data.duration_sec ?? 13))}s`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Video render failed");
    } finally {
      setBusyCreative(null);
    }
  }

  /** Publishes or schedules one creative, then pulls live numbers if published now. */
  async function publishCreative(id: string, scheduledFor?: string | null) {
    setBusyCreative(`publish-${id}`);
    try {
      const res = await fetch(`/api/creatives/${id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          scheduledFor ? { scheduled_for: scheduledFor } : {}
        ),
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
      if (scheduledFor) {
        toast.success("Scheduled for Roam Publisher");
      } else {
        toast.success(
          data.post_urls?.length
            ? `Published to ${(data.platforms as string[]).join(", ")}`
            : "Published"
        );
        void pullMetrics(id);
      }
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
    e.stopPropagation();
    setDragging(false);
    // A drop fires on every ancestor drop zone and can land while the previous
    // upload/pipeline is still starting. Ignore it instead of starting twice.
    if (runningRef.current || uploading) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length === 0) return;
    await uploadFiles(files);
  }

  /* ------------------------------------------------------------------ view */

  return (
    <div
      className={`roam-canvas flex h-full min-h-0 flex-col ${
        messages.length === 0 ? "roam-canvas-home" : ""
      }`}
      onPaste={handlePaste}
    >
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragging(false);
        }}
        onDrop={handleDrop}
        className="roam-thread flex-1 overflow-y-auto px-3 py-4 sm:px-5 sm:py-6 md:px-8 md:py-8"
      >
        <div
          className={`mx-auto w-full max-w-[1100px] ${
            messages.length === 0 ? "flex min-h-full flex-col" : ""
          }`}
        >
          {messages.length === 0 ? (
            <HomeScreen
              onChooseFile={() => fileInput.current?.click()}
              onNewPrompt={() => composerRef.current?.focus()}
              onOpenCampaign={(id) => onActiveCampaignChange?.(id)}
              onOpenSettings={(tab) => onOpenSettings?.(tab)}
              onShowResults={() => onShowResults?.()}
              dragging={dragging}
            />
          ) : (
            <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-6">
              {messages.map((msg) => (
                <CanvasBubble
                  key={msg.id}
                  message={msg}
                  busyCreative={busyCreative}
                  attachmentPreviewUrls={attachmentPreviewUrls.current}
                  patchCreative={patchCreative}
                  renderAd={renderAd}
                  makeReelVideo={makeReelVideo}
                  publishCreative={publishCreative}
                  onAnswerQuestions={(text) => void runPipeline({ instruction: text })}
                  onRemix={(creative) => {
                    const review = creative.payload.production_review;
                    const instruction = review?.verdict === "revise"
                      ? `Create a revised replacement for this ${creative.platform} concept: ${creative.payload.concept_name || creative.payload.hook}. Preserve the useful strategic angle, but directly fix these review issues: ${(review.issues ?? []).join("; ")}. Follow these actions: ${(review.next_actions ?? []).join("; ")}. Keep the product facts grounded in the supplied media and brief. Return a genuinely improved storyboard and export, not just rewritten captions.`
                      : `Remix the ${creative.platform} ad ("${creative.payload.hook}") using a fresh strategic angle, a different opening visual and a different framework. Make the storyboard and production treatment meaningfully distinct.`;
                    void runPipeline({ instruction });
                  }}
                />
              ))}

              {running && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <AgentAvatar size={18} />
                  <span className="font-medium text-primary">
                    working
                    <span aria-hidden className="roam-cursor" />
                  </span>
                </div>
              )}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* One-click approval gate */}
      {!running && publishable.length > 0 && (
        <div className="shrink-0 border-t border-border bg-card/95 px-4 py-2.5 backdrop-blur">
          <div className="mx-auto flex w-full max-w-[1040px] flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {publishable.length} ad{publishable.length === 1 ? "" : "s"} ready.
              Review them, then publish in one go.
            </p>
            <Button
              size="sm"
              onClick={approveAndPublishAll}
              disabled={publishing}
              className="shadow-pixel"
            >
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
      <footer
        className={`roam-composer-dock shrink-0 px-3 py-3 backdrop-blur-xl md:px-8 md:py-4 ${
          messages.length === 0
            ? "roam-composer-home border-t-0 bg-transparent pt-1"
            : "border-t border-border/70 bg-card/90"
        }`}
      >
        <div className="roam-composer mx-auto w-full max-w-[1040px]">
          {/* Quick prompts: the agent should need as little typing as
              possible, so the common jobs are one click away. They only
              make sense once there is work to change. */}
          {!running && !instruction.trim() && creatives.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt.label}
                  type="button"
                  onClick={() => {
                    plannedCampaignRef.current = undefined;
                    instructionRef.current = prompt.instruction;
                    setInstruction(prompt.instruction);
                    composerRef.current?.focus();
                  }}
                  className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                >
                  {prompt.label}
                </button>
              ))}
            </div>
          )}

          {attachments.length > 0 && (
            <section className="mb-3 max-h-[32vh] overflow-y-auto rounded-2xl border border-border/70 bg-background/80 p-3 shadow-sm sm:max-h-none sm:overflow-visible" aria-label="Queued attachments">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">Attachments</span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                    {attachments.length} queued
                  </span>
                  <span className="text-[11px] text-muted-foreground">Not sent until you run the agent · max 12</span>
                </div>
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  onClick={() => {
                    for (const attachment of attachments) {
                      releasePreviewIfUnused(attachment.id);
                    }
                    setAttachments([]);
                  }}
                >
                  Remove all
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {attachments.map((attachment) => (
                  <div key={attachment.id} className="group flex min-w-0 items-center gap-3 rounded-md border border-border/80 bg-card/70 p-2">
                    {attachment.kind === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={
                          attachmentPreviewUrls.current.get(attachment.id) ??
                          attachment.public_url
                        }
                        alt={`Preview of ${attachment.filename}`}
                        className="size-12 shrink-0 rounded object-cover"
                      />
                    ) : (
                      <div className="flex size-12 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
                        <Film className="size-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium" title={attachment.filename}>{attachment.filename}</p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        {attachment.kind === "image" ? "Image" : "Video"} · {formatFileSize(attachment.bytes)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={running}
                      className="flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                      onClick={() => {
                        releasePreviewIfUnused(attachment.id);
                        setAttachments((current) =>
                          current.filter((item) => item.id !== attachment.id)
                        );
                      }}
                      aria-label={`Remove ${attachment.filename}`}
                      title="Remove file"
                    >
                      <X className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {messages.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
              <Button size="sm" variant="outline" onClick={() => setTrendOpen(true)}>
                <TrendingUp className="size-3.5" /> Find trending formats
              </Button>
              <span className="hidden text-[10px] text-muted-foreground sm:inline">Find a format, then make it yours</span>
            </div>
          )}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`rounded-md border bg-background transition-[border-color,box-shadow] ${
              dragging
                ? "border-primary bg-primary/5 ring-2 ring-primary/25"
                : "border-border focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/25"
            }`}
          >
            {/* The shell owns the border and the focus ring, so the field
                itself never draws a second outline. */}
            <textarea
              ref={composerRef}
              rows={2}
              value={instruction}
              onChange={(e) => {
                instructionRef.current = e.target.value;
                setInstruction(e.target.value);
                // Editing the idea by hand means it is no longer pinned to the
                // product the plan slot targeted.
                plannedCampaignRef.current = undefined;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (uploadLockRef.current) {
                    toast.info("Wait for media to finish uploading, then send again.");
                    return;
                  }
                  void runPipeline();
                }
              }}
              placeholder={
                activeCampaign
                  ? `Anything else about ${activeCampaign.product_name}?`
                  : "What are you selling? Paste or drop an image, or type it."
              }
              className="block outline-none w-full min-h-[88px] resize-y bg-transparent px-4 py-4 text-[14px] leading-6 text-foreground outline-none placeholder:text-muted-foreground/80 disabled:opacity-50"
            />
            <div className="flex items-center justify-between gap-2 border-t border-border/70 px-3 py-2">
              <input
                ref={fileInput}
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={async (e) => {
                  const files = Array.from(e.target.files ?? []);
                  await uploadFiles(files);
                }}
              />
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => fileInput.current?.click()}
                  disabled={uploading || running}
                  aria-label="Add media"
                  title="Add media"
                >
                  {uploading ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Plus className="size-4" />
                  )}
                  <span className="hidden sm:inline">Add media</span>
                </Button>
                {messages.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setPlanOpen(true)}
                    disabled={running}
                    title="Plan a posting cadence across your products"
                  >
                    <Calendar className="size-3.5" />
                    Plan
                  </Button>
                )}
                {activeCampaign && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      // Start a clean thread for a new product. The previous
                      // one stays in the Campaigns library, so the agent can
                      // keep working on several products.
                      activeCampaignRef.current = null;
                      lastAssetIdRef.current = null;
                      plannedCampaignRef.current = undefined;
                      setActiveCampaign(null);
                      onActiveCampaignChange?.(null);
                      for (const url of attachmentPreviewUrls.current.values()) {
                        URL.revokeObjectURL(url);
                      }
                      attachmentPreviewUrls.current.clear();
                      setMessages([]);
                      setAttachments([]);
                      instructionRef.current = "";
                      setInstruction("");
                    }}
                    disabled={running}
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

          <p className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 font-mono text-[10px] text-muted-foreground sm:text-[11px]">
            <span>Enter to run · Shift + Enter for a new line</span>
            {attachments.length > 0 && (
              <span>{attachments.length} file{attachments.length === 1 ? "" : "s"} queued</span>
            )}
          </p>
        </div>
      </footer>

      <Dialog open={trendOpen} onOpenChange={setTrendOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Find a format worth adapting</DialogTitle>
            <DialogDescription>
              Roam researches recent public examples, breaks down the creative pattern, then turns the reference into an original concept for your product.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={trendPlatform}
                onChange={(event) => setTrendPlatform(event.target.value as SocialPlatform)}
                className="h-9 rounded-md border border-border bg-background px-3 text-sm"
              >
                <option value="instagram">Instagram Reels</option>
                <option value="tiktok">TikTok</option>
                <option value="youtube">YouTube Shorts</option>
              </select>
              <Button size="sm" onClick={() => void findTrendingFormats()} disabled={trendLoading}>
                {trendLoading ? <Loader2 className="animate-spin" /> : <Search />}
                {trendLoading ? "Researching" : "Find trends"}
              </Button>
            </div>
            {trendResearch && (
              <>
                <p className="text-xs text-muted-foreground">{trendResearch.note}</p>
                <div className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                  <p className="font-medium text-foreground">What Roam can verify</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    {trendResearch.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}
                  </ul>
                </div>
                {trendResearch.signals.length > 0 ? (
                  <div className="space-y-3">
                    {trendResearch.signals.map((signal, index) => (
                      <article key={`${signal.url}-${index}`} className="rounded-md border border-border bg-background p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-medium">{signal.title}</p>
                              <Badge variant="secondary">Research priority {signal.priorityScore}/100</Badge>
                              <Badge variant="outline">{signal.sourceCount} query match{signal.sourceCount === 1 ? "" : "es"}</Badge>
                              {signal.metricEvidence.raw.length > 0 && <Badge variant="outline">Metrics mentioned</Badge>}
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{signal.summary}</p>
                            <p className="mt-2 text-[11px] text-muted-foreground">{signal.priorityReasons.join(" · ")}</p>
                            {signal.metricEvidence.raw.length > 0 && (
                              <p className="mt-2 text-xs">Source mentions: {signal.metricEvidence.raw.join(", ")}. These are indexed mentions, not live-verified stats.</p>
                            )}
                            {signal.breakdown && (
                              <div className="mt-3 grid gap-2 rounded-md bg-muted/40 p-3 text-xs sm:grid-cols-2">
                                <p><span className="font-medium text-foreground">Hook:</span> {signal.breakdown.hook}</p>
                                <p><span className="font-medium text-foreground">Format:</span> {signal.breakdown.format}</p>
                                <p><span className="font-medium text-foreground">Story:</span> {signal.breakdown.story}</p>
                                <p><span className="font-medium text-foreground">Pacing:</span> {signal.breakdown.pacing}</p>
                                <p><span className="font-medium text-foreground">Visuals:</span> {signal.breakdown.visualApproach}</p>
                                <p><span className="font-medium text-foreground">Editing:</span> {signal.breakdown.editing}</p>
                                <p><span className="font-medium text-foreground">Audio:</span> {signal.breakdown.audio}</p>
                                <p><span className="font-medium text-foreground">Payoff:</span> {signal.breakdown.payoff}</p>
                                <p className="sm:col-span-2"><span className="font-medium text-foreground">Reusable principle:</span> {signal.breakdown.reusablePrinciple}</p>
                                <p className="sm:col-span-2 text-muted-foreground">Analysis confidence: {signal.breakdown.confidence}. {signal.breakdown.evidence}</p>
                              </div>
                            )}
                            <a href={signal.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline">
                              Open reference <ExternalLink className="size-3" />
                            </a>
                          </div>
                          <Button size="sm" onClick={() => adaptTrend(signal)}>Adapt this</Button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-md border border-dashed border-border p-5 text-sm text-muted-foreground">
                    No references found. Check your trend research configuration or try another platform/product niche.
                  </div>
                )}
              </>
            )}
            {!trendResearch && !trendLoading && (
              <div className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                Search for current examples in your product category. Roam will show the sources before you choose one to adapt.
              </div>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>

      <ContentPlanDialog
        open={planOpen}
        onOpenChange={setPlanOpen}
        campaignId={activeCampaign?.id ?? null}
        onUseIdea={(idea) => {
          plannedCampaignRef.current = idea.campaignId;
          instructionRef.current = idea.instruction;
          setInstruction(idea.instruction);
          setPlanOpen(false);
          requestAnimationFrame(() => composerRef.current?.focus());
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------- message view */

function CanvasBubble({
  message,
  busyCreative,
  attachmentPreviewUrls,
  patchCreative,
  renderAd,
  makeReelVideo,
  publishCreative,
  onRemix,
  onAnswerQuestions,
}: {
  message: CanvasMessage;
  busyCreative: string | null;
  attachmentPreviewUrls: Map<string, string>;
  patchCreative: (id: string, patch: Record<string, unknown>) => Promise<void>;
  renderAd: (id: string, format: string, style?: AdStyle) => Promise<void>;
  makeReelVideo: (
    id: string,
    format: "story" | "landscape",
    style?: AdStyle
  ) => Promise<void>;
  publishCreative: (id: string, scheduledFor?: string | null) => Promise<void>;
  onRemix: (creative: Creative) => void;
  onAnswerQuestions?: (text: string) => void;
}) {
  const isUser = message.role === "user";

  return (
    <div
      className={`flex flex-col gap-2 ${isUser ? "items-end" : "items-start"}`}
    >
      {!isUser && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <AgentAvatar size={18} />
          <AgentLabel />
        </div>
      )}

      <div className={isUser ? "max-w-[80%] space-y-2" : "w-full space-y-3"}>
        {message.blocks.map((block, index) => (
          <CanvasBlockView
            key={index}
            block={block}
            isUser={isUser}
            busyCreative={busyCreative}
            imagePreviewUrl={
              block.kind === "attachment"
                ? attachmentPreviewUrls.get(block.asset.id)
                : undefined
            }
            patchCreative={patchCreative}
            renderAd={renderAd}
            makeReelVideo={makeReelVideo}
            publishCreative={publishCreative}
            onRemix={onRemix}
            onAnswerQuestions={onAnswerQuestions}
          />
        ))}
      </div>
    </div>
  );
}

function CanvasBlockView({
  block,
  isUser,
  busyCreative,
  imagePreviewUrl,
  patchCreative,
  renderAd,
  makeReelVideo,
  publishCreative,
  onRemix,
  onAnswerQuestions,
}: {
  block: CanvasBlock;
  isUser: boolean;
  busyCreative: string | null;
  imagePreviewUrl?: string;
  patchCreative: (id: string, patch: Record<string, unknown>) => Promise<void>;
  renderAd: (id: string, format: string, style?: AdStyle) => Promise<void>;
  makeReelVideo: (
    id: string,
    format: "story" | "landscape",
    style?: AdStyle
  ) => Promise<void>;
  publishCreative: (id: string, scheduledFor?: string | null) => Promise<void>;
  onRemix: (creative: Creative) => void;
  onAnswerQuestions?: (text: string) => void;
}) {
  switch (block.kind) {
    case "text":
      return (
        <div className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-foreground">
          {isUser ? (
            <p className="whitespace-pre-wrap leading-relaxed">{block.text}</p>
          ) : (
            <div className="agent-markdown space-y-3 leading-relaxed [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  p: ({ children }) => (
                    <p className="text-sm leading-6 text-foreground/90">{children}</p>
                  ),
                  h1: ({ children }) => (
                    <h1 className="border-b border-border pb-2 text-xl font-semibold tracking-tight">
                      {children}
                    </h1>
                  ),
                  h2: ({ children }) => (
                    <h2 className="mt-5 text-lg font-semibold tracking-tight text-foreground">
                      {children}
                    </h2>
                  ),
                  h3: ({ children }) => (
                    <h3 className="mt-4 text-sm font-semibold text-foreground">{children}</h3>
                  ),
                  ul: ({ children }) => (
                    <ul className="list-disc space-y-1.5 pl-5 marker:text-primary">{children}</ul>
                  ),
                  ol: ({ children }) => (
                    <ol className="list-decimal space-y-1.5 pl-5 marker:font-semibold marker:text-primary">
                      {children}
                    </ol>
                  ),
                  li: ({ children }) => (
                    <li className="pl-1 text-sm leading-6 text-foreground/90">{children}</li>
                  ),
                  strong: ({ children }) => (
                    <strong className="font-semibold text-foreground">{children}</strong>
                  ),
                  a: ({ href, children }) => (
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary"
                    >
                      {children}
                    </a>
                  ),
                  blockquote: ({ children }) => (
                    <blockquote className="rounded-r-md border-l-2 border-primary bg-primary/5 py-2 pl-3 pr-2 text-sm text-muted-foreground">
                      {children}
                    </blockquote>
                  ),
                  pre: ({ children }) => (
                    <pre className="overflow-x-auto rounded-lg border border-border bg-muted/60 p-4 text-xs leading-5">
                      {children}
                    </pre>
                  ),
                  code: ({ children }) => (
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.9em] text-primary">
                      {children}
                    </code>
                  ),
                  table: ({ children }) => <MarkdownTable>{children}</MarkdownTable>,
                  thead: ({ children }) => (
                    <thead className="bg-muted/50 text-muted-foreground">{children}</thead>
                  ),
                  tr: ({ children }) => (
                    <tr className="transition-colors even:bg-muted/20 hover:bg-muted/40">
                      {children}
                    </tr>
                  ),
                  th: ({ children }) => (
                    <th className="whitespace-nowrap border-b border-border px-3 py-2 font-semibold">
                      {children}
                    </th>
                  ),
                  td: ({ children }) => (
                    <td className="border-b border-border/70 px-3 py-2 text-foreground/90">
                      {children}
                    </td>
                  ),
                  hr: () => <hr className="my-4 border-border" />,
                }}
              >
                {block.text}
              </ReactMarkdown>
            </div>
          )}
        </div>
      );

    case "questions":
      return (
        <QuestionsCard
          intro={block.intro}
          questions={block.questions}
          submitLabel={block.submitLabel}
          onSubmit={(text) => onAnswerQuestions?.(text)}
        />
      );

    case "attachment":
      return (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {block.asset.kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imagePreviewUrl ?? block.asset.public_url}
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

    case "video_progress":
      return <VideoProgressCard block={block} />;

    case "creative":
      return (
        <CreativeCard
          creative={block.creative}
          campaign={block.campaign}
          busyKey={busyCreative}
          onPatch={patchCreative}
          onRender={renderAd}
          onMakeVideo={makeReelVideo}
          onPublish={publishCreative}
          onRemix={onRemix}
        />
      );

    case "error":
      return (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/[0.04] px-4 py-3"
        >
          <p className="text-sm font-semibold text-destructive">Couldn&apos;t finish this run</p>
          <p className="mt-1 text-sm leading-6 text-foreground/80">{block.message}</p>
        </div>
      );

    default:
      return null;
  }
}

function StepTrail({ steps }: { steps: CanvasStep[] }) {
  const doneCount = steps.filter((s) => s.status === "done" || s.status === "skipped").length;
  const pct = steps.length ? Math.round((doneCount / steps.length) * 100) : 0;
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card shadow-sm">
      <div className="flex items-center justify-between border-b border-border bg-muted/30 px-3 py-1.5 text-[11px]">
        <span className="font-medium text-foreground">Workflow Progress</span>
        <span className="font-mono text-muted-foreground">{doneCount}/{steps.length} · {pct}%</span>
      </div>
      <div className="h-1 w-full bg-muted">
        <div
          className="h-full bg-primary transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
      <ol>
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
              {step.status === "running" && (
                <span aria-hidden className="roam-cursor" />
              )}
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
    </div>
  );
}

function VideoProgressCard({
  block,
}: {
  block: Extract<CanvasBlock, { kind: "video_progress" }>;
}) {
  const pct = Math.max(0, Math.min(100, Math.round((block.progress ?? 0) * 100)));
  const isError = block.stage === "error";
  const stageLabel = {
    preparing: "Preparing frames",
    rendering: "Compositing in Remotion",
    audio: "Mixing audio",
    done: "Finalizing",
    error: "Needs attention",
  }[block.stage];
  const shots = block.shots?.length ? block.shots : ["Opening", "Detail", "Proof", "Payoff"];

  return (
    <div className="overflow-hidden rounded-lg border border-primary/30 bg-card shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-primary/[0.06] px-3 py-2">
        <div className="flex items-center gap-2 text-xs font-medium">
          {isError ? (
            <Film className="size-3.5 text-destructive" />
          ) : (
            <Loader2 className="size-3.5 animate-spin text-primary" />
          )}
          Building the MP4
          <span className="font-mono text-[10px] text-muted-foreground">· {stageLabel}</span>
        </div>
        <span className="font-mono text-[11px] text-primary">{pct}%</span>
      </div>

      <div className="h-1.5 w-full overflow-hidden bg-muted">
        <div
          className={`h-full transition-all duration-500 ${isError ? "bg-destructive" : "bg-primary"}`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex gap-2 overflow-hidden px-3 py-3">
        {shots.slice(0, 5).map((shot, index) => (
          <div key={`${block.creativeId}-shot-${index}`} className="min-w-0 flex-1 space-y-1.5">
            <div
              className="relative aspect-[9/14] overflow-hidden rounded border border-border bg-muted"
              style={{ animationDelay: `${index * 140}ms` }}
            >
              <div className="absolute inset-0 bg-gradient-to-br from-primary/15 via-muted to-secondary/10" />
              <div className="absolute inset-x-0 top-0 h-px bg-primary/50" />
              <div className="absolute bottom-2 left-2 right-2 h-1.5 rounded-full bg-foreground/10" />
              <div className="absolute bottom-4 left-2 right-5 h-1 rounded-full bg-foreground/10" />
              {block.stage !== "done" && !isError ? (
                <div className="absolute inset-0 animate-pulse bg-gradient-to-r from-transparent via-background/50 to-transparent" />
              ) : null}
              <span className="absolute left-1.5 top-1 font-mono text-[9px] text-muted-foreground">
                {String(index + 1).padStart(2, "0")}
              </span>
            </div>
            <p className="truncate text-[9px] text-muted-foreground" title={shot}>
              {shot}
            </p>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2">
        <p className="min-w-0 truncate text-[11px] text-muted-foreground">{block.detail}</p>
        <span className="shrink-0 font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
          remotion
        </span>
      </div>
    </div>
  );
}

function VisionCard({ notes }: { notes: VisionNotes }) {
  return (
    <div className="rounded-md border border-border bg-card p-3 text-xs">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          What Roam saw
        </p>
        {(notes.visual_mood || notes.suggested_style) && (
          <div className="flex items-center gap-1.5">
            {notes.visual_mood && (
              <span className="text-[11px] text-muted-foreground">
                {notes.visual_mood}
              </span>
            )}
            {notes.suggested_style && (
              <Badge variant="outline" className="font-mono text-[10px]">
                style: {notes.suggested_style}
              </Badge>
            )}
          </div>
        )}
      </div>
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
  onMakeVideo,
  onPublish,
  onRemix,
}: {
  creative: Creative;
  campaign: Campaign | null;
  busyKey: string | null;
  onPatch: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onRender: (id: string, format: string, style?: AdStyle) => Promise<void>;
  onMakeVideo: (
    id: string,
    format: "story" | "landscape",
    style?: AdStyle
  ) => Promise<void>;
  onPublish: (id: string, scheduledFor?: string | null) => Promise<void>;
  onRemix: (creative: Creative) => void;
}) {
  const rendered = creative.payload.rendered_url as string | undefined;
  const renderedVideo = creative.payload.rendered_video_url as
    | string
    | undefined;
  const [previewMode, setPreviewMode] = useState<"image" | "video">(
    renderedVideo ? "video" : "image"
  );
  const [sourceImageFailed, setSourceImageFailed] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduledFor, setScheduledFor] = useState("");
  const activeFormat =
    (creative.payload.rendered_format as string | undefined) ??
    (creative.platform === "youtube"
      ? "landscape"
      : creative.platform === "tiktok"
        ? "story"
        : "portrait");
  const activeStyle: AdStyle =
    (creative.payload.rendered_style as AdStyle | undefined) ??
    (creative.payload.visual_style as AdStyle | undefined) ??
    "editorial";
  const isApproved = creative.status === "approved";
  const isPublished = creative.status === "published";
  const [hook, setHook] = useState(creative.payload.hook ?? "");
  const [caption, setCaption] = useState(creative.payload.caption ?? "");
  const [youtubeTitle, setYoutubeTitle] = useState(
    creative.payload.youtube_title ?? ""
  );

  useEffect(() => {
    if (renderedVideo) setPreviewMode("video");
  }, [renderedVideo]);

  useEffect(() => {
    setSourceImageFailed(false);
  }, [creative.asset_id]);

  useEffect(() => {
    setHook(creative.payload.hook ?? "");
    setCaption(creative.payload.caption ?? "");
    setYoutubeTitle(creative.payload.youtube_title ?? "");
  }, [
    creative.id,
    creative.payload.hook,
    creative.payload.caption,
    creative.payload.youtube_title,
  ]);

  // Inline edits are debounced so every keystroke does not hit the API.
  const hookTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ytTitleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  function commitYoutubeTitle(value: string) {
    setYoutubeTitle(value);
    if (ytTitleTimer.current) clearTimeout(ytTitleTimer.current);
    ytTitleTimer.current = setTimeout(() => {
      void onPatch(creative.id, { payload: { youtube_title: value } });
    }, 600);
  }

  const captionLimit = CAPTION_LIMIT[creative.platform] ?? 2200;
  const overLimit = caption.length > captionLimit;
  const warnings = creative.payload.preflight_warnings ?? [];
  const preflight = creative.payload.preflight;
  const preflightTone =
    preflight && preflight.grade !== "D"
      ? preflight.grade === "C"
        ? "border-inferred/40 bg-inferred/10 text-inferred"
        : "border-measured/40 bg-measured/10 text-measured"
      : "border-destructive/40 bg-destructive/10 text-destructive";

  return (
    <article className="overflow-hidden rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="text-[10px]">
            {PLATFORM_LABEL[creative.platform]}
          </Badge>
          <Badge
            variant={isPublished ? "default" : "outline"}
            className="text-[10px]"
          >
            {creative.status}
          </Badge>
          {creative.payload.framework && (
            <Badge variant="outline" className="font-mono text-[10px]">
              {creative.payload.framework}
            </Badge>
          )}
          {creative.payload.creative_format && (
            <Badge variant="outline" className="text-[10px]">
              {String(creative.payload.creative_format).replaceAll("_", " ")}
            </Badge>
          )}
          {creative.payload.angle_score?.composite && (
            <Badge
              variant="outline"
              className="border-inferred/40 bg-inferred/10 font-mono text-[10px] text-inferred"
            >
              score {creative.payload.angle_score.composite}/10
            </Badge>
          )}
          {preflight && (
            <Badge
              variant="outline"
              className={`font-mono text-[10px] ${preflightTone}`}
              title="Deterministic preflight score, recomputed from the copy"
            >
              {preflight.grade} · {preflight.total}/10
            </Badge>
          )}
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

      {(creative.payload.concept_name || creative.payload.strategic_angle) && (
        <div className="border-b border-border px-3 py-2">
          <p className="text-sm font-semibold">{creative.payload.concept_name || "Creative concept"}</p>
          {creative.payload.strategic_angle && (
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{creative.payload.strategic_angle}</p>
          )}
          {creative.payload.audience_tension && (
            <p className="mt-1 text-[10px] text-muted-foreground">Audience tension: {creative.payload.audience_tension}</p>
          )}
          {creative.payload.opening_visual && (
            <p className="mt-1 text-[10px] text-muted-foreground">Opening visual: {creative.payload.opening_visual}</p>
          )}
          {creative.payload.experiment_hypothesis && (
            <p className="mt-1 text-[10px] text-muted-foreground">Test: {creative.payload.experiment_hypothesis}</p>
          )}
          {Array.isArray(creative.payload.proof_required) && creative.payload.proof_required.length > 0 && (
            <p className="mt-1 text-[10px] text-muted-foreground">Proof needed: {creative.payload.proof_required.join(" · ")}</p>
          )}
        </div>
      )}

      <div className="grid gap-3 p-3 sm:grid-cols-[200px_1fr]">
        <div className="space-y-2">
          {renderedVideo && (
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setPreviewMode("video")}
                className={`flex-1 rounded border px-2 py-0.5 font-mono text-[10px] ${
                  previewMode === "video"
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border text-muted-foreground"
                }`}
              >
                {creative.platform === "youtube" ? "YouTube Short MP4" : creative.platform === "tiktok" ? "TikTok MP4" : "Reel MP4"}
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode("image")}
                className={`flex-1 rounded border px-2 py-0.5 font-mono text-[10px] ${
                  previewMode === "image"
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border text-muted-foreground"
                }`}
              >
                Ad PNG
              </button>
            </div>
          )}

          {busyKey === `video-${creative.id}` ? (
            <div className="space-y-2 rounded border border-primary/30 bg-primary/[0.06] p-3">
              <div className="flex items-center gap-2 text-[11px] font-medium">
                <Loader2 className="size-3.5 animate-spin text-primary" />
                Rendering MP4 in Remotion…
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(creative.payload.scene_plan ?? []).slice(0, 4).map((scene, index) => (
                  <div
                    key={`busy-${creative.id}-${index}`}
                    className="aspect-[9/14] animate-pulse rounded-sm border border-primary/20 bg-gradient-to-br from-primary/20 via-muted to-secondary/10"
                    title={scene.shot}
                  />
                ))}
              </div>
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                Storyboard frames are being composited. The finished cut will appear here.
              </p>
            </div>
          ) : previewMode === "video" && renderedVideo ? (
            <video
              src={renderedVideo}
              controls
              playsInline
              className="w-full rounded border border-border bg-background"
            />
          ) : rendered ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={rendered}
              alt="Rendered ad"
              className="w-full rounded border border-border"
            />
          ) : creative.asset_id && !sourceImageFailed ? (
            <div className="space-y-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/assets/file/${creative.asset_id}`}
                alt="Uploaded product photo"
                onError={() => setSourceImageFailed(true)}
                className="aspect-[4/5] w-full rounded border border-border bg-background object-contain"
              />
              <p className="text-center text-[10px] text-muted-foreground">
                Uploaded photo · ad render pending
              </p>
            </div>
          ) : (
            <div className="flex aspect-[4/5] items-center justify-center rounded border border-dashed border-border text-[11px] text-muted-foreground">
              no image yet
            </div>
          )}

          {(creative.payload.scene_plan ?? []).length > 0 && (
            <details className="rounded border border-border bg-muted/20 p-2">
              <summary className="cursor-pointer text-[10px] font-medium">
                Production plan · {creative.payload.scene_plan?.length} shots
              </summary>
              <div className="mt-2 space-y-2">
                {(creative.payload.scene_plan ?? []).map((scene, index) => (
                  <div key={`${creative.id}-scene-${index}`} className="border-l-2 border-primary/40 pl-2">
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-medium">{String(index + 1).padStart(2, "0")} · {scene.shot}</span>
                      <span className="shrink-0 font-mono text-muted-foreground">{scene.start_sec}s · {scene.duration_sec}s</span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">{scene.action}</p>
                    {scene.edit && <p className="text-[10px] text-muted-foreground">Edit: {scene.edit}</p>}
                    {scene.voiceover && <p className="mt-1 text-[10px]">“{scene.voiceover}”</p>}
                    {scene.audio_direction && <p className="text-[10px] text-muted-foreground">Sound: {scene.audio_direction}</p>}
                  </div>
                ))}
              </div>
              {creative.payload.production_notes && (
                <p className="mt-2 border-t border-border pt-2 text-[10px] leading-relaxed text-muted-foreground">{creative.payload.production_notes}</p>
              )}
            </details>
          )}

          {renderedVideo && (
            <div className="space-y-1.5 rounded border border-border bg-muted/20 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-medium">Production check</span>
                {creative.payload.production_qa ? (
                  <Badge variant={creative.payload.production_qa.score >= 75 ? "secondary" : "destructive"} className="text-[10px]">
                    {creative.payload.production_qa.score}/100 technical
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-[10px]">Not inspected</Badge>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                <Badge variant="outline" className="text-[10px]">
                  {creative.payload.rendered_audio_mode?.replaceAll("_", " ") ?? "audio unverified"}
                </Badge>
                {creative.payload.production_qa?.checks.map((check) => (
                  <Badge key={check.label} variant={check.passed ? "secondary" : "destructive"} className="text-[10px]">
                    {check.passed ? "✓" : "!"} {check.label}
                  </Badge>
                ))}
              </div>
              {creative.payload.production_qa?.warnings?.length ? (
                <p className="text-[10px] leading-relaxed text-destructive">
                  {creative.payload.production_qa.warnings.join(" · ")}
                </p>
              ) : (
                <p className="text-[10px] leading-relaxed text-muted-foreground">Technical export checks passed. This does not predict views or creative quality.</p>
              )}
            </div>
          )}

          {creative.payload.rendered_visual_review && (
            <div className="space-y-1 rounded border border-border bg-muted/20 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-medium">Rendered-frame inspection</span>
                <Badge variant={creative.payload.rendered_visual_review.score >= 7 && creative.payload.rendered_visual_review.product_visible ? "secondary" : "destructive"} className="text-[10px]">
                  {creative.payload.rendered_visual_review.score}/10 visual
                </Badge>
              </div>
              <p className="text-[10px] text-muted-foreground">{creative.payload.rendered_visual_review.composition}</p>
              <p className="text-[10px] text-muted-foreground">Text: {creative.payload.rendered_visual_review.text_legibility}</p>
              {!creative.payload.rendered_visual_review.product_visible && (
                <p className="text-[10px] text-destructive">The product was not clearly visible in the sampled frames.</p>
              )}
              {creative.payload.rendered_visual_review.issues.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[10px] text-destructive">
                  {creative.payload.rendered_visual_review.issues.map((issue, index) => <li key={`${creative.id}-visual-issue-${index}`}>{issue}</li>)}
                </ul>
              )}
              <p className="text-[10px] text-muted-foreground">{creative.payload.rendered_visual_review.evidence}</p>
            </div>
          )}

          {creative.payload.production_review && (
            <div className="space-y-1.5 rounded border border-border bg-muted/20 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-medium">Creative director review</span>
                <Badge
                  variant={creative.payload.production_review.verdict === "ready" ? "secondary" : creative.payload.production_review.verdict === "revise" ? "destructive" : "outline"}
                  className="text-[10px]"
                >
                  {creative.payload.production_review.verdict.replaceAll("_", " ")} · {creative.payload.production_review.score}/10
                </Badge>
              </div>
              {creative.payload.production_review.issues.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[10px] text-destructive">
                  {creative.payload.production_review.issues.map((issue, index) => <li key={`${creative.id}-review-issue-${index}`}>{issue}</li>)}
                </ul>
              )}
              {creative.payload.production_review.next_actions.length > 0 && (
                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  Next: {creative.payload.production_review.next_actions.join(" · ")}
                </p>
              )}
              <p className="text-[10px] text-muted-foreground">{creative.payload.production_review.evidence}</p>
            </div>
          )}

          {/* Style lock switcher */}
          <div className="flex flex-wrap gap-1">
            {STYLE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={busyKey === `render-${creative.id}`}
                onClick={() =>
                  void onRender(creative.id, activeFormat, option.id)
                }
                className={`rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                  activeStyle === option.id
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          {creative.platform === "youtube" && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>YouTube title</span>
                <span className="font-mono tabular-nums">
                  {youtubeTitle.length}/100
                </span>
              </div>
              <Input
                value={youtubeTitle}
                onChange={(e) => commitYoutubeTitle(e.target.value)}
                className="h-8 text-xs font-medium"
                placeholder="YouTube video title"
              />
            </div>
          )}

          <Input
            value={hook}
            onChange={(e) => commitHook(e.target.value)}
            className="h-8 text-xs font-medium"
          />
          <div className="space-y-1">
            <Textarea
              rows={5}
              value={caption}
              onChange={(e) => commitCaption(e.target.value)}
              className="text-xs"
            />
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span>
                {creative.payload.hook_formula
                  ? `Hook: ${creative.payload.hook_formula}`
                  : ""}
              </span>
              <span
                className={`font-mono tabular-nums ${
                  overLimit ? "text-destructive" : ""
                }`}
              >
                {caption.length}/{captionLimit}
              </span>
            </div>
          </div>

          {(creative.payload.on_screen_text ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1">
              {(creative.payload.on_screen_text ?? []).map((line, index) => (
                <Badge
                  key={index}
                  variant="outline"
                  className="text-[10px] font-normal"
                >
                  {line}
                </Badge>
              ))}
            </div>
          )}

          {(creative.payload.hashtags ?? []).length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {(creative.payload.hashtags ?? []).join(" ")}
            </p>
          )}

          {warnings.length > 0 && (
            <div className="rounded border border-unknown/40 bg-unknown/10 px-2 py-1 text-[11px] text-unknown">
              {warnings[0]}
            </div>
          )}

          {preflight && (
            <details className="text-[11px] text-muted-foreground">
              <summary className="cursor-pointer">
                Creative score {preflight.total}/10 · grade {preflight.grade}
              </summary>
              <div className="mt-1.5 space-y-1.5 rounded border border-border bg-muted/30 p-2">
                {(Object.keys(preflight.dimensions) as Array<
                  keyof typeof preflight.dimensions
                >).map((key) => {
                  const value = preflight.dimensions[key];
                  return (
                    <div key={key} className="flex items-center gap-2">
                      <span className="w-20 shrink-0 text-[10px] uppercase tracking-wide">
                        {PREFLIGHT_LABELS[key]}
                      </span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
                        <span
                          className={`block h-full rounded-full ${
                            value >= 7
                              ? "bg-measured"
                              : value >= 5.5
                                ? "bg-inferred"
                                : "bg-destructive"
                          }`}
                          style={{ width: `${(value / 10) * 100}%` }}
                        />
                      </span>
                      <span className="w-7 shrink-0 text-right font-mono text-[10px] tabular-nums">
                        {value}
                      </span>
                    </div>
                  );
                })}
                {preflight.fixes.length > 0 && (
                  <ul className="space-y-1 pt-1">
                    {preflight.fixes.map((fix) => (
                      <li key={fix} className="flex gap-1.5">
                        <span className="text-primary">→</span>
                        <span>{fix}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          )}

          {creative.payload.why_it_works && (
            <p className="rounded border border-border bg-muted/40 px-2 py-1.5 text-[11px] leading-5 text-muted-foreground">
              <span className="font-medium text-foreground">Why: </span>
              {creative.payload.why_it_works}
            </p>
          )}

          {(creative.payload.script ||
            creative.payload.tease ||
            creative.payload.reveal ||
            creative.payload.payoff) && (
            <details className="text-[11px] text-muted-foreground">
              <summary className="cursor-pointer">
                Reel beats &amp; script
              </summary>
              <div className="mt-1.5 space-y-1 rounded border border-border bg-muted/30 p-2">
                {creative.payload.tease && (
                  <p>
                    <span className="font-mono text-[10px] uppercase text-primary">
                      Tease:{" "}
                    </span>
                    {creative.payload.tease}
                  </p>
                )}
                {creative.payload.reveal && (
                  <p>
                    <span className="font-mono text-[10px] uppercase text-primary">
                      Reveal:{" "}
                    </span>
                    {creative.payload.reveal}
                  </p>
                )}
                {creative.payload.payoff && (
                  <p>
                    <span className="font-mono text-[10px] uppercase text-primary">
                      Payoff:{" "}
                    </span>
                    {creative.payload.payoff}
                  </p>
                )}
                {creative.payload.script && (
                  <pre className="whitespace-pre-wrap pt-1 font-sans">
                    {creative.payload.script}
                  </pre>
                )}
                {creative.payload.production_notes && (
                  <p className="border-t border-border pt-2">
                    <span className="font-medium text-foreground">Production: </span>
                    {creative.payload.production_notes}
                  </p>
                )}
                {(creative.payload.scene_plan ?? []).length > 0 && (
                  <div className="space-y-2 border-t border-border pt-2">
                    <p className="font-medium text-foreground">Shot list</p>
                    {(creative.payload.scene_plan ?? []).map((scene, index) => (
                      <div key={`${scene.start_sec}-${index}`} className="grid grid-cols-[42px_1fr] gap-2">
                        <span className="font-mono text-[10px] text-primary">
                          {Number(scene.start_sec).toFixed(1)}s
                        </span>
                        <div>
                          <p className="text-foreground">{scene.shot}</p>
                          <p>{scene.action}</p>
                          {scene.overlay && <p className="text-foreground/80">Text: {scene.overlay}</p>}
                          {scene.edit && <p className="text-[10px]">Edit: {scene.edit}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {(creative.payload.trend_context ?? []).length > 0 && (
                  <div className="border-t border-border pt-2">
                    <p className="mb-1 font-medium text-foreground">Trend research sources</p>
                    <ul className="space-y-1">
                      {(creative.payload.trend_context ?? []).map((source) => (
                        <li key={source.url}>
                          <a href={source.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                            {source.title}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </details>
          )}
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
          onClick={() => void onRender(creative.id, "portrait", activeStyle)}
          disabled={busyKey === `render-${creative.id}`}
        >
          <ImagePlus className="size-3.5" />
          4:5
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void onRender(creative.id, "story", activeStyle)}
          disabled={busyKey === `render-${creative.id}`}
        >
          <Wand2 className="size-3.5" />
          9:16
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void onRender(creative.id, "feed", activeStyle)}
          disabled={busyKey === `render-${creative.id}`}
        >
          <ImagePlus className="size-3.5" />
          1:1
        </Button>
        {creative.platform === "youtube" && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void onRender(creative.id, "landscape", activeStyle)}
            disabled={busyKey === `render-${creative.id}`}
          >
            <ImagePlus className="size-3.5" />
            16:9
          </Button>
        )}

        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void onMakeVideo(
              creative.id,
              "story",
              activeStyle
            )
          }
          disabled={busyKey === `video-${creative.id}`}
          title="Render an MP4 from your supplied footage, or create a motion-led product-photo reel when you only supplied still images"
        >
          {busyKey === `video-${creative.id}` ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Film className="size-3.5" />
          )}
          {creative.platform === "youtube" ? "Make 9:16 Short" : creative.platform === "tiktok" ? "Make 9:16 Video" : "Make 9:16 Reel"}
        </Button>

        <Button
          size="sm"
          variant="ghost"
          onClick={() => onRemix(creative)}
          title="Spin a fresh delayed-reveal challenger variant"
        >
          <RefreshCw className="size-3.5" />
          {creative.payload.production_review?.verdict === "revise" ? "Fix review" : "Remix angle"}
        </Button>

        {isPublished ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-measured">
            <Eye className="size-3.5" />
            live
          </span>
        ) : (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setScheduleOpen((v) => !v)}
              disabled={!isApproved || busyKey === `publish-${creative.id}`}
              title="Schedule for Roam's 10-minute Publisher cron"
            >
              <Calendar className="size-3.5" />
              Schedule
            </Button>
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
          </>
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

        {renderedVideo && (
          <a
            href={renderedVideo}
            download
            className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-accent"
          >
            <Download className="size-3.5" />
            MP4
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

      {scheduleOpen && !isPublished && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-3 py-2 text-xs">
          <span className="text-[11px] text-muted-foreground">
            Publish at:
          </span>
          <input
            type="datetime-local"
            value={scheduledFor}
            onChange={(e) => setScheduledFor(e.target.value)}
            className="h-8 rounded-md border border-border bg-card px-2 font-mono text-xs"
          />
          <Button
            size="sm"
            disabled={!scheduledFor || busyKey === `publish-${creative.id}`}
            onClick={() => {
              const iso = new Date(scheduledFor).toISOString();
              setScheduleOpen(false);
              void onPublish(creative.id, iso);
            }}
          >
            Queue post
          </Button>
        </div>
      )}
    </article>
  );
}

function QuestionsCard({
  intro,
  questions,
  submitLabel,
  onSubmit,
}: {
  intro: string;
  questions: CanvasQuestion[];
  submitLabel?: string;
  onSubmit: (answerText: string) => void;
}) {
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);

  function toggleOption(q: CanvasQuestion, option: string) {
    if (submitted) return;
    setSelected((prev) => {
      const current = prev[q.id] ?? [];
      if (q.multiSelect) {
        return {
          ...prev,
          [q.id]: current.includes(option)
            ? current.filter((o) => o !== option)
            : [...current, option],
        };
      }
      return {
        ...prev,
        [q.id]: current.includes(option) ? [] : [option],
      };
    });
  }

  function handleSubmit() {
    if (submitted) return;
    const parts: string[] = [];
    for (const q of questions) {
      const picks = selected[q.id] ?? [];
      const typed = (custom[q.id] ?? "").trim();
      const combined = [...picks, ...(typed ? [typed] : [])];
      if (combined.length > 0) {
        parts.push(`${q.prompt} ${combined.join(", ")}`);
      }
    }
    if (parts.length === 0) return;
    setSubmitted(true);
    onSubmit(parts.join("\n"));
  }

  const hasAnyAnswer = questions.some(
    (q) =>
      (selected[q.id]?.length ?? 0) > 0 || (custom[q.id] ?? "").trim().length > 0
  );
  const missingRequiredAnswer = questions.some(
    (q) =>
      q.required &&
      (selected[q.id]?.length ?? 0) === 0 &&
      !(custom[q.id] ?? "").trim()
  );

  return (
    <div className="rounded-lg border border-border bg-card p-4 text-card-foreground shadow-sm space-y-4">
      <p className="text-sm leading-relaxed text-foreground">{intro}</p>

      <div className="space-y-4">
        {questions.map((q) => {
          const picks = selected[q.id] ?? [];
          return (
            <div key={q.id} className="space-y-2">
              <p className="text-xs font-medium text-foreground">{q.prompt}</p>
              {q.options.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {q.options.map((opt) => {
                    const active = picks.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={submitted}
                        onClick={() => toggleOption(q, opt)}
                        className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-background text-foreground hover:bg-muted"
                        } disabled:opacity-60`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}
              {q.allowCustom && (
                <input
                  type="text"
                  disabled={submitted}
                  value={custom[q.id] ?? ""}
                  onChange={(e) =>
                    setCustom((prev) => ({ ...prev, [q.id]: e.target.value }))
                  }
                  placeholder={q.customPlaceholder ?? "Type your own answer..."}
                  className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none disabled:opacity-60"
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-end pt-1">
        <Button
          size="sm"
          disabled={submitted || !hasAnyAnswer || missingRequiredAnswer}
          onClick={handleSubmit}
        >
          {submitted ? "Submitted" : submitLabel ?? "Continue & Generate Ads"}
        </Button>
      </div>
    </div>
  );
}
