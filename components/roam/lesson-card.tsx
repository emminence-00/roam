"use client";

import { EvidenceBadge } from "@/components/roam/evidence-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DisplayEvidenceLabel } from "@/lib/types";

interface LessonCardProps {
  whatHappened: string;
  why: string;
  changeNext: string;
  label: DisplayEvidenceLabel;
  sourceIds?: string[];
  isMocked?: boolean;
}

export function LessonCard({
  whatHappened,
  why,
  changeNext,
  label,
  sourceIds,
  isMocked,
}: LessonCardProps) {
  return (
    <Card className="border-l-4 border-l-primary bg-card">
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="text-sm font-semibold">
          What changed because of last run
        </CardTitle>
        <div className="flex items-center gap-1.5">
          {isMocked && <EvidenceBadge kind="mocked" />}
          <EvidenceBadge kind={label} />
        </div>
      </CardHeader>
      <CardContent className="space-y-2 text-sm leading-6">
        <div>
          <span className="font-medium text-muted-foreground">Outcome: </span>
          <span>{whatHappened}</span>
        </div>
        <div>
          <span className="font-medium text-muted-foreground">Why: </span>
          <span>{why}</span>
        </div>
        <div className="rounded-md bg-secondary/70 px-3 py-2 text-foreground">
          <span className="font-medium text-primary">Next change: </span>
          <span>{changeNext}</span>
        </div>
        {sourceIds && sourceIds.length > 0 && (
          <p className="font-mono text-[11px] text-muted-foreground truncate">
            source_ids: {sourceIds.join(", ")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
