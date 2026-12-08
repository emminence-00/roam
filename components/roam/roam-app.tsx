"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertOctagon,
  FastForward,
  Menu,
  Pause,
  Play,
  Send,
  Square,
} from "lucide-react";
import { ApprovalCard } from "@/components/roam/approval-card";
import { AgentCanvas } from "@/components/roam/agent-canvas";
import { DashboardPanel } from "@/components/roam/dashboard";
import { EvidenceBadge } from "@/components/roam/evidence-badge";
import { LessonCard } from "@/components/roam/lesson-card";
import {
  ModelSettingsPanel,
  type ProviderStatusInfo,
} from "@/components/roam/model-settings";
import { PlatformSettingsPanel } from "@/components/roam/platform-settings";
import { RunLogPanel } from "@/components/roam/run-log-panel";
import { Sidebar } from "@/components/roam/sidebar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useMediaQuery } from "@/lib/use-media-query";
import type {
  AngleScore,
  ChatMessage,
  EvidenceLabel,
  Experiment,
  Lesson,
  Metric,
  ModelConfig,
  Pattern,
  PublishingConfig,
  Run,
  Settings,
  Signal,
} from "@/lib/types";
import type { ModelDescriptor } from "@/lib/llm/catalog";

type MainView = "canvas" | "chat" | "dashboard";

interface StoreInfoPayload {
  kind: "supabase" | "local";
  location: string;
  warning: string | null;
}

interface RoamStatePayload {
  configured: boolean;
  error?: string;
  store?: StoreInfoPayload;
  settings?: Settings;
  runs?: Run[];
  experiments?: Experiment[];
  signals?: Signal[];
  patterns?: Pattern[];
  lessons?: Lesson[];
  angles?: { top: AngleScore[]; bottom: AngleScore[] };
  metrics?: Metric[];
  messages?: ChatMessage[];
  dailyTokensUsed?: number;
}

const SLASH_COMMANDS = [
  { cmd: "run scout now", desc: "Find demand signals & decompose 3 patterns" },
  { cmd: "run strategist now", desc: "Draft up to daily_post_cap experiments" },
  { cmd: "run publisher now", desc: "Publish approved experiments due now" },
  { cmd: "run analyst now", desc: "Pull +24h/+72h/+7d analytics" },
  { cmd: "run reflector now", desc: "Write lesson & update angle scores" },
  { cmd: "pause", desc: "Pause active run" },
  { cmd: "stop", desc: "Stop active run" },
  { cmd: "why did you pick this", desc: "Ask Roam to explain its latest pick" },
];

