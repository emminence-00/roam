import { getSupabase } from "@/lib/supabase";
import type {
  AngleScore,
  ChatMessage,
  EvidenceLabel,
  Experiment,
  ExperimentStatus,
  Lesson,
  Metric,
  MetricData,
  MetricSource,
  MetricWindow,
  Pattern,
  Run,
  RunStep,
  RunStatus,
  Settings,
  Signal,
  SignalType,
  ToolResult,
} from "@/lib/types";

export async function getSettings(): Promise<Settings> {
  const sb = getSupabase();
  const { data, error } = await sb.from("settings").select("*").limit(1).single();
  if (error || !data) {
    const { data: created, error: insertErr } = await sb
      .from("settings")
      .insert({ niche: "indie coffee gear & home espresso rituals" })
      .select("*")
      .single();
    if (insertErr || !created) {
      throw new Error(`Failed to load settings: ${error?.message ?? insertErr?.message}`);
    }
    return created as Settings;
  }
  return data as Settings;
}

export async function updateSettings(
  patch: Partial<
    Pick<
      Settings,
      | "niche"
      | "brand_profile"
      | "autonomy_level"
      | "daily_post_cap"
      | "daily_token_budget"
      | "kill_switch"
      | "model_config"
    >
  >
): Promise<Settings> {
  const current = await getSettings();
  const sb = getSupabase();
  const { data, error } = await sb
    .from("settings")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", current.id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update settings: ${error?.message}`);
  return data as Settings;
}

export async function createRun(job: string, goal: string): Promise<Run> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("runs")
    .insert({ job, goal, status: "running" })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to create run: ${error?.message}`);
  return data as Run;
}

export async function getRun(runId: string): Promise<Run | null> {
  const sb = getSupabase();
  const { data } = await sb.from("runs").select("*").eq("id", runId).single();
  return (data as Run) ?? null;
}

export async function updateRun(
  runId: string,
  patch: Partial<Pick<Run, "status" | "tokens_used" | "summary" | "finished_at">>
): Promise<Run> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("runs")
    .update(patch)
    .eq("id", runId)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update run: ${error?.message}`);
  return data as Run;
}

export async function listRuns(limit = 25): Promise<Run[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("runs")
    .select("*")
    .order("started_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to list runs: ${error.message}`);
  return (data ?? []) as Run[];
}

export async function getDailyTokensUsed(): Promise<number> {
  const sb = getSupabase();
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const { data } = await sb
    .from("runs")
    .select("tokens_used")
    .gte("started_at", startOfDay.toISOString());
  return (data ?? []).reduce((sum, row) => sum + (row.tokens_used ?? 0), 0);
}

export async function logRunStep(
  runId: string,
  tool: string,
  input: Record<string, unknown>,
  output: Record<string, unknown>
): Promise<RunStep> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("run_steps")
    .insert({ run_id: runId, tool, input, output })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to log run step: ${error?.message}`);
  return data as RunStep;
}

export async function listRunSteps(runId: string): Promise<RunStep[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("run_steps")
    .select("*")
    .eq("run_id", runId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Failed to list run steps: ${error.message}`);
  return (data ?? []) as RunStep[];
}

export async function saveToolResult(
  source: string,
  payload: Record<string, unknown>
): Promise<ToolResult> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("tool_results")
    .insert({ source, payload })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to save tool result: ${error?.message}`);
  return data as ToolResult;
}

export async function saveSignal(input: {
  text: string;
  type: SignalType;
  label: EvidenceLabel;
  source_ids: string[];
}): Promise<Signal> {
  const sb = getSupabase();
  const { data, error } = await sb.from("signals").insert(input).select("*").single();
  if (error || !data) throw new Error(`Failed to save signal: ${error?.message}`);
  return data as Signal;
}

export async function listRecentSignals(limit = 10): Promise<Signal[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("signals")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to list signals: ${error.message}`);
  return (data ?? []) as Signal[];
}

export async function savePattern(input: {
  niche: string;
  emotion: string;
  mechanic: string;
  format: string;
  why_it_works: string;
  source_ids: string[];
}): Promise<Pattern> {
  const sb = getSupabase();
  const { data, error } = await sb.from("patterns").insert(input).select("*").single();
  if (error || !data) throw new Error(`Failed to save pattern: ${error?.message}`);
  return data as Pattern;
}

export async function listRecentPatterns(limit = 10): Promise<Pattern[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("patterns")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to list patterns: ${error.message}`);
  return (data ?? []) as Pattern[];
}

export async function saveExperiment(
  input: Omit<Experiment, "id" | "created_at" | "utm_clicks" | "manual_sales" | "published_at"> & {
    utm_clicks?: number;
    manual_sales?: number;
    published_at?: string | null;
  }
): Promise<Experiment> {
  const sb = getSupabase();
  const { data, error } = await sb.from("experiments").insert(input).select("*").single();
  if (error || !data) throw new Error(`Failed to save experiment: ${error?.message}`);
  return data as Experiment;
}

export async function updateExperiment(
  id: string,
  patch: Partial<Experiment>
): Promise<Experiment> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("experiments")
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update experiment: ${error?.message}`);
  return data as Experiment;
}

