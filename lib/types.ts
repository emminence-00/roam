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
/** `platform` = pulled directly from Instagram/TikTok/YouTube by Roam's own backend. */
export type MetricSource = "platform" | "upload_post" | "manual" | "mocked";

export interface BrandProfile {
  name?: string;
  audience?: string;
  voice?: string;
  offer_url?: string;
  platforms?: SocialPlatform[];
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

/** Publishing targets Roam can post to. */
export type SocialPlatform = "instagram" | "tiktok" | "youtube";

export type TikTokPrivacyLevel =
  | "PUBLIC_TO_EVERYONE"
  | "MUTUAL_FOLLOW_FRIENDS"
  | "FOLLOWER_OF_CREATOR"
  | "SELF_ONLY";

export type YouTubePrivacyStatus = "public" | "unlisted" | "private";

/**
 * How Roam publishes. Stored in `settings.publishing_config` and editable from
 * Settings -> Platforms.
 */
export interface PublishingConfig {
  /** Public base URL of the app. Used for OAuth redirects and media URLs. */
  app_url: string | null;
  /** Platforms used when the user does not pick any explicitly. */
  default_platforms: SocialPlatform[];
  /** TikTok privacy. `null` keeps the connected account's own default. */
  tiktok_privacy_level: TikTokPrivacyLevel | null;
  /** `MEDIA_UPLOAD` sends the video to TikTok drafts instead of publishing. */
  tiktok_post_mode: "DIRECT_POST" | "MEDIA_UPLOAD";
  youtube_privacy_status: YouTubePrivacyStatus;
  youtube_category_id: string;
  youtube_tags: string[];
  youtube_notify_subscribers: boolean;
  youtube_default_language: string;
  youtube_playlist_id: string | null;
  /** Base URL used to build tracked links for published posts. */
  utm_base_url: string | null;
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
  publishing_config: PublishingConfig | null;
  updated_at: string;
}

/** A product (or product line) Roam creates organic ads for. */
export interface Campaign {
  id: string;
  name: string;
  product_name: string;
  product_url: string | null;
  offer: string | null;
  price: string | null;
  audience: string | null;
  brand_voice: string | null;
  goal: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type AssetKind = "image" | "video";

/** A file the user uploaded (product photo, raw footage, logo...). */
export interface Asset {
  id: string;
  campaign_id: string | null;
  kind: AssetKind;
  filename: string;
  mime_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  /** Absolute local path or remote storage object path. */
  storage_path: string;
  /** URL the browser can load. */
  public_url: string;
  provider: "local" | "supabase" | "r2";
  created_at: string;
}

/** The creative payload an LLM produced for one platform. */
export interface CreativePayload {
  hook: string;
  caption: string;
  /** Beat-by-beat script for video creatives. */
  script?: string;
  on_screen_text?: string[];
  cta?: string;
  hashtags?: string[];
  youtube_title?: string;
  youtube_description?: string;
  thumbnail_text?: string;
  image_prompt?: string;
  why_it_works?: string;
  /** What the vision model saw in the uploaded media. */
  vision_notes?: string;
  [key: string]: unknown;
}

export type CreativeStatus = "draft" | "approved" | "published" | "failed";

/** One generated ad creative, ready to review and publish. */
export interface Creative {
  id: string;
  campaign_id: string;
  asset_id: string | null;
  platform: SocialPlatform;
  variant: number;
  payload: CreativePayload;
  status: CreativeStatus;
  upload_job_id: string | null;
  post_url: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Account-level analytics snapshot pulled from the social provider. */
export interface AccountSnapshot {
  platform: SocialPlatform;
  followers: number | null;
  impressions: number | null;
  reach: number | null;
  profile_views: number | null;
  captured_at: string;
  raw?: Record<string, unknown>;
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
  platforms: SocialPlatform[];
  lesson_used?: string;
  what_changed?: string;
  /** Where the post actually landed, written by Roam's own publisher. */
  publish_results?: PlatformPostResult[];
}

/** One post published to one platform. */
export interface PlatformPostResult {
  platform: SocialPlatform;
  post_id: string | null;
  url: string | null;
  error?: string;
}

/**
 * An OAuth connection Roam owns. Tokens are encrypted at rest with
 * `ROAM_TOKEN_SECRET`; this row never leaves the server.
 */
export interface PlatformConnection {
  id: string;
  platform: SocialPlatform;
  /** Platform-side account id (Instagram user id, TikTok open_id, YouTube channel id). */
  account_id: string;
  handle: string | null;
  display_name: string | null;
  avatar_url: string | null;
  /** AES-256-GCM encrypted token payload. */
  access_token: string;
  refresh_token: string | null;
  token_expires_at: string | null;
  refresh_expires_at: string | null;
  scopes: string[];
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

/**
 * OAuth app credentials entered in Settings → Platforms. `client_secret` is
 * AES-256-GCM encrypted at rest and is never sent back to the browser.
 */
export interface PublishingApp {
  id: string;
  platform: SocialPlatform;
  client_id: string;
  client_secret: string;
  created_at: string;
  updated_at: string;
}

export type ScheduledPostStatus =
  | "pending"
  | "running"
  | "published"
  | "failed";

/** A future publish that Roam's own scheduler owns. */
export interface ScheduledPost {
  id: string;
  creative_id: string;
  platforms: SocialPlatform[];
  asset_id: string | null;
  scheduled_for: string;
  status: ScheduledPostStatus;
  attempts: number;
  last_error: string | null;
  result: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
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
