import { postChatMessage, updateExperiment } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";

export const requestApprovalTool: Tool = {
  name: "request_approval",
  description:
    "Set an experiment's status to awaiting_approval and post an interactive Approval Card into the chat thread.",
  schema: {
    type: "object",
    properties: {
      experiment_id: { type: "string", description: "UUID of the experiment draft" },
      note: { type: "string", description: "Optional brief note explaining why this draft is proposed" },
    },
    required: ["experiment_id"],
  },
  async run(input, ctx) {
    const experimentId = String(input.experiment_id ?? "").trim();
    if (!experimentId) return { ok: false, error: "experiment_id is required" };

    try {
      const updated = await updateExperiment(experimentId, {
        status: "awaiting_approval",
        scheduled_for: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      });

      const note = input.note
        ? String(input.note)
        : `Draft ready for review (${updated.variant} · ${updated.angle_key ?? "angle"}).`;

      await postChatMessage({
        run_id: ctx?.runId ?? null,
        role: "assistant",
        content: note,
        card_type: "approval",
        card_data: {
          experiment_id: updated.id,
          variant: updated.variant,
          angle_key: updated.angle_key,
          hypothesis: updated.hypothesis,
          draft: updated.draft_json,
          utm_url: updated.utm_url,
          scheduled_for: updated.scheduled_for,
          status: updated.status,
        },
      });

      return { ok: true, data: updated };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to request approval",
      };
    }
  },
};