export async function listExperiments(status?: ExperimentStatus): Promise<Experiment[]> {
  const sb = getSupabase();
  let query = sb.from("experiments").select("*").order("created_at", { ascending: false }).limit(50);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw new Error(`Failed to list experiments: ${error.message}`);
  return (data ?? []) as Experiment[];
}

export async function getExperiment(id: string): Promise<Experiment | null> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("experiments")
    .select("*")
    .eq("id", id)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Failed to load experiment: ${error.message}`);
  return (data as Experiment) ?? null;
}

export async function saveMetric(input: {
  experiment_id: string;
  window: MetricWindow;
  data_json: MetricData;
  source: MetricSource;
}): Promise<Metric> {
  const sb = getSupabase();
  const { data, error } = await sb.from("metrics").insert(input).select("*").single();
  if (error || !data) throw new Error(`Failed to save metric: ${error?.message}`);
  return data as Metric;
}

export async function listMetrics(experimentId?: string): Promise<Metric[]> {
  const sb = getSupabase();
  let query = sb.from("metrics").select("*").order("created_at", { ascending: false }).limit(50);
  if (experimentId) query = query.eq("experiment_id", experimentId);
  const { data, error } = await query;
  if (error) throw new Error(`Failed to list metrics: ${error.message}`);
  return (data ?? []) as Metric[];
}

export async function saveLesson(input: {
  experiment_id: string | null;
  what_happened: string;
  why: string;
  change_next: string;
  label: EvidenceLabel;
  source_ids: string[];
}): Promise<Lesson> {
  const sb = getSupabase();
  const { data, error } = await sb.from("lessons").insert(input).select("*").single();
  if (error || !data) throw new Error(`Failed to save lesson: ${error?.message}`);
  return data as Lesson;
}

export async function listRecentLessons(limit = 10): Promise<Lesson[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("lessons")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to list lessons: ${error.message}`);
  return (data ?? []) as Lesson[];
}

export async function getTopAndBottomAngles(): Promise<{
  top: AngleScore[];
  bottom: AngleScore[];
}> {
  const sb = getSupabase();
  const { data, error } = await sb.from("angle_scores").select("*");
  if (error) throw new Error(`Failed to load angle_scores: ${error.message}`);
  const rows = ((data ?? []) as AngleScore[]).sort((a, b) => {
    const scoreA = a.wins - a.losses;
    const scoreB = b.wins - b.losses;
    return scoreB - scoreA;
  });
  return {
    top: rows.slice(0, 5),
    bottom: rows.slice(-3).reverse(),
  };
}

export async function upsertAngleScore(
  angleKey: string,
  won: boolean,
  promote = false
): Promise<AngleScore> {
  const sb = getSupabase();
  const { data: existing } = await sb
    .from("angle_scores")
    .select("*")
    .eq("angle_key", angleKey)
    .single();
  const nextWins = (existing?.wins ?? 0) + (won ? 1 : 0);
  const nextLosses = (existing?.losses ?? 0) + (won ? 0 : 1);
  const nextPromoted = Boolean(existing?.promoted) || promote;

  const { data, error } = await sb
    .from("angle_scores")
    .upsert({
      angle_key: angleKey,
      wins: nextWins,
      losses: nextLosses,
      promoted: nextPromoted,
      updated_at: new Date().toISOString(),
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to update angle_score: ${error?.message}`);
  return data as AngleScore;
}

export async function postChatMessage(input: {
  run_id?: string | null;
  role: "user" | "assistant" | "system";
  content: string;
  card_type?: ChatMessage["card_type"];
  card_data?: Record<string, unknown> | null;
}): Promise<ChatMessage> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("messages")
    .insert({
      run_id: input.run_id ?? null,
      role: input.role,
      content: input.content,
      card_type: input.card_type ?? null,
      card_data: input.card_data ?? null,
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Failed to post message: ${error?.message}`);
  return data as ChatMessage;
}

export async function listChatMessages(limit = 100): Promise<ChatMessage[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("messages")
    .select("*")
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`Failed to list messages: ${error.message}`);
  return (data ?? []) as ChatMessage[];
}

export async function setRunStatus(runId: string, status: RunStatus): Promise<Run> {
  const patch: Partial<Run> = { status };
  if (status === "stopped" || status === "done" || status === "failed") {
    patch.finished_at = new Date().toISOString();
  }
  return updateRun(runId, patch);
}