export function RoamApp() {
  const [state, setState] = useState<RoamStatePayload | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [workingLabel, setWorkingLabel] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [showActivity, setShowActivity] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [view, setView] = useState<MainView>("canvas");

  // Settings form state
  const [nicheDraft, setNicheDraft] = useState("");
  const [offerDraft, setOfferDraft] = useState("");
  const [capDraft, setCapDraft] = useState(3);
  const [budgetDraft, setBudgetDraft] = useState(120000);
  const [autonomyDraft, setAutonomyDraft] = useState<1 | 2 | 3>(2);

  // Model routing state
  const [modelCatalog, setModelCatalog] = useState<ModelDescriptor[]>([]);
  const [modelProviders, setModelProviders] = useState<ProviderStatusInfo[]>([]);
  const [modelConfigDraft, setModelConfigDraft] = useState<ModelConfig | null>(
    null
  );
  const [publishingConfigDraft, setPublishingConfigDraft] =
    useState<PublishingConfig | null>(null);

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Compact layouts get a shorter composer placeholder so it never gets clipped.
  const isCompact = useMediaQuery("(max-width: 640px)");

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      const data = (await res.json()) as RoamStatePayload;
      setState(data);
      if (data.runs?.length && !selectedRunId) {
        setSelectedRunId(data.runs[0].id);
      }
    } catch {
      // Keep previous state on transient poll error
    }
  }, [selectedRunId]);

  const fetchModels = useCallback(async () => {
    try {
      const res = await fetch("/api/models", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        catalog?: ModelDescriptor[];
        providers?: ProviderStatusInfo[];
        config?: ModelConfig;
      };
      if (data.catalog) setModelCatalog(data.catalog);
      if (data.providers) setModelProviders(data.providers);
      if (data.config) setModelConfigDraft(data.config);
    } catch {
      // Model picker stays empty; settings still work
    }
  }, []);

  useEffect(() => {
    fetchState();
    const timer = setInterval(fetchState, 6000);
    return () => clearInterval(timer);
  }, [fetchState]);

  useEffect(() => {
    fetchModels();
  }, [fetchModels]);

  useEffect(() => {
    if (settingsOpen) fetchModels();
  }, [settingsOpen, fetchModels]);

  useEffect(() => {
    if (state?.settings) {
      setNicheDraft(state.settings.niche);
      setOfferDraft(String(state.settings.brand_profile?.offer_url ?? ""));
      setCapDraft(state.settings.daily_post_cap);
      setBudgetDraft(state.settings.daily_token_budget);
      setAutonomyDraft(state.settings.autonomy_level);
      setPublishingConfigDraft(state.settings.publishing_config ?? null);
    }
  }, [state?.settings]);

  // Global keyboard shortcuts: ⌘K, ⌘., /
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key === ".") {
        e.preventDefault();
        setShowActivity((prev) => !prev);
      } else if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        composerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const settings = state?.settings ?? null;
  const runs = useMemo(() => state?.runs ?? [], [state?.runs]);
  const experiments = useMemo(() => state?.experiments ?? [], [state?.experiments]);
  const messages = state?.messages ?? [];
  const metrics = useMemo(() => state?.metrics ?? [], [state?.metrics]);

  const activeRun = useMemo(
    () => runs.find((r) => r.status === "running" || r.status === "paused") ?? null,
    [runs]
  );

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId]
  );

  const experimentById = useMemo(
    () => new Map(experiments.map((e) => [e.id, e])),
    [experiments]
  );

  const mockedExperimentIds = useMemo(
    () =>
      new Set(
        metrics.filter((m) => m.source === "mocked").map((m) => m.experiment_id)
      ),
    [metrics]
  );

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages.length]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setWorkingLabel(
      trimmed.toLowerCase().includes("scout")
        ? "Scouting demand"
        : trimmed.toLowerCase().includes("strategist")
          ? "Drafting experiments"
          : "Thinking"
    );
    setInput("");

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Request failed");
      await fetchState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send");
    } finally {
      setSending(false);
      setWorkingLabel(null);
    }
  }

  async function controlRun(action: "pause" | "resume" | "stop") {
    if (!activeRun) return;
    try {
      const res = await fetch(`/api/runs/${activeRun.id}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error("Control update failed");
      toast.success(
        action === "pause" ? "Paused" : action === "resume" ? "Resumed" : "Stopped"
      );
      await fetchState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to control run");
    }
  }

  async function toggleKillSwitch(checked: boolean) {
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kill_switch: checked }),
      });
      if (!res.ok) throw new Error("Failed to toggle kill switch");
      toast[checked ? "warning" : "success"](
        checked ? "Global kill switch enabled" : "Kill switch cleared"
      );
      await fetchState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Kill switch update failed");
    }
  }

  async function runFastForwardDemo() {
    if (sending) return;
    setSending(true);
    setWorkingLabel("Fast-forwarding demo");
    try {
      const res = await fetch("/api/demo/fast-forward", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Demo fast-forward failed");
      toast.success("Demo fast-forward completed (mocked metrics -> reflector -> strategist)");
      await fetchState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Demo failed");
    } finally {
      setSending(false);
      setWorkingLabel(null);
    }
  }

  async function saveSettingsForm(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          niche: nicheDraft,
          daily_post_cap: Number(capDraft),
          daily_token_budget: Number(budgetDraft),
          autonomy_level: autonomyDraft,
          brand_profile: {
            ...(settings?.brand_profile ?? {}),
            offer_url: offerDraft,
          },
          ...(modelConfigDraft ? { model_config: modelConfigDraft } : {}),
          ...(publishingConfigDraft
            ? { publishing_config: publishingConfigDraft }
            : {}),
        }),
      });
      if (!res.ok) throw new Error("Failed to save settings");
      setSettingsOpen(false);
      toast.success("Settings saved");
      await fetchState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Settings save failed");
    }
  }

  const showSlashHints = input.startsWith("/");

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background text-foreground">
      {/* Desktop Left Sidebar */}
      <div className="hidden w-[260px] shrink-0 md:block">
        <Sidebar
          settings={settings}
          runs={runs}
          experiments={experiments}
          selectedRunId={selectedRun?.id ?? null}
          modelConfig={modelConfigDraft}
          onSelectRun={(id) => {
            setSelectedRunId(id);
            setShowActivity(true);
          }}
          onQuickCommand={(cmd) => sendMessage(cmd)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </div>

      {/* Main Chat Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-3 md:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label="Open navigation"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Menu className="size-4" />
            </Button>

            {workingLabel ? (
              <span className="flex items-center text-sm font-medium text-primary">
                {workingLabel}
                <span aria-hidden className="roam-cursor" />
              </span>
            ) : activeRun ? (
              <div className="flex items-center gap-2 text-sm">
                <span className="size-2 rounded-xs bg-primary" />
                <span className="font-medium truncate">
                  {activeRun.job} ({activeRun.status})
                </span>
              </div>
            ) : (
              <span className="text-sm font-medium text-muted-foreground truncate">
                {settings?.niche ?? "Roam growth agent"}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Pause / Resume / Stop always visible when run is active */}
            {activeRun && (
              <div className="flex items-center gap-1.5">
                {activeRun.status === "paused" ? (
                  <Button size="sm" variant="outline" onClick={() => controlRun("resume")}>
                    <Play className="size-3.5" />
                    <span className="hidden sm:inline">Resume</span>
                    <span className="sr-only sm:hidden">Resume run</span>
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => controlRun("pause")}>
                    <Pause className="size-3.5" />
                    <span className="hidden sm:inline">Pause run</span>
                    <span className="sr-only sm:hidden">Pause run</span>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => setStopConfirmOpen(true)}
                >
                  <Square className="size-3.5" />
                  <span className="hidden sm:inline">Stop run</span>
                  <span className="sr-only sm:hidden">Stop run</span>
                </Button>
              </div>
            )}

            {/* Demo mode Fast-forward */}
            <Button
              size="sm"
              variant="outline"
              disabled={sending}
              onClick={runFastForwardDemo}
              title="Run mocked analyst + reflector + strategist demo loop"
            >
              <FastForward className="size-3.5 text-primary" />
              <span className="hidden sm:inline">Fast-forward demo</span>
              <span className="sr-only sm:hidden">Fast-forward demo</span>
            </Button>

            {/* Global Kill Switch */}
            <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1">
              <AlertOctagon
                className={`size-3.5 ${
                  settings?.kill_switch ? "text-destructive" : "text-muted-foreground"
                }`}
              />
              <span className="hidden lg:inline text-xs font-medium">Kill switch</span>
              <Switch
                aria-label="Global kill switch"
                checked={Boolean(settings?.kill_switch)}
                onCheckedChange={toggleKillSwitch}
              />
            </div>

            {/* The activity panel only exists at lg+, so hide the toggle below that */}
            <Button
              variant="ghost"
              size="icon"
              className="hidden lg:inline-flex"
              aria-label="Toggle activity panel"
              onClick={() => setShowActivity((v) => !v)}
            >
              <Activity className="size-4" />
            </Button>
          </div>
        </header>

        {/* View switcher */}
        <nav className="flex shrink-0 items-center gap-1 border-b border-border bg-card/60 px-3 py-1.5 md:px-5">
          {(
            [
              ["canvas", "Agent"],
              ["chat", "Chat"],
              ["dashboard", "Dashboard"],
            ] as Array<[MainView, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                view === id
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Paused or Kill Switch Banner */}
        {settings?.kill_switch && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">
            <span className="min-w-0">Global kill switch is active. All autonomous runs are blocked.</span>
            <Button size="sm" variant="outline" onClick={() => toggleKillSwitch(false)}>
              Clear kill switch
            </Button>
          </div>
        )}

        {activeRun?.status === "paused" && !settings?.kill_switch && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-4 py-2 text-xs">
            <span className="min-w-0">Paused. Roam won&apos;t act until you resume.</span>
            <Button size="sm" variant="outline" onClick={() => controlRun("resume")}>
              Resume
            </Button>
          </div>
        )}

        {/* Agent Canvas */}
        {view === "canvas" && (
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <AgentCanvas />
          </main>
        )}

        {/* Chat Thread */}
        {view === "chat" && (
        <main
          ref={scrollRef}
          aria-live="polite"
          className="flex-1 overflow-y-auto px-4 py-6"
        >
          <div className="mx-auto flex w-full max-w-[720px] flex-col gap-5">
            {state && !state.configured ? (
              <div className="rounded-lg border border-border bg-card p-6 shadow-pixel">
                <h1 className="font-display text-3xl font-bold">Roam cannot reach its database</h1>
                <p className="mt-2 text-sm text-muted-foreground">
                  {state.error ??
                    "Set SUPABASE_URL and SUPABASE_ANON_KEY in .env.local, then run supabase/schema.sql."}
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  While Supabase is down Roam keeps working on the local store
                  (data/roam-db.json). Campaigns, creatives and uploads stay
                  usable.
                </p>
              </div>
            ) : state?.store?.warning ? (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                {state.store.warning}
              </div>
            ) : messages.length === 0 ? (
              <div className="py-14 text-center">
                <h1 className="font-display text-4xl font-bold tracking-tight">No runs yet</h1>
                <p className="mt-2 text-sm text-muted-foreground">
                  Roam discovers demand, tests creative on Instagram and TikTok, and learns from what actually happened.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <Button onClick={() => setSettingsOpen(true)}>
                    Tell Roam your niche
                  </Button>
                  <Button variant="outline" onClick={runFastForwardDemo}>
                    Fast-forward demo
                  </Button>
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === "user";
                const isSystem = msg.role === "system";
                const expId =
                  typeof msg.card_data?.experiment_id === "string"
                    ? msg.card_data.experiment_id
                    : null;
                const liveExp = expId ? experimentById.get(expId) : undefined;
                const isMockedMsg =
                  msg.card_data?.source === "mocked" ||
                  (expId ? mockedExperimentIds.has(expId) : false);

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${
                      isUser ? "items-end" : "items-start"
                    }`}
                  >
                    {!isUser && (
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src="/favicon.svg" width={18} height={18} alt="roam" />
                        <span className="font-medium text-foreground">
                          {isSystem ? "system" : "roam"}
                        </span>
                        {isMockedMsg && <EvidenceBadge kind="mocked" />}
                        <span className="font-mono text-[10px]">
                          {new Date(msg.created_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    )}

                    <div
                      className={
                        isUser
                          ? "max-w-[85%] rounded-lg bg-primary px-4 py-2.5 text-sm text-primary-foreground"
                          : "w-full text-sm leading-6 text-foreground"
                      }
                    >
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    </div>

                    {msg.card_type === "approval" && liveExp && (
                      <div className="w-full">
                        <ApprovalCard experiment={liveExp} onUpdated={fetchState} />
                      </div>
                    )}

                    {msg.card_type === "lesson" && msg.card_data && (
                      <div className="w-full">
                        <LessonCard
                          whatHappened={String(msg.card_data.what_happened ?? "")}
                          why={String(msg.card_data.why ?? "")}
                          changeNext={String(msg.card_data.change_next ?? "")}
                          label={
                            (msg.card_data.label as EvidenceLabel) ?? "inferred"
                          }
                          sourceIds={
                            Array.isArray(msg.card_data.source_ids)
                              ? (msg.card_data.source_ids as string[])
                              : []
                          }
                          isMocked={isMockedMsg}
                        />
                      </div>
                    )}

                    {msg.card_type === "error" && (
                      <div className="flex w-full items-center justify-between rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        <span>{String(msg.card_data?.error ?? msg.content)}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => sendMessage(`run ${String(msg.card_data?.job ?? "scout")} now`)}
                        >
                          Retry
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {workingLabel && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/favicon.svg" width={18} height={18} alt="roam" />
                <span className="font-medium text-primary">
                  {workingLabel}
                  <span aria-hidden className="roam-cursor" />
                </span>
              </div>
            )}
          </div>
        </main>
        )}

        {/* Dashboard */}
        {view === "dashboard" && (
          <main className="flex-1 overflow-y-auto px-4 py-5">
            <DashboardPanel />
          </main>
        )}

        {/* Composer */}
        {view === "chat" && (
        <footer className="shrink-0 border-t border-border bg-card px-4 py-3">
          <div className="relative mx-auto w-full max-w-[720px]">
            {showSlashHints && (
              <div className="absolute bottom-full left-0 mb-2 max-h-[min(60vh,22rem)] w-full overflow-y-auto overscroll-contain rounded-md border border-border bg-popover p-1.5">
                {SLASH_COMMANDS.filter((c) =>
                  c.cmd.includes(input.slice(1).toLowerCase())
                ).map((item) => (
                  <button
                    key={item.cmd}
                    type="button"
                    onClick={() => {
                      setInput("");
                      sendMessage(item.cmd);
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-sm px-2.5 py-1.5 text-left text-xs hover:bg-accent cursor-pointer"
                  >
                    <span className="shrink-0 font-mono font-medium text-primary">{item.cmd}</span>
                    <span className="min-w-0 truncate text-muted-foreground" title={item.desc}>
                      {item.desc}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="flex items-end gap-2"
            >
              <Textarea
                ref={composerRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey || !e.shiftKey) && e.key === "Enter") {
                    e.preventDefault();
                    sendMessage(input);
                  }
                }}
                placeholder={
                  isCompact
                    ? "Ask Roam anything…"
                    : 'Ask Roam anything, or type "run scout now", "focus on ...", or /'
                }
                className="min-h-10 max-h-32 [field-sizing:content]"
              />
              <Button type="submit" disabled={sending || !input.trim()}>
                <Send className="size-4" />
                <span className="hidden sm:inline">Send</span>
              </Button>
            </form>
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
              <span>⌘K commands · / focus · ⌘. logs</span>
              <span className="hidden sm:inline">Instagram, TikTok & YouTube</span>
            </div>
          </div>
        </footer>
        )}
      </div>

      {/* Right Activity & Run Log Panel */}
      {showActivity && (
        <div className="hidden w-[320px] shrink-0 lg:block">
          <RunLogPanel
            settings={settings}
            dailyTokensUsed={state?.dailyTokensUsed ?? 0}
            selectedRun={selectedRun}
            signals={state?.signals ?? []}
            patterns={state?.patterns ?? []}
            angles={state?.angles ?? { top: [], bottom: [] }}
            metrics={metrics}
          />
        </div>
      )}

      {/* Mobile Sidebar Dialog */}
      <Dialog open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <DialogContent className="h-[85dvh] max-w-sm p-0">
          <DialogHeader className="sr-only">
            <DialogTitle>Navigation</DialogTitle>
          </DialogHeader>
          <Sidebar
            settings={settings}
            runs={runs}
            experiments={experiments}
            selectedRunId={selectedRun?.id ?? null}
            modelConfig={modelConfigDraft}
            onSelectRun={(id) => {
              setSelectedRunId(id);
              setMobileMenuOpen(false);
            }}
            onQuickCommand={(cmd) => {
              setMobileMenuOpen(false);
              sendMessage(cmd);
            }}
            onOpenSettings={() => {
              setMobileMenuOpen(false);
              setSettingsOpen(true);
            }}
          />
        </DialogContent>
      </Dialog>

      {/* Stop Run Confirm Dialog */}
      <Dialog open={stopConfirmOpen} onOpenChange={setStopConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop run?</DialogTitle>
            <DialogDescription>
              Roam will stop the current run before its next tool call. Completed steps stay in the log.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStopConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setStopConfirmOpen(false);
                controlRun("stop");
              }}
            >
              Stop run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Settings Dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Roam settings</DialogTitle>
            <DialogDescription>
              Configure your niche, autonomy level, daily post cap, and token budget.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveSettingsForm} className="flex min-h-0 flex-1 flex-col">
            <DialogBody className="space-y-3 text-sm">
              <div>
                <label className="text-xs font-medium text-muted-foreground">Niche</label>
                <Input value={nicheDraft} onChange={(e) => setNicheDraft(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground">Offer / UTM base URL</label>
                <Input value={offerDraft} onChange={(e) => setOfferDraft(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Autonomy (1-3)</label>
                  <Input
                    type="number"
                    min={1}
                    max={3}
                    value={autonomyDraft}
                    onChange={(e) =>
                      setAutonomyDraft(Math.min(3, Math.max(1, Number(e.target.value))) as 1 | 2 | 3)
                    }
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground">Daily post cap</label>
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    value={capDraft}
                    onChange={(e) => setCapDraft(Number(e.target.value))}
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="text-xs font-medium text-muted-foreground">Token budget</label>
                  <Input
                    type="number"
                    min={1000}
                    step={5000}
                    value={budgetDraft}
                    onChange={(e) => setBudgetDraft(Number(e.target.value))}
                  />
                </div>
              </div>
              <ModelSettingsPanel
                catalog={modelCatalog}
                config={modelConfigDraft}
                providers={modelProviders}
                onChange={setModelConfigDraft}
              />
              <PlatformSettingsPanel
                config={publishingConfigDraft}
                onChange={setPublishingConfigDraft}
              />
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSettingsOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Save settings</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Command Palette Dialog (⌘K) */}
      <Dialog open={commandOpen} onOpenChange={setCommandOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Roam commands</DialogTitle>
            <DialogDescription>Trigger a job, control runs, or open settings.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-1.5">
            {SLASH_COMMANDS.map((item) => (
              <button
                key={item.cmd}
                type="button"
                onClick={() => {
                  setCommandOpen(false);
                  sendMessage(item.cmd);
                }}
                className="flex w-full items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-left text-xs hover:bg-accent cursor-pointer"
              >
                <span className="shrink-0 font-mono font-medium text-primary">{item.cmd}</span>
                <span className="min-w-0 truncate text-muted-foreground" title={item.desc}>
                  {item.desc}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setCommandOpen(false);
                runFastForwardDemo();
              }}
              className="flex w-full items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-left text-xs hover:bg-accent cursor-pointer"
            >
              <span className="shrink-0 font-mono font-medium text-primary">fast-forward demo</span>
              <span className="min-w-0 truncate text-muted-foreground">
                Mocked metrics → reflector → strategist
              </span>
            </button>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
