import { saveSignal } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import type { EvidenceLabel, SignalType } from "@/lib/types";
import { validateEvidence } from "@/lib/validator";

const VALID_TYPES: SignalType[] = ["question", "unmet_need", "overlooked"];
const VALID_LABELS: EvidenceLabel[] = ["measured", "inferred", "unknown"];

export const saveSignalTool: Tool = {
  name: "save_signal",
  description:
    "Save a validated audience demand signal (question, unmet_need, or overlooked). Evidence validator downgrades 'measured' to 'inferred' if source_ids are missing or invalid.",
  schema: {
    type: "object",
    properties: {
      text: { type: "string", description: "Concise statement of the demand signal" },
      type: {
        type: "string",
        enum: ["question", "unmet_need", "overlooked"],
      },
      label: {
        type: "string",
        enum: ["measured", "inferred", "unknown"],
      },
      source_ids: {
        type: "array",
        items: { type: "string" },
        description: "UUIDs from tool_results supporting this signal",
      },
    },
    required: ["text", "type", "label"],
  },
  async run(input) {
    const text = String(input.text ?? "").trim();
    const type = String(input.type ?? "question") as SignalType;
    const rawLabel = String(input.label ?? "inferred") as EvidenceLabel;
    const sourceIds = Array.isArray(input.source_ids) ? input.source_ids.map(String) : [];

    if (!text) return { ok: false, error: "text is required" };
    if (!VALID_TYPES.includes(type)) return { ok: false, error: "Invalid signal type" };

    const validated = await validateEvidence({
      claim: text,
      label: VALID_LABELS.includes(rawLabel) ? rawLabel : "inferred",
      source_ids: sourceIds,
    });

    const saved = await saveSignal({
      text: validated.claim,
      type,
      label: validated.label,
      source_ids: validated.source_ids,
    });

    return {
      ok: true,
      data: { signal: saved, downgraded: validated.downgraded },
    };
  },
};
