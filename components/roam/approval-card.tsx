"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, Pencil, X } from "lucide-react";
import { EvidenceBadge } from "@/components/roam/evidence-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import type { DraftJson, Experiment } from "@/lib/types";

interface ApprovalCardProps {
  experiment: Experiment;
  onUpdated: () => Promise<void> | void;
}

export function ApprovalCard({ experiment, onUpdated }: ApprovalCardProps) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localStatus, setLocalStatus] = useState(experiment.status);
  const [draft, setDraft] = useState<DraftJson>(experiment.draft_json);

  const status = localStatus;
  const isActionable = status === "awaiting_approval" || status === "draft";

  async function handleAction(action: "approve" | "reject" | "restore" | "edit", nextDraft?: DraftJson) {
    setBusy(true);
    const prevStatus = localStatus;
    const prevDraft = draft;

    if (action === "approve") setLocalStatus("approved");
    if (action === "reject") setLocalStatus("rejected");
    if (action === "restore") setLocalStatus("awaiting_approval");

    try {
      const res = await fetch(`/api/experiments/${experiment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          draft_json: nextDraft,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? "Update failed");
      }

      if (action === "approve") {
        toast.success("Scheduled");
      } else if (action === "reject") {
        toast("Draft rejected", {
          duration: 8000,
          action: {
            label: "Undo",
            onClick: () => handleAction("restore"),
          },
        });
      } else if (action === "edit" && nextDraft) {
        setEditing(false);
        toast("Draft updated", {
          duration: 8000,
          action: {
            label: "Undo",
            onClick: () => handleAction("edit", prevDraft),
          },
        });
      }
      await onUpdated();
    } catch (err) {
      setLocalStatus(prevStatus);
      setDraft(prevDraft);
      toast.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!isActionable || editing || busy) return;
    if (e.key === "a" || e.key === "A") {
      e.preventDefault();
      handleAction("approve");
    } else if (e.key === "e" || e.key === "E") {
      e.preventDefault();
      setEditing(true);
    } else if (e.key === "r" || e.key === "R") {
      e.preventDefault();
      handleAction("reject");
    }
  }

  return (
    <Card
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="shadow-pixel border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-sm font-semibold">
            {experiment.angle_key ?? "Experiment draft"}
          </CardTitle>
          <Badge variant="secondary" className="font-mono text-xs">
            {experiment.variant}
          </Badge>
          {(draft.platforms ?? ["instagram", "tiktok"]).map((p) => (
            <Badge key={p} variant="outline" className="font-mono text-xs">
              {p}
            </Badge>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <EvidenceBadge kind={draft.lesson_used ? "inferred" : "unknown"} />
          <Badge
            variant={status === "approved" || status === "published" ? "default" : "outline"}
            className="font-mono text-xs"
          >
            {status}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 text-sm">
        {editing ? (
          <div className="space-y-2.5">
            <div>
              <label className="text-xs font-medium text-muted-foreground">Hook</label>
              <Input
                value={draft.hook}
                onChange={(e) => setDraft({ ...draft, hook: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">Caption</label>
              <Textarea
                rows={3}
                value={draft.caption}
                onChange={(e) => setDraft({ ...draft, caption: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                Hashtags (comma separated)
              </label>
              <Input
                value={(draft.hashtags ?? []).join(", ")}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    hashtags: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
              />
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                disabled={busy}
                onClick={() => handleAction("edit", draft)}
              >
                Save changes
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setDraft(experiment.draft_json);
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <>
            {draft.image_url && (
              <div className="overflow-hidden rounded-md border border-border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={draft.image_url}
                  alt={draft.hook}
                  className="h-40 w-full object-cover"
                />
              </div>
            )}
            <div>
              <p className="text-xs font-medium text-muted-foreground">Hook</p>
              <p className="font-medium text-foreground">{draft.hook}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Caption</p>
              <p className="whitespace-pre-wrap text-foreground/90">{draft.caption}</p>
            </div>
            <div className="flex flex-wrap gap-1.5 font-mono text-xs text-primary">
              {(draft.hashtags ?? []).map((tag) => (
                <span key={tag}>{tag.startsWith("#") ? tag : `#${tag}`}</span>
              ))}
            </div>
            {draft.lesson_used && (
              <div className="rounded-md border-l-2 border-l-primary bg-muted/60 px-3 py-2 text-xs">
                <p>
                  <span className="font-medium text-muted-foreground">Lesson used: </span>
                  {draft.lesson_used}
                </p>
                {draft.what_changed && (
                  <p className="mt-1">
                    <span className="font-medium text-primary">Changed: </span>
                    {draft.what_changed}
                  </p>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-muted-foreground">
              <span className="truncate">
                UTM: {experiment.utm_url ?? "pending"}
              </span>
              {experiment.scheduled_for && (
                <span className="tabular-nums">
                  Due: {new Date(experiment.scheduled_for).toLocaleString()}
                </span>
              )}
            </div>
          </>
        )}
      </CardContent>

      {isActionable && !editing && (
        <CardFooter className="flex-wrap justify-between border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => handleAction("approve")}
            >
              <Check className="size-4" />
              Approve and schedule
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setEditing(true)}
            >
              <Pencil className="size-3.5" />
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => handleAction("reject")}
            >
              <X className="size-4" />
              Reject
            </Button>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            A / E / R
          </span>
        </CardFooter>
      )}
    </Card>
  );
}
