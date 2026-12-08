import { getSupabase } from "@/lib/supabase";
import type { EvidenceLabel, MetricSource } from "@/lib/types";

export interface EvidenceClaim {
  claim: string;
  label: EvidenceLabel;
  source_ids: string[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validates every insight and lesson before saving:
 * "measured" requires at least one source_id that exists in `tool_results` or `metrics`.
 * Otherwise downgrades label to "inferred" (or keeps "unknown" if already unknown).
 */
export async function validateEvidence(input: EvidenceClaim): Promise<{
  claim: string;
  label: EvidenceLabel;
  source_ids: string[];
  downgraded: boolean;
}> {
  const cleanIds = Array.from(
    new Set((input.source_ids ?? []).filter((id) => typeof id === "string" && UUID_RE.test(id)))
  );

  if (input.label !== "measured") {
    return {
      claim: input.claim,
      label: input.label === "unknown" ? "unknown" : "inferred",
      source_ids: cleanIds,
      downgraded: false,
    };
  }

  if (cleanIds.length === 0) {
    return {
      claim: input.claim,
      label: "inferred",
      source_ids: [],
      downgraded: true,
    };
  }

  const sb = getSupabase();
  const [{ data: trRows }, { data: metricRows }] = await Promise.all([
    sb.from("tool_results").select("id").in("id", cleanIds),
    sb.from("metrics").select("id").in("id", cleanIds),
  ]);

  const validIds = new Set<string>([
    ...(trRows ?? []).map((r) => r.id as string),
    ...(metricRows ?? []).map((r) => r.id as string),
  ]);

  if (validIds.size === 0) {
    return {
      claim: input.claim,
      label: "inferred",
      source_ids: [],
      downgraded: true,
    };
  }

  return {
    claim: input.claim,
    label: "measured",
    source_ids: Array.from(validIds),
    downgraded: false,
  };
}

/**
 * Ensures mocked metrics always carry a visible mocked tag when surfaced in UI or summaries.
 */
export function resolveMetricDisplayTag(
  source: MetricSource,
  fallbackLabel: EvidenceLabel = "measured"
): "mocked" | EvidenceLabel {
  if (source === "mocked") return "mocked";
  return fallbackLabel;
}
