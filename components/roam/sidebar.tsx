"use client";

import { useTheme } from "next-themes";
import { Moon, Play, Sun } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Experiment, ModelConfig, Run, Settings } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SidebarProps {
  settings: Settings | null;
  runs: Run[];
  experiments: Experiment[];
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  onQuickCommand: (cmd: string) => void;
  onOpenSettings: () => void;
  modelConfig?: ModelConfig | null;
}

export function Sidebar({
  settings,
  runs,
  experiments,
  selectedRunId,
  onSelectRun,
  onQuickCommand,
  onOpenSettings,
  modelConfig,
}: SidebarProps) {
  const { theme, setTheme } = useTheme();
  const pendingCount = experiments.filter(
    (e) => e.status === "awaiting_approval" || e.status === "draft"
  ).length;

  return (
    <aside className="flex h-full w-full flex-col border-r border-border bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 items-center justify-between border-b border-sidebar-border px-4">
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-light.svg"
            width={133}
            height={37}
            alt="roam"
            className="hidden sm:block dark:hidden"
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-dark.svg"
            width={133}
            height={37}
            alt="roam"
            className="hidden sm:dark:block"
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/favicon.svg"
            width={24}
            height={24}
            alt="roam"
            className="block sm:hidden"
          />
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-3">
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-medium text-muted-foreground">Active niche</span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-xs font-medium text-primary hover:underline cursor-pointer"
            >
              Edit
            </button>
          </div>
          <div className="rounded-md border border-sidebar-border bg-card px-3 py-2 text-xs leading-5">
            {settings?.niche ?? "Not configured"}
          </div>
          {modelConfig && (
            <button
              type="button"
              onClick={onOpenSettings}
              title={`${modelConfig.provider} · ${modelConfig.agent_model}`}
              className="flex w-full items-center gap-1.5 rounded-md border border-sidebar-border bg-card px-3 py-1.5 text-left font-mono text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <span className="shrink-0 text-primary">{modelConfig.provider}</span>
              <span className="truncate">{modelConfig.agent_model}</span>
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="px-1 text-xs font-medium text-muted-foreground">Quick jobs</p>
          <div className="grid grid-cols-1 gap-1.5">
            {[
              { label: "Run scout now", cmd: "run scout now" },
              { label: "Run strategist now", cmd: "run strategist now" },
              { label: "Run publisher now", cmd: "run publisher now" },
              { label: "Run analyst now", cmd: "run analyst now" },
            ].map((item) => (
              <Button
                key={item.cmd}
                variant="outline"
                size="sm"
                className="justify-start text-xs"
                onClick={() => onQuickCommand(item.cmd)}
              >
                <Play className="size-3.5 text-primary" />
                {item.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-medium text-muted-foreground">Campaigns</span>
            {pendingCount > 0 && (
              <Badge variant="default" className="font-mono text-[11px]">
                {pendingCount} pending
              </Badge>
            )}
          </div>
          <div className="space-y-1">
            {experiments.length === 0 ? (
              <p className="px-1 text-xs text-muted-foreground">No experiments yet.</p>
            ) : (
              experiments.slice(0, 6).map((exp) => (
                <div
                  key={exp.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-transparent px-2 py-1.5 text-xs hover:bg-sidebar-accent"
                >
                  <span className="truncate font-medium">
                    {exp.angle_key ?? exp.variant}
                  </span>
                  <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                    {exp.status}
                  </Badge>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="px-1 text-xs font-medium text-muted-foreground">Runs</p>
          <div className="space-y-1">
            {runs.length === 0 ? (
              <p className="px-1 text-xs text-muted-foreground">No runs yet.</p>
            ) : (
              runs.slice(0, 10).map((run) => (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => onSelectRun(run.id)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selectedRunId === run.id
                      ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                      : "hover:bg-sidebar-accent/60"
                  )}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span
                      className={cn(
                        "size-2 rounded-xs shrink-0",
                        run.status === "running" && "bg-primary",
                        run.status === "done" && "bg-measured",
                        run.status === "paused" && "bg-muted-foreground",
                        run.status === "stopped" && "bg-muted-foreground",
                        run.status === "failed" && "bg-destructive"
                      )}
                    />
                    <span className="truncate">{run.job}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {run.status}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-sidebar-border px-3 py-2.5">
        <span className="font-mono text-[11px] text-muted-foreground">
          Autonomy L{settings?.autonomy_level ?? 2} · Cap {settings?.daily_post_cap ?? 3}/d
        </span>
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
    </aside>
  );
}
