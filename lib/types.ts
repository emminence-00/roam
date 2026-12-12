export type RunStatus = "running" | "paused" | "stopped" | "done" | "failed";
export type MetricWindow = "24h" | "72h" | "7d";
/** `platform` = pulled directly from Instagram/TikTok/YouTube by Roam's own backend. */
export type MetricSource = "platform" | "upload_post" | "manual" | "mocked";

/**
 * Persistent account context ("Brand Brain").
 *
 * Adapted from OpenAdKit's Brand Brain and Easel's account persona: the agent
 * keeps the account's positioning, pillars, voice and guardrails so every
 * campaign sounds like the same person instead of a generic ad generator.
 */
export interface BrandProfile {
  name?: string;
  /** One-line positioning: what the account stands for and who it is for. */
  positioning?: string;
  audience?: string;
  voice?: string;
  website?: string | null;
  offer_url?: string;
  /** Recurring content themes the account should rotate through. */
  content_pillars?: string[];
  /** Preferred hashtags, without the leading #. */
  hashtags?: string[];
  /** Words/phrases the brand never uses. */
  banned_words?: string[];
  /** Default call to action ("Save this for your next trip"). */
  primary_cta?: string;
  visual_style?: AdStyle;
  platforms?: SocialPlatform[];
  [key: string]: unknown;
}

/**
 * Deterministic pre-publish rubric (OpenAdKit-style Creative Score).
 *
 * Generated from the actual copy so the number is explainable and repeatable,
 * never a model's self-reported grade. Each dimension is 1-10.
 */
export interface PreflightReport {
  total: number;
  grade: "A" | "B" | "C" | "D";
  dimensions: {
    hook_strength: number;
    specificity: number;
    urgency: number;
    brand_fit: number;
    conversion: number;
  };
  /** Named, actionable fixes for the weakest dimensions. */
  fixes: string[];
  scored_at: string;
}

/** LLM providers Roam can talk to. */
export type LlmProviderId =
  | "nvidia"
  | "anthropic"
  | "gemini"
  | "openai-compatible";

/**
 * Active model wiring. Stored in `settings.model_config` (jsonb) and editable
 * from the Settings dialog. `null` means "use env vars / auto-detected defaults".
 */
