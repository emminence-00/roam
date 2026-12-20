import type { VisionNotes } from "@/lib/creative/engine";
import type { Asset, Campaign, Creative } from "@/lib/types";

export type { VisionNotes };

/**
 * A single message in the agent canvas. Unlike the old chat log, these are
 * produced by the product pipeline and carry artifacts with them.
 */
export type CanvasRole = "user" | "agent" | "system";

export interface CanvasQuestion {
  id: string;
  prompt: string;
  multiSelect?: boolean;
  options: string[];
  required?: boolean;
  allowCustom?: boolean;
  customPlaceholder?: string;
}

export type CanvasBlock =
  | { kind: "text"; text: string }
  | { kind: "attachment"; asset: Asset }
  | { kind: "steps"; steps: CanvasStep[] }
  | { kind: "creative"; creative: Creative; campaign: Campaign | null }
  | { kind: "vision"; notes: VisionNotes }
  | {
      kind: "video_progress";
      creativeId: string;
      stage: "preparing" | "rendering" | "audio" | "done" | "error";
      detail: string;
      progress?: number;
      shots?: string[];
    }
  | { kind: "questions"; intro: string; questions: CanvasQuestion[]; submitLabel?: string }
  | { kind: "error"; message: string };

export interface CanvasStep {
  id: string;
  label: string;
  /** What the agent is doing right now. */
  detail: string;
  status: "pending" | "running" | "done" | "error" | "skipped";
}

export interface CanvasMessage {
  id: string;
  role: CanvasRole;
  createdAt: string;
  blocks: CanvasBlock[];
}

export type CanvasEvent =
  | { type: "message"; message: CanvasMessage }
  | { type: "block"; messageId: string; block: CanvasBlock }
  | { type: "step"; messageId: string; step: CanvasStep }
  | { type: "campaign"; campaign: Campaign }
  | { type: "done"; messageId: string }
  | { type: "error"; message: string };
