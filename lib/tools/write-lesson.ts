import { postChatMessage, saveLesson, upsertAngleScore } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import type { EvidenceLabel } from "@/lib/types";
import { validateEvidence } from "@/lib/validator";

export const writeLessonTool: Tool = {
  name: "write_lesson",
  description:
    "Write a reflection lesson (what_happened, why, change_next, label, source_ids). Validates evidence before saving, optionally updates angle_scores, and posts a lesson card in chat.",
  schema: {
    type: "object",
    properties: {
      experiment_id: { type: "string" },
      what_happened: { type: "string" },
      why: { type: "string" },
      change_next: { type: "string" },
      label: { type: "string", enum: ["measured", "inferred", "unknown"] },
      source_ids: { type: "array", items: { type: "string" } },
      angle_key: { type: "string" },
      won: { type: "boolean" },
      promote_angle: { type: "boolean" },
    },
    required: ["what_happened", "why", "change_next", "label"],
  },
  async run(input, ctx) {
    const whatHappened = String(input.what_happened ?? "").trim();
    const why = String(input.why ?? "").trim();
    const changeNext = String(input.change_next ?? "").trim();
    const rawLabel = String(input.label ?? "inferred") as EvidenceLabel;
    const sourceIds = Array.isArray(input.source_ids) ? input.source_ids.map(String) : [];

    if (!whatHappened || !why || !changeNext) {
      return { ok: false, error: "what_happened, why, and change_next are required" };
    }

    const validated = await validateEvidence({
      claim: `${whatHappened} — ${why}`,
      label: rawLabel,
      source_ids: sourceIds,
    });

    const lesson = await saveLesson({
      experiment_id: input.experiment_id ? String(input.experiment_id) : null,
      what_happened: whatHappened,
      why,
      change_next: changeNext,
      label: validated.label,
      source_ids: validated.source_ids,
    });

    if (input.angle_key && typeof input.won === "boolean") {
      await upsertAngleScore(
        String(input.angle_key),
        input.won,
        Boolean(input.promote_angle)
      );
    }

    await postChatMessage({
      run_id: ctx?.runId ?? null,
      role: "assistant",
      content: `What changed because of last run: ${changeNext}`,
      card_type: "lesson",
      card_data: {
        lesson_id: lesson.id,
        experiment_id: lesson.experiment_id,
        what_happened: lesson.what_happened,
        why: lesson.why,
        change_next: lesson.change_next,
        label: lesson.label,
        downgraded: validated.downgraded,
        source_ids: lesson.source_ids,
      },
    });

    return {
      ok: true,
      data: { lesson, downgraded: validated.downgraded },
    };
  },
};
