"use client";

import { useEffect, useState } from "react";
import { EvidenceBadge } from "@/components/roam/evidence-badge";
import { ToolCallRow } from "@/components/roam/tool-call-row";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AngleScore, Metric, Pattern, Run, RunStep, Settings, Signal } from "@/lib/types";

interface RunLogPanelProps {
  settings: Settings | null;
  dailyTokensUsed: number;
  selectedRun: Run | null;
  signals: Signal[];
  patterns: Pattern[];
  angles: { top: AngleScore[]; bottom: AngleScore[] };
  metrics: Metric[];
}

export function RunLogPanel({
  settings,
  dailyTokensUsed,
  selectedRun,
  signals,
  patterns,
  angles,
  metrics,
}: RunLogPanelProps) {
  const [steps, setSteps] = useState<RunStep[]>([]);
  const [loadingSteps, setLoadingSteps] = useState(false);

  useEffect(() => {
    if (!selectedRun?.id) {
      setSteps([]);
      return;
    }
    let cancelled = false;
    setLoadingSteps(true);
    fetch(`/api/runs/${selectedRun.id}/control`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setSteps(d.steps ?? []);
      })
      .catch(() => {
        if (!cancelled) setSteps([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSteps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRun?.id, selectedRun?.tokens_used, selectedRun?.status]);

  const budget = settings?.daily_token_budget ?? 120000;
  const pct = Math.min(100, Math.round((dailyTokensUsed / Math.max(1, budget)) * 100));

  return (
    <aside className="flex h-full w-full flex-col border-l border-border bg-sidebar text-sidebar-foreground">
      <div className="border-b border-sidebar-border px-4 py-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold">Activity & Memory</span>
          <span className="font-mono text-muted-foreground tabular-nums">
            {dailyTokensUsed.toLocaleString()} / {budget.toLocaleString()} tok
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-xs bg-muted">
          <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <Tabs defaultValue="logs" className="flex flex-1 flex-col overflow-hidden">
        <div className="px-3 pt-2">
          <TabsList className="w-full">
            <TabsTrigger value="logs" className="flex-1">
              Run logs
            </TabsTrigger>
            <TabsTrigger value="memory" className="flex-1">
              Memory
            </TabsTrigger>
            <TabsTrigger value="metrics" className="flex-1">
              Metrics
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="logs" className="flex-1 space-y-2 overflow-y-auto p-3">
          {selectedRun ? (
            <>
              <div className="rounded-md border border-border bg-card p-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-medium">{selectedRun.job}</span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {selectedRun.status}
                  </Badge>
                </div>
                <p className="mt-1 text-muted-foreground line-clamp-2">{selectedRun.goal}</p>
              </div>
              {loadingSteps ? (
                <p className="font-mono text-xs text-muted-foreground">Loading steps_</p>
              ) : steps.length === 0 ? (
                <p className="text-xs text-muted-foreground">No tool calls recorded yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {steps.map((s) => (
                    <ToolCallRow key={s.id} step={s} />
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Select a run from the left sidebar to inspect its steps.</p>
          )}
        </TabsContent>

        <TabsContent value="memory" className="flex-1 space-y-4 overflow-y-auto p-3">
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Top angles</p>
            {angles.top.length === 0 ? (
              <p className="text-xs text-muted-foreground">No angle scores yet.</p>
            ) : (
              angles.top.map((a) => (
                <div
                  key={a.angle_key}
                  className="flex items-center justify-between rounded-md border border-border bg-card px-2.5 py-1.5 text-xs"
                >
                  <span className="truncate font-mono">{a.angle_key}</span>
                  <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                    {a.wins}W / {a.losses}L {a.promoted ? "★" : ""}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Recent signals</p>
            {signals.slice(0, 5).map((sig) => (
              <div key={sig.id} className="space-y-1.5 rounded-md border border-border bg-card p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    {sig.type}
                  </Badge>
                  <EvidenceBadge kind={sig.label} />
                </div>
                <p className="leading-5 text-foreground/90">{sig.text}</p>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Decomposed patterns</p>
            {patterns.slice(0, 4).map((pat) => (
              <div key={pat.id} className="space-y-1 rounded-md border border-border bg-card p-2.5 text-xs">
                <p className="font-medium text-primary">{pat.mechanic}</p>
                <p className="text-muted-foreground">
                  {pat.niche} · {pat.emotion} · {pat.format}
                </p>
              </div>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="metrics" className="flex-1 space-y-2 overflow-y-auto p-3">
          {metrics.length === 0 ? (
            <p className="text-xs text-muted-foreground">No metrics recorded yet.</p>
          ) : (
            metrics.map((m) => (
              <div key={m.id} className="space-y-1.5 rounded-md border border-border bg-card p-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-medium">Window: {m.window}</span>
                  <EvidenceBadge kind={m.source === "mocked" ? "mocked" : "measured"} />
                </div>
                <div className="grid grid-cols-2 gap-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                  <span>Views: {m.data_json.views?.toLocaleString?.() ?? 0}</span>
                  <span>Hold: {Math.round((m.data_json.hold_rate ?? 0) * 100)}%</span>
                  <span>UTM clicks: {m.data_json.utm_clicks ?? 0}</span>
                  <span>Sales: {m.data_json.manual_sales ?? 0}</span>
                </div>
              </div>
            ))
          )}
        </TabsContent>
      </Tabs>
    </aside>
  );
}
