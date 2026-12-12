"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { BarChart3, Layers3, Moon, Music2, Search, Settings as SettingsIcon, Sparkles, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { AgentCanvas } from "@/components/roam/agent-canvas";
import { BrandBrainPanel } from "@/components/roam/brand-brain";
import { CampaignsPanel } from "@/components/roam/campaigns";
import { DashboardPanel } from "@/components/roam/dashboard";
import {
  ModelSettingsPanel,
  type ProviderStatusInfo,
} from "@/components/roam/model-settings";
import { PlatformSettingsPanel } from "@/components/roam/platform-settings";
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
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  BrandProfile,
  ModelConfig,
  PublishingConfig,
  Settings,
} from "@/lib/types";
import type { ModelDescriptor } from "@/lib/llm/catalog";

type MainView = "agent" | "campaigns" | "dashboard";
type SettingsTab = "brand" | "platforms" | "models" | "audio" | "limits";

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
  dailyTokensUsed?: number;
  audio?: {
    ttsConfigured: boolean;
    soundEffectsConfigured: boolean;
    musicBedConfigured: boolean;
    provider: string;
  };
}

/**
 * Roam's shell.
 *
 * One agent surface and one dashboard. Everything else the product used to
 * carry (chat log, run inspector, job switcher, mocked demo) is gone: the
 * agent canvas narrates its own work, so it does not need a separate log.
 */
