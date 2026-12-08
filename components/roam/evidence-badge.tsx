"use client";

import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DisplayEvidenceLabel } from "@/lib/types";
import { cn } from "@/lib/utils";

const kinds: Record<DisplayEvidenceLabel, string> = {
  measured: "text-measured border-measured/40 bg-measured/10",
  inferred: "text-inferred border-inferred/40 bg-inferred/10",
  unknown: "text-unknown border-unknown/40 bg-unknown/10",
  mocked: "text-muted-foreground border-dashed border-border bg-transparent",
};

const meaning: Record<DisplayEvidenceLabel, string> = {
  measured: "From a real tool result or metric.",
  inferred: "Reasoned from sources, not directly measured.",
  unknown: "No evidence yet.",
  mocked: "Demo data, not real.",
};

export function EvidenceBadge({ kind }: { kind: DisplayEvidenceLabel }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant="outline"
          className={cn("gap-1.5 rounded-sm font-mono text-xs font-normal", kinds[kind])}
        >
          <span
            aria-hidden
            className={cn(
              "size-2 border border-current",
              kind === "measured" && "bg-current",
              kind === "inferred" &&
                "bg-[linear-gradient(90deg,currentColor_50%,transparent_50%)]"
            )}
          />
          {kind}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{meaning[kind]}</TooltipContent>
    </Tooltip>
  );
}