export interface ModelConfig {
  provider: LlmProviderId;
  /** Model that writes ad copy and drives background work. */
  agent_model: string;
  /** Model used for strict JSON calls (creative briefs, vision reviews). */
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

/** Named ad visual styles adapted from Easel's card-design system. */
export type AdStyle = "editorial" | "swiss" | "noir" | "bold";

/** Creative treatment, kept separate from the visual skin used by the renderer. */
export type CreativeFormat =
  | "direct_response"
  | "ugc"
  | "product_demo"
  | "founder_story"
  | "social_proof"
  | "trend_remix"
  | "educational";

export interface CreativeScene {
  start_sec: number;
  duration_sec: number;
  shot: string;
  action: string;
  overlay: string;
  edit: string;
  audio_direction?: string;
  /** Exact spoken line for this scene; synthesized when TTS is configured. */
  voiceover?: string;
}

/** Persuasion frameworks used to test distinct creative hypotheses. */
export type CopyFramework = "PAS" | "AIDA" | "BAB" | "FAB" | "SLAY";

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


export type RenderedAudioMode =
  | "voiceover"
  | "voiceover_music"
  | "source_audio"
  | "source_audio_music"
  | "source_audio_voiceover"
  | "source_audio_voiceover_music"
  | "sound_effects"
  | "source_audio_sound_effects"
  | "voiceover_sound_effects"
  | "source_audio_voiceover_sound_effects"
  | "music_sound_effects"
  | "source_audio_music_sound_effects"
  | "voiceover_music_sound_effects"
  | "source_audio_voiceover_music_sound_effects"
  | "music"
  | "silent";

export interface ProductionQualityReport {
  score: number;
  duration_sec: number;
  width: number;
  height: number;
  has_audio: boolean;
  audio_mode: RenderedAudioMode;
  checks: { label: string; passed: boolean; detail: string }[];
  warnings: string[];
  inspected_at: string;
}

/** The creative payload an LLM produced for one platform. */
export interface CreativePayload {
  hook: string;
  caption: string;
  /** Beat-by-beat script for video creatives. */
  script?: string;
  /** Spoken narration generated separately from captions. */
  voiceover?: string;
  on_screen_text?: string[];
  cta?: string;
  hashtags?: string[];
  youtube_title?: string;
  youtube_description?: string;
  thumbnail_text?: string;
  image_prompt?: string;
  why_it_works?: string;
  /** Copywriting framework used (PAS, AIDA, BAB, FAB, SLAY). */
  framework?: CopyFramework | string;
  /** Hook pattern used (pattern-break, pain-agitate, specific-outcome, curiosity-gap, etc.). */
  hook_formula?: string;
  /** The actual creative treatment, e.g. UGC or product demo. */
  creative_format?: CreativeFormat;
  /** Executable shot plan for an editor or a future generative-video renderer. */
  scene_plan?: CreativeScene[];
  /** Production direction: casting, location, props, pacing and sound. */
  production_notes?: string;
  /** Trend reference metadata; source-backed only, never a fabricated trend claim. */
  trend_context?: {
    title: string;
    url: string;
    published_at?: string | null;
    summary?: string;
    priority_score?: number;
    priority_reasons?: string[];
    breakdown?: {
      hook: string;
      format: string;
      story: string;
      pacing: string;
      visualApproach: string;
      editing: string;
      audio: string;
      payoff: string;
      reusablePrinciple: string;
      confidence: "high" | "medium" | "low";
      evidence: string;
    } | null;
  }[];
  /** Visual design style locked for the batch or picked for this creative. */
  visual_style?: AdStyle;
  rendered_style?: AdStyle;
  rendered_format?: string;
  rendered_url?: string;
  rendered_asset_id?: string;
  /** Generated 9:16 or 16:9 MP4 video reel (Ken Burns + word-burst captions). */
  rendered_video_id?: string;
  rendered_video_url?: string;
  rendered_video_format?: string;
  rendered_video_duration?: number;
  rendered_audio_mode?: RenderedAudioMode;
  production_qa?: ProductionQualityReport;
  rendered_visual_review?: {
    score: number;
    product_visible: boolean;
    composition: string;
    text_legibility: string;
    continuity: string;
    issues: string[];
    evidence: string;
    inspected_at: string;
  };
  production_review?: {
    score: number;
    verdict: "ready" | "revise" | "manual_review";
    strengths: string[];
    issues: string[];
    next_actions: string[];
    reviewed_at: string;
    evidence: string;
  };
  concept_name?: string;
  strategic_angle?: string;
  audience_tension?: string;
  opening_visual?: string;
  proof_required?: string[];
  production_requirements?: string[];
  experiment_hypothesis?: string;
  /** Delayed-reveal reel beats (inspired by reels-af). */
  tease?: string;
  reveal?: string;
  payoff?: string;
  accent_callout?: string;
  angle_score?: {
    novelty: number;
    specificity: number;
    hookability: number;
    composite: number;
  };
  preflight_warnings?: string[];
  /** Deterministic pre-publish rubric (recomputed whenever copy changes). */
  preflight?: PreflightReport;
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
  login_config_id: string | null;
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

/** Organic content format for a planned slot. */
export type ContentFormat = "reel" | "carousel" | "single" | "story";

/**
 * One planned organic post (Easel-style content calendar).
 *
 * A plan is a draft cadence: it does not create creatives by itself. The user
 * (or an external agent) turns a slot into a real pipeline run.
 */
export interface ContentPlanSlot {
  id: string;
  day: string;
  time: string;
  scheduled_for: string;
  platform: SocialPlatform;
  format: ContentFormat;
  pillar: string;
  hook: string;
  angle: string;
  cta: string;
  campaign_id: string | null;
  campaign_name: string | null;
  why_now: string;
}

export interface ContentPlan {
  generated_at: string;
  days: number;
  slots: ContentPlanSlot[];
}
