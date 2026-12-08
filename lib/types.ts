export type RunStatus = "running" | "paused" | "stopped" | "done" | "failed";
export type SignalType = "question" | "unmet_need" | "overlooked";
export type EvidenceLabel = "measured" | "inferred" | "unknown";
export type DisplayEvidenceLabel = EvidenceLabel | "mocked";
export type ExperimentVariant = "exploit" | "explore_random" | "outside_category";
export type ExperimentStatus =
  | "draft"
  | "awaiting_approval"
  | "approved"
  | "scheduled"
  | "published"
  | "measured"
  | "rejected";
export type MetricWindow = "24h" | "72h" | "7d";
export type MetricSource = "upload_post" | "manual" | "mocked";

export interface BrandProfile {
  name?: string;
  audience?: string;
  voice?: string;
  offer_url?: string;
  platforms?: Array<"instagram" | "tiktok">;
  [key: string]: unknown;
}

/** LLM providers Roam can talk to. */
export type LlmProviderId = "nvidia" | "anthropic" | "openai-compatible";

/**
 * Active model wiring. Stored in `settings.model_config` (jsonb) and editable
 * from the Settings dialog. `null` means "use env vars / auto-detected defaults".
 */
export interface ModelConfig {
  provider: LlmProviderId;
  /** Model that drives the 12-step tool-use agent loop. */
  agent_model: string;
  /** Model used for strict JSON calls (e.g. decompose_trend, creative review). */
  json_model: string;
  /** Vision model used to review creative assets. */
  vision_model: string;
  temperature: number;
  max_tokens: number;
  /** Model ids tried in order when the primary model errors out. */
  fallback_models: string[];
}

export interface Settings {
  id: string;
  niche: string;
  brand_profile: BrandProfile;
  autonomy_level: 1 | 2 | 3;
  daily_post_cap: number;
  daily_token_budget: number;
  kill_switch: boolean;
  model_config: ModelConfig | null;
  updated_at: string;
}

export interface Run {
  id: string;
  job: string;
  goal: string;
  status: RunStatus;
  tokens_used: number;
  summary: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface RunStep {
  id: string;
  run_id: string;
  tool: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  created_at: string;
}

export interface ToolResult {
  id: string;
  source: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface Signal {
  id: string;
  text: string;
  type: SignalType;
  label: EvidenceLabel;
  source_ids: string[];
  created_at: string;
}

export interface Pattern {
  id: string;
  niche: string;
  emotion: string;
  mechanic: string;
  format: string;
  why_it_works: string;
  source_ids: string[];
  created_at: string;
}

export interface DraftJson {
  hook: string;
  caption: string;
  hashtags: string[];
  image_prompt: string;
  image_url?: string;
  platforms: Array<"instagram" | "tiktok">;
  lesson_used?: string;
  what_changed?: string;
}

export interface Experiment {
  id: string;
  signal_id: string | null;
  pattern_id: string | null;
  variant: ExperimentVariant;
  angle_key: string | null;
  hypothesis: string;
  draft_json: DraftJson;
  utm_url: string | null;
  utm_clicks: number;
  manual_sales: number;
  status: ExperimentStatus;
  upload_job_id: string | null;
  scheduled_for: string | null;
  published_at: string | null;
  created_at: string;
}

export interface MetricData {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  hold_rate: number;
  utm_clicks: number;
  manual_sales: number;
}

export interface Metric {
  id: string;
  experiment_id: string;
  window: MetricWindow;
  data_json: MetricData;
  source: MetricSource;
  created_at: string;
}

export interface Lesson {
  id: string;
  experiment_id: string | null;
  what_happened: string;
  why: string;
  change_next: string;
  label: EvidenceLabel;
  source_ids: string[];
  created_at: string;
}

export interface AngleScore {
  angle_key: string;
  wins: number;
  losses: number;
  promoted: boolean;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  run_id: string | null;
  role: "user" | "assistant" | "system";
  content: string;
  card_type: "approval" | "lesson" | "signals" | "error" | null;
  card_data: Record<string, unknown> | null;
  created_at: string;
}
