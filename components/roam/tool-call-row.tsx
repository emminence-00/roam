"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { RunStep } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ToolCallRow({ step }: { step: RunStep }) {
  const [open, setOpen] = useState(false);
  const ok = step.output?.ok !== false;
  const time = new Date(step.created_at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-md border border-border bg-card">
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left font-mono text-xs hover:bg-accent/50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="flex items-center gap-1.5 truncate">
          <ChevronRight
            className={cn("size-3.5 shrink-0 transition-transform duration-100", open && "rotate-90")}
          />
          <span className="font-medium text-foreground">{step.tool}</span>
          <span className={ok ? "text-measured" : "text-unknown"}>
            {ok ? "ok" : "err"}
          </span>
        </span>
        <span className="shrink-0 text-muted-foreground tabular-nums">{time}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-border bg-muted/40 px-2.5 py-2 font-mono text-[11px] leading-4">
        <div className="mb-1.5">
          <span className="text-muted-foreground">input: </span>
          <pre className="mt-0.5 overflow-x-auto whitespace-pre-wrap break-all text-foreground">
            {JSON.stringify(step.input, null, 2)}
          </pre>
        </div>
        <div>
          <span className="text-muted-foreground">output: </span>
          <pre className="mt-0.5 overflow-x-auto whitespace-pre-wrap break-all text-foreground">
            {JSON.stringify(step.output, null, 2)}
          </pre>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