export function RoamApp() {
  const { theme, setTheme } = useTheme();
  const [state, setState] = useState<RoamStatePayload | null>(null);
  const [view, setView] = useState<MainView>("agent");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("brand");
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** The campaign the canvas is currently working on. */
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);

  // Settings form state
  const [nicheDraft, setNicheDraft] = useState("");
  const [brandProfileDraft, setBrandProfileDraft] = useState<BrandProfile>({});
  const [capDraft, setCapDraft] = useState(3);
  const [budgetDraft, setBudgetDraft] = useState(120000);
  const [autonomyDraft, setAutonomyDraft] = useState<1 | 2 | 3>(2);
  const [modelCatalog, setModelCatalog] = useState<ModelDescriptor[]>([]);
  const [modelProviders, setModelProviders] = useState<ProviderStatusInfo[]>([]);
  const [modelConfigDraft, setModelConfigDraft] = useState<ModelConfig | null>(
    null
  );
  const [publishingConfigDraft, setPublishingConfigDraft] =
    useState<PublishingConfig | null>(null);
  const [musicMarket, setMusicMarket] = useState("ZZ");
  const [musicTracks, setMusicTracks] = useState<Array<{ id: string; title: string; artists: string; url: string; thumbnail: string; source: string }>>([]);
  const [musicLoading, setMusicLoading] = useState(false);
  const [musicMessage, setMusicMessage] = useState("");

  async function loadMusicCharts() {
    setMusicLoading(true);
    setMusicMessage("");
    try {
      const country = musicMarket.trim().toUpperCase() || "ZZ";
      const response = await fetch("/api/intelligence/music", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "charts", country }),
      });
      const data = await response.json();
      setMusicTracks(Array.isArray(data.tracks) ? data.tracks : []);
      setMusicMessage(data.message ?? (response.ok ? "Music charts loaded." : "Music discovery is unavailable."));
      if (!response.ok) toast.error(data.message ?? "Music discovery failed.");
    } catch {
      setMusicMessage("Couldn't reach the music discovery service.");
      toast.error("Music discovery failed.");
    } finally {
      setMusicLoading(false);
    }
  }

  const settings = state?.settings ?? null;

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      const data = (await res.json()) as RoamStatePayload;
      setState(data);
    } catch {
      // Keep previous state on transient poll error
    }
  }, []);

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
    const timer = setInterval(fetchState, 15000);
    return () => clearInterval(timer);
  }, [fetchState]);

  useEffect(() => {
    if (settingsOpen) fetchModels();
  }, [settingsOpen, fetchModels]);

  // Handle OAuth return (?connected=... / ?connection_error=...) and refresh state.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const handle = params.get("handle");
    const connectionError = params.get("connection_error");
    if (!connected && !connectionError) return;

    if (connected) {
      const label = connected.charAt(0).toUpperCase() + connected.slice(1);
      toast.success(
        handle ? `${label} connected as @${handle}.` : `${label} connected.`
      );
      setSettingsTab("platforms");
      setSettingsOpen(true);
      void fetchState();
    } else if (connectionError) {
      toast.error(connectionError);
      setSettingsTab("platforms");
      setSettingsOpen(true);
    }

    params.delete("connected");
    params.delete("handle");
    params.delete("connection_error");
    const next = params.toString();
    const url = `${window.location.pathname}${next ? `?${next}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", url);
  }, [fetchState]);

  // ⌘K / Ctrl+K command palette (design.md §9).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (state?.settings) {
      setNicheDraft(state.settings.niche);
      setBrandProfileDraft(state.settings.brand_profile ?? {});
      setCapDraft(state.settings.daily_post_cap);
      setBudgetDraft(state.settings.daily_token_budget);
      setAutonomyDraft(state.settings.autonomy_level);
      setPublishingConfigDraft(state.settings.publishing_config ?? null);
    }
  }, [state?.settings]);

  async function saveSettingsForm(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          niche: nicheDraft,
          brand_profile: brandProfileDraft,
          daily_post_cap: capDraft,
          daily_token_budget: budgetDraft,
          autonomy_level: autonomyDraft,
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

  return (
    <div className="roam-shell flex h-dvh min-h-dvh w-full flex-col overflow-hidden bg-background text-foreground">
      {/* Top bar */}
      <header className="roam-topbar shrink-0 bg-transparent px-3 md:px-8">
        <div className="mx-auto flex h-14 w-full max-w-[1040px] items-center gap-2 sm:h-16 sm:gap-6">
          <div className="roam-brand relative flex shrink-0 items-center" role="img" aria-label="Roam">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-dark.svg"
              width={106}
              height={30}
              alt=""
              aria-hidden="true"
              className="hidden h-[24px] w-auto dark:block sm:h-[30px]"
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-light.svg"
              width={106}
              height={30}
              alt=""
              aria-hidden="true"
              className="h-[24px] w-auto dark:hidden sm:h-[30px]"
            />
          </div>

          <nav aria-label="Main navigation" className="roam-nav flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1">
            {([
              ["agent", "Create", Sparkles],
              ["campaigns", "Library", Layers3],
              ["dashboard", "Performance", BarChart3],
            ] as Array<[MainView, string, typeof Sparkles]>).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                aria-current={view === id ? "page" : undefined}
                aria-label={label}
                className="roam-nav-link flex min-w-0 items-center gap-1 rounded-none px-1.5 py-2 text-[10px] font-medium text-muted-foreground transition-colors hover:text-foreground sm:gap-1.5 sm:px-2.5 sm:text-xs"
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="roam-nav-label">{label}</span>
              </button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Command palette"
              onClick={() => setPaletteOpen(true)}
              className="hidden h-8 gap-1 px-2 font-mono text-[11px] text-muted-foreground sm:inline-flex"
            >
              <Search className="size-3.5" />
              <span>⌘K</span>
            </Button>

            <Button
              variant="ghost"
              size="icon"
              aria-label="Settings"
              onClick={() => setSettingsOpen(true)}
            >
              <SettingsIcon className="size-4" />
            </Button>

            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle theme"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              <Sun className="size-4 hidden dark:block" />
              <Moon className="size-4 block dark:hidden" />
            </Button>
          </div>
        </div>
      </header>

      {settings?.kill_switch && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">
          <span className="min-w-0">
            Kill switch is on. Roam will not publish anything.
          </span>
          <Button size="sm" variant="outline" onClick={() => toggleKillSwitch(false)}>
            Clear
          </Button>
        </div>
      )}

      {/* Surface */}
      {view === "agent" ? (
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <AgentCanvas
            activeCampaignId={activeCampaignId}
            onActiveCampaignChange={setActiveCampaignId}
            onOpenSettings={(tab) => {
              setSettingsTab(tab ?? "brand");
              setSettingsOpen(true);
            }}
            onShowResults={() => setView("dashboard")}
          />
        </main>
      ) : view === "campaigns" ? (
        <main className="flex-1 overflow-y-auto px-4 py-5">
          <CampaignsPanel
            onOpenInCanvas={(campaignId) => {
              setActiveCampaignId(campaignId);
              setView("agent");
            }}
          />
        </main>
      ) : (
        <main className="flex-1 overflow-y-auto px-4 py-5">
          <DashboardPanel />
        </main>
      )}

      {/* Command Palette (⌘K) */}
      <Dialog open={paletteOpen} onOpenChange={setPaletteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Quick actions</DialogTitle>
            <DialogDescription>
              Jump anywhere in Roam or trigger the autonomous loop.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-1.5">
            {[
              {
                label: "New product on canvas",
                shortcut: "Agent",
                action: () => {
                  setActiveCampaignId(null);
                  setView("agent");
                },
              },
              {
                label: "View campaigns library",
                shortcut: "Campaigns",
                action: () => setView("campaigns"),
              },
              {
                label: "Inspect live results & attribution",
                shortcut: "Results",
                action: () => setView("dashboard"),
              },
              {
                label: "Configure models & social platforms",
                shortcut: "Settings",
                action: () => setSettingsOpen(true),
              },
              {
                label:
                  theme === "dark"
                    ? "Switch to Field Notes (light theme)"
                    : "Switch to Nightshift (dark theme)",
                shortcut: "Theme",
                action: () => setTheme(theme === "dark" ? "light" : "dark"),
              },
              {
                label: settings?.kill_switch
                  ? "Clear global kill switch"
                  : "Enable global kill switch",
                shortcut: "Safety",
                action: () => void toggleKillSwitch(!settings?.kill_switch),
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setPaletteOpen(false);
                  item.action();
                }}
                className="flex w-full items-center justify-between rounded-md border border-border bg-card px-3 py-2 text-left text-xs transition-colors hover:border-primary hover:bg-accent"
              >
                <span className="font-medium">{item.label}</span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {item.shortcut}
                </span>
              </button>
            ))}
          </DialogBody>
        </DialogContent>
      </Dialog>

      {/* Settings Dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Roam settings</DialogTitle>
            <DialogDescription>
              Your brand voice, publishing connections, models and safety
              limits — one tab each.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveSettingsForm} className="flex min-h-0 flex-1 flex-col">
            <DialogBody className="text-sm">
              <Tabs
                value={settingsTab}
                onValueChange={(value) => setSettingsTab(value as SettingsTab)}
                className="space-y-3"
              >
                <TabsList className="w-full justify-start overflow-x-auto">
                  <TabsTrigger value="brand">Brand</TabsTrigger>
                  <TabsTrigger value="platforms">Platforms</TabsTrigger>
                  <TabsTrigger value="models">Models</TabsTrigger>
                  <TabsTrigger value="audio">Audio</TabsTrigger>
                  <TabsTrigger value="limits">Safety &amp; limits</TabsTrigger>
                </TabsList>

                <TabsContent value="brand" className="space-y-3 outline-none">
                  <div>
                    <label className="text-xs font-medium text-muted-foreground">
                      Niche
                    </label>
                    <Input
                      value={nicheDraft}
                      onChange={(e) => setNicheDraft(e.target.value)}
                      placeholder="e.g. productivity software for independent teams"
                    />
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      The corner of the world this account talks about.
                    </p>
                  </div>
                  <BrandBrainPanel
                    profile={brandProfileDraft}
                    onChange={setBrandProfileDraft}
                  />
                </TabsContent>

                <TabsContent value="platforms" className="outline-none">
                  <PlatformSettingsPanel
                    config={publishingConfigDraft}
                    onChange={setPublishingConfigDraft}
                  />
                </TabsContent>

                <TabsContent value="models" className="outline-none">
                  <ModelSettingsPanel
                    catalog={modelCatalog}
                    config={modelConfigDraft}
                    providers={modelProviders}
                    onChange={setModelConfigDraft}
                  />
                </TabsContent>

                <TabsContent value="audio" className="space-y-3 outline-none">
                  <div className="rounded-lg border border-border bg-card p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium">Narration and sound effects</p>
                        <p className="mt-1 text-xs text-muted-foreground">ElevenLabs narration and up to three timed sound effects based on the storyboard.</p>
                      </div>
                      <span className={`rounded-full border px-2 py-1 text-[10px] font-medium ${state?.audio?.ttsConfigured ? "border-measured/40 bg-measured/10 text-measured" : "border-border bg-muted text-muted-foreground"}`}>
                        {state?.audio?.ttsConfigured ? "Voice configured" : state?.audio?.soundEffectsConfigured ? "Effects configured" : "Not configured"}
                      </span>
                    </div>
                    <div className="mt-4 space-y-2 rounded-md bg-muted/50 p-3 font-mono text-[11px]">
                      <p>ELEVENLABS_API_KEY=...</p>
                      <p>ELEVENLABS_VOICE_ID=...</p>
                      <p>ELEVENLABS_MODEL_ID=eleven_multilingual_v2</p>
                    </div>
                    <p className="mt-3 text-xs leading-5 text-muted-foreground">
                      Add the API key to your server environment to enable generated sound effects; add the voice ID as well to enable narration. Each render can make up to three sound-effect requests and may incur ElevenLabs usage charges. If the key is missing, generated effects are skipped.
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-card p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium">Licensed music bed</p>
                          <p className="mt-1 text-xs text-muted-foreground">Background music mixed under narration, effects, or source audio.</p>
                      </div>
                      <span className={`rounded-full border px-2 py-1 text-[10px] font-medium ${state?.audio?.musicBedConfigured ? "border-measured/40 bg-measured/10 text-measured" : "border-border bg-muted text-muted-foreground"}`}>
                        {state?.audio?.musicBedConfigured ? "Path set" : "Not configured"}
                      </span>
                    </div>
                    <div className="mt-4 rounded-md bg-muted/50 p-3 font-mono text-[11px]">
                      <p>ROAM_MUSIC_BED_PATH=/absolute/path/to/licensed-music.mp3</p>
                    </div>
                    <p className="mt-3 text-xs leading-5 text-muted-foreground">
                      Use only a music file you own or are licensed to use. Music discovery results are not downloaded or mixed into videos.
                    </p>
                  </div>
                  <div className="rounded-lg border border-border p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <Music2 className="h-4 w-4 text-muted-foreground" />
                      <p className="text-sm font-medium">Music intelligence</p>
                      <span className="ml-auto rounded-full border border-border px-2 py-1 text-[10px] text-muted-foreground">Global by default</span>
                    </div>
                    <p className="text-xs leading-5 text-muted-foreground">Explore YouTube Music chart signals worldwide or choose a target market. This is music discovery, not a ranking of Instagram or TikTok trending sounds.</p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input value={musicMarket} onChange={(e) => setMusicMarket(e.target.value.toUpperCase().slice(0, 2))} placeholder="ZZ = Global · US · GB · JP · PK" aria-label="Music market country code" className="sm:max-w-44" />
                      <Button type="button" variant="outline" onClick={loadMusicCharts} disabled={musicLoading}>
                        <Music2 className="mr-2 h-4 w-4" />{musicLoading ? "Loading charts…" : "Explore charts"}
                      </Button>
                    </div>
                    {musicMessage ? <p className="text-xs leading-5 text-muted-foreground">{musicMessage}</p> : null}
                    {musicTracks.length > 0 ? <div className="max-h-64 space-y-2 overflow-y-auto">
                      {musicTracks.slice(0, 15).map((track) => <a key={track.id} href={track.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-md border border-border p-2 transition-colors hover:bg-muted/60">
                        {track.thumbnail ? <img src={track.thumbnail} alt="" className="h-10 w-10 rounded object-cover" /> : <div className="flex h-10 w-10 items-center justify-center rounded bg-muted"><Music2 className="h-4 w-4" /></div>}
                        <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium">{track.title}</span><span className="block truncate text-[11px] text-muted-foreground">{track.artists}</span></span>
                        <span className="text-[10px] text-muted-foreground">Open</span>
                      </a>)}
                    </div> : null}
                    <p className="text-[11px] leading-5 text-muted-foreground">Roam uses track metadata and links as creative references. It does not download songs or assume YouTube Music availability grants commercial rights. Use the destination platform's authorized music catalog when publishing.</p>
                  </div>
                </TabsContent>
                <TabsContent value="limits" className="space-y-3 outline-none">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card p-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">Pause publishing</p>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        Stop all scheduled publishing until you turn this off.
                      </p>
                    </div>
                    <Switch
                      aria-label="Global kill switch"
                      checked={Boolean(settings?.kill_switch)}
                      onCheckedChange={toggleKillSwitch}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <div>
                      <label className="text-xs font-medium text-muted-foreground">
                        Autonomy (1-3)
                      </label>
                      <Input
                        type="number"
                        min={1}
                        max={3}
                        value={autonomyDraft}
                        onChange={(e) =>
                          setAutonomyDraft(
                            Math.min(3, Math.max(1, Number(e.target.value))) as
                              | 1
                              | 2
                              | 3
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted-foreground">
                        Daily post cap
                      </label>
                      <Input
                        type="number"
                        min={1}
                        max={20}
                        value={capDraft}
                        onChange={(e) => setCapDraft(Number(e.target.value))}
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className="text-xs font-medium text-muted-foreground">
                        Token budget
                      </label>
                      <Input
                        type="number"
                        min={1000}
                        step={5000}
                        value={budgetDraft}
                        onChange={(e) => setBudgetDraft(Number(e.target.value))}
                      />
                    </div>
                  </div>
                  <p className="text-[11px] leading-5 text-muted-foreground">
                    1 = Assist: collect analytics, but do not create autonomous drafts.
                    2 = Collaborate: one challenger draft per day. 3 = Proactive:
                    up to two challenger drafts per day with trend research when configured.
                    Publishing still requires your approval at every level. The post cap
                    and global kill switch remain in force.
                  </p>
                </TabsContent>
              </Tabs>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSettingsOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Save settings</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
