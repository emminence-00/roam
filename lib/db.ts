import { getStore } from "@/lib/store";
import type {
  AccountSnapshot,
  AngleScore,
  Asset,
  Campaign,
  ChatMessage,
  Creative,
  CreativePayload,
  EvidenceLabel,
  Experiment,
  ExperimentStatus,
  Lesson,
  Metric,
  MetricData,
  MetricSource,
  MetricWindow,
  Pattern,
  PlatformConnection,
  PublishingApp,
  PublishingConfig,
  Run,
  RunStatus,
  RunStep,
  ScheduledPost,
  Settings,
  Signal,
  SignalType,
  SocialPlatform,
  ToolResult,
} from "@/lib/types";

const now = () => new Date().toISOString();

/* ------------------------------------------------------------------ settings */

export async function getSettings(): Promise<Settings> {
  const store = await getStore();
  const existing = await store.findOne<Settings>("settings", { eq: {} });
  if (existing) return existing;

  const created = await store.insert<Settings>("settings", {
    id: crypto.randomUUID(),
    niche: "indie coffee gear & home espresso rituals",
    brand_profile: {},
    autonomy_level: 2,
    daily_post_cap: 3,
    daily_token_budget: 120000,
    kill_switch: false,
    model_config: null,
    publishing_config: null,
    updated_at: now(),
  });
  return created;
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
      | "publishing_config"
    >
  >
): Promise<Settings> {
  const current = await getSettings();
  const store = await getStore();
  return store.update<Settings>("settings", current.id, {
    ...patch,
    updated_at: now(),
  });
}

/* ---------------------------------------------------------------------- runs */

export async function createRun(job: string, goal: string): Promise<Run> {
  const store = await getStore();
  return store.insert<Run>("runs", {
    id: crypto.randomUUID(),
    job,
    goal,
    status: "running",
    tokens_used: 0,
    summary: null,
    started_at: now(),
    finished_at: null,
  });
}

export async function getRun(runId: string): Promise<Run | null> {
  const store = await getStore();
  return store.findOne<Run>("runs", { eq: { id: runId } });
}

export async function updateRun(
  runId: string,
  patch: Partial<Pick<Run, "status" | "tokens_used" | "summary" | "finished_at">>
): Promise<Run> {
  const store = await getStore();
  return store.update<Run>("runs", runId, patch);
}

export async function listRuns(limit = 25): Promise<Run[]> {
  const store = await getStore();
  return store.list<Run>("runs", {
    order: [{ column: "started_at", ascending: false }],
    limit,
  });
}

export async function getDailyTokensUsed(): Promise<number> {
  const store = await getStore();
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const rows = await store.list<Run>("runs", {
    gte: { started_at: startOfDay.toISOString() },
  });
  return rows.reduce((sum, row) => sum + (row.tokens_used ?? 0), 0);
}

export async function logRunStep(
  runId: string,
  tool: string,
  input: Record<string, unknown>,
  output: Record<string, unknown>
): Promise<RunStep> {
  const store = await getStore();
  return store.insert<RunStep>("run_steps", {
    id: crypto.randomUUID(),
    run_id: runId,
    tool,
    input,
    output,
    created_at: now(),
  });
}

export async function listRunSteps(runId: string): Promise<RunStep[]> {
  const store = await getStore();
  return store.list<RunStep>("run_steps", {
    eq: { run_id: runId },
    order: [{ column: "created_at", ascending: true }],
  });
}

/* -------------------------------------------------------------- tool results */

export async function saveToolResult(
  source: string,
  payload: Record<string, unknown>
): Promise<ToolResult> {
  const store = await getStore();
  return store.insert<ToolResult>("tool_results", {
    id: crypto.randomUUID(),
    source,
    payload,
    created_at: now(),
  });
}

/* ------------------------------------------------------------------- signals */

export async function saveSignal(input: {
  text: string;
  type: SignalType;
  label: EvidenceLabel;
  source_ids: string[];
}): Promise<Signal> {
  const store = await getStore();
  return store.insert<Signal>("signals", {
    id: crypto.randomUUID(),
    ...input,
    created_at: now(),
  });
}

export async function listRecentSignals(limit = 10): Promise<Signal[]> {
  const store = await getStore();
  return store.list<Signal>("signals", {
    order: [{ column: "created_at", ascending: false }],
    limit,
  });
}

/* ------------------------------------------------------------------ patterns */

export async function savePattern(input: {
  niche: string;
  emotion: string;
  mechanic: string;
  format: string;
  why_it_works: string;
  source_ids: string[];
}): Promise<Pattern> {
  const store = await getStore();
  return store.insert<Pattern>("patterns", {
    id: crypto.randomUUID(),
    ...input,
    created_at: now(),
  });
}

export async function listRecentPatterns(limit = 10): Promise<Pattern[]> {
  const store = await getStore();
  return store.list<Pattern>("patterns", {
    order: [{ column: "created_at", ascending: false }],
    limit,
  });
}

/* --------------------------------------------------------------- experiments */

export async function saveExperiment(
  input: Omit<Experiment, "id" | "created_at" | "utm_clicks" | "manual_sales" | "published_at"> & {
    utm_clicks?: number;
    manual_sales?: number;
    published_at?: string | null;
  }
): Promise<Experiment> {
  const store = await getStore();
  return store.insert<Experiment>("experiments", {
    id: crypto.randomUUID(),
    utm_clicks: 0,
    manual_sales: 0,
    published_at: null,
    ...input,
    created_at: now(),
  });
}

export async function updateExperiment(
  id: string,
  patch: Partial<Experiment>
): Promise<Experiment> {
  const store = await getStore();
  return store.update<Experiment>("experiments", id, patch);
}

export async function listExperiments(status?: ExperimentStatus): Promise<Experiment[]> {
  const store = await getStore();
  return store.list<Experiment>("experiments", {
    ...(status ? { eq: { status } } : {}),
    order: [{ column: "created_at", ascending: false }],
    limit: 50,
  });
}

export async function getExperiment(id: string): Promise<Experiment | null> {
  const store = await getStore();
  return store.findOne<Experiment>("experiments", { eq: { id } });
}

/* ------------------------------------------------------------------- metrics */

export async function saveMetric(input: {
  experiment_id: string;
  window: MetricWindow;
  data_json: MetricData;
  source: MetricSource;
}): Promise<Metric> {
  const store = await getStore();
  return store.insert<Metric>("metrics", {
    id: crypto.randomUUID(),
    ...input,
    created_at: now(),
  });
}

export async function listMetrics(experimentId?: string): Promise<Metric[]> {
  const store = await getStore();
  return store.list<Metric>("metrics", {
    ...(experimentId ? { eq: { experiment_id: experimentId } } : {}),
    order: [{ column: "created_at", ascending: false }],
    limit: 50,
  });
}

export async function saveAccountSnapshot(
  snapshot: AccountSnapshot
): Promise<AccountSnapshot> {
  const store = await getStore();
  return store.insert<AccountSnapshot>("account_snapshots", {
    id: crypto.randomUUID(),
    ...snapshot,
    created_at: now(),
  });
}

export async function listAccountSnapshots(
  platform?: SocialPlatform
): Promise<AccountSnapshot[]> {
  const store = await getStore();
  return store.list<AccountSnapshot>("account_snapshots", {
    ...(platform ? { eq: { platform } } : {}),
    order: [{ column: "created_at", ascending: false }],
    limit: 50,
  });
}

/* ---------------------------------------------------------- creative metrics */

export interface CreativeMetric {
  id: string;
  creative_id: string;
  platform: SocialPlatform;
  window: MetricWindow;
  data_json: MetricData;
  source: MetricSource;
  post_id: string | null;
  post_url: string | null;
  created_at: string;
}

export async function saveCreativeMetric(input: {
  creative_id: string;
  platform: SocialPlatform;
  window: MetricWindow;
  data_json: MetricData;
  source: MetricSource;
  post_id?: string | null;
  post_url?: string | null;
}): Promise<CreativeMetric> {
  const store = await getStore();
  return store.insert<CreativeMetric>("creative_metrics", {
    id: crypto.randomUUID(),
    post_id: input.post_id ?? null,
    post_url: input.post_url ?? null,
    ...input,
    created_at: now(),
  });
}

export async function listCreativeMetrics(
  creativeId?: string
): Promise<CreativeMetric[]> {
  const store = await getStore();
  return store.list<CreativeMetric>("creative_metrics", {
    ...(creativeId ? { eq: { creative_id: creativeId } } : {}),
    order: [{ column: "created_at", ascending: false }],
    limit: 200,
  });
}

/* ------------------------------------------------------------------- lessons */

export async function saveLesson(input: {
  experiment_id: string | null;
  what_happened: string;
  why: string;
  change_next: string;
  label: EvidenceLabel;
  source_ids: string[];
}): Promise<Lesson> {
  const store = await getStore();
  return store.insert<Lesson>("lessons", {
    id: crypto.randomUUID(),
    ...input,
    created_at: now(),
  });
}

export async function listRecentLessons(limit = 10): Promise<Lesson[]> {
  const store = await getStore();
  return store.list<Lesson>("lessons", {
    order: [{ column: "created_at", ascending: false }],
    limit,
  });
}

/* -------------------------------------------------------------- angle scores */

export async function getTopAndBottomAngles(): Promise<{
  top: AngleScore[];
  bottom: AngleScore[];
}> {
  const store = await getStore();
  const rows = await store.list<AngleScore>("angle_scores", {});
  const sorted = [...rows].sort((a, b) => {
    const scoreA = a.wins - a.losses;
    const scoreB = b.wins - b.losses;
    return scoreB - scoreA;
  });
  return {
    top: sorted.slice(0, 5),
    bottom: sorted.slice(-3).reverse(),
  };
}

/** Sets an angle score outright (used to seed known-good angles). */
export async function setAngleScore(
  angleKey: string,
  wins: number,
  losses: number,
  promoted = false
): Promise<AngleScore> {
  const store = await getStore();
  return store.upsert<AngleScore>(
    "angle_scores",
    {
      angle_key: angleKey,
      wins,
      losses,
      promoted,
      updated_at: now(),
    },
    "angle_key"
  );
}

export async function upsertAngleScore(
  angleKey: string,
  won: boolean,
  promote = false
): Promise<AngleScore> {
  const store = await getStore();
  const existing = await store.findOne<AngleScore>("angle_scores", {
    eq: { angle_key: angleKey },
  });
  const nextWins = (existing?.wins ?? 0) + (won ? 1 : 0);
  const nextLosses = (existing?.losses ?? 0) + (won ? 0 : 1);
  const nextPromoted = Boolean(existing?.promoted) || promote;

  return store.upsert<AngleScore>(
    "angle_scores",
    {
      angle_key: angleKey,
      wins: nextWins,
      losses: nextLosses,
      promoted: nextPromoted,
      updated_at: now(),
    },
    "angle_key"
  );
}

/* ------------------------------------------------------------------ messages */

export async function postChatMessage(input: {
  run_id?: string | null;
  role: "user" | "assistant" | "system";
  content: string;
  card_type?: ChatMessage["card_type"];
  card_data?: Record<string, unknown> | null;
}): Promise<ChatMessage> {
  const store = await getStore();
  return store.insert<ChatMessage>("messages", {
    id: crypto.randomUUID(),
    run_id: input.run_id ?? null,
    role: input.role,
    content: input.content,
    card_type: input.card_type ?? null,
    card_data: input.card_data ?? null,
    created_at: now(),
  });
}

export async function listChatMessages(limit = 100): Promise<ChatMessage[]> {
  const store = await getStore();
  return store.list<ChatMessage>("messages", {
    order: [{ column: "created_at", ascending: true }],
    limit,
  });
}

export async function setRunStatus(runId: string, status: RunStatus): Promise<Run> {
  const patch: Partial<Run> = { status };
  if (status === "stopped" || status === "done" || status === "failed") {
    patch.finished_at = now();
  }
  return updateRun(runId, patch);
}

/* ----------------------------------------------------------------- campaigns */

export async function listCampaigns(limit = 50): Promise<Campaign[]> {
  const store = await getStore();
  return store.list<Campaign>("campaigns", {
    order: [{ column: "created_at", ascending: false }],
    limit,
  });
}

export async function getCampaign(id: string): Promise<Campaign | null> {
  const store = await getStore();
  return store.findOne<Campaign>("campaigns", { eq: { id } });
}

export async function createCampaign(input: {
  name: string;
  product_name: string;
  product_url?: string | null;
  offer?: string | null;
  price?: string | null;
  audience?: string | null;
  brand_voice?: string | null;
  goal?: string | null;
  notes?: string | null;
}): Promise<Campaign> {
  const store = await getStore();
  return store.insert<Campaign>("campaigns", {
    id: crypto.randomUUID(),
    name: input.name,
    product_name: input.product_name,
    product_url: input.product_url ?? null,
    offer: input.offer ?? null,
    price: input.price ?? null,
    audience: input.audience ?? null,
    brand_voice: input.brand_voice ?? null,
    goal: input.goal ?? null,
    notes: input.notes ?? null,
    created_at: now(),
    updated_at: now(),
  });
}

export async function updateCampaign(
  id: string,
  patch: Partial<Campaign>
): Promise<Campaign> {
  const store = await getStore();
  return store.update<Campaign>("campaigns", id, patch);
}

export async function deleteCampaign(id: string): Promise<void> {
  const store = await getStore();
  const assets = await store.list<Asset>("assets", { eq: { campaign_id: id } });
  for (const asset of assets) await store.remove("assets", asset.id);
  const creatives = await store.list<Creative>("creatives", {
    eq: { campaign_id: id },
  });
  for (const creative of creatives) await store.remove("creatives", creative.id);
  await store.remove("campaigns", id);
}

/* -------------------------------------------------------------------- assets */

export async function listAssets(campaignId?: string): Promise<Asset[]> {
  const store = await getStore();
  return store.list<Asset>("assets", {
    ...(campaignId ? { eq: { campaign_id: campaignId } } : {}),
    order: [{ column: "created_at", ascending: false }],
    limit: 100,
  });
}

export async function getAsset(id: string): Promise<Asset | null> {
  const store = await getStore();
  return store.findOne<Asset>("assets", { eq: { id } });
}

export async function createAsset(input: {
  /** Stable id; generated when omitted. Kept in sync with the storage key. */
  id?: string;
  campaign_id: string | null;
  kind: Asset["kind"];
  filename: string;
  mime_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  storage_path: string;
  public_url: string;
  provider: Asset["provider"];
}): Promise<Asset> {
  const store = await getStore();
  return store.insert<Asset>("assets", {
    id: input.id ?? crypto.randomUUID(),
    campaign_id: input.campaign_id,
    kind: input.kind,
    filename: input.filename,
    mime_type: input.mime_type,
    bytes: input.bytes,
    width: input.width,
    height: input.height,
    storage_path: input.storage_path,
    public_url: input.public_url,
    provider: input.provider,
    created_at: now(),
  });
}

export async function updateAsset(
  id: string,
  patch: Partial<Asset>
): Promise<Asset> {
  const store = await getStore();
  return store.update<Asset>("assets", id, patch);
}

export async function deleteAsset(id: string): Promise<void> {
  const store = await getStore();
  await store.remove("assets", id);
}

/* ----------------------------------------------------------------- creatives */

export async function listCreatives(
  campaignId?: string
): Promise<Creative[]> {
  const store = await getStore();
  return store.list<Creative>("creatives", {
    ...(campaignId ? { eq: { campaign_id: campaignId } } : {}),
    order: [{ column: "created_at", ascending: false }],
    limit: 200,
  });
}

export async function getCreative(id: string): Promise<Creative | null> {
  const store = await getStore();
  return store.findOne<Creative>("creatives", { eq: { id } });
}

export async function createCreative(input: {
  campaign_id: string;
  asset_id: string | null;
  platform: SocialPlatform;
  variant: number;
  payload: CreativePayload;
  status?: Creative["status"];
}): Promise<Creative> {
  const store = await getStore();
  return store.insert<Creative>("creatives", {
    id: crypto.randomUUID(),
    campaign_id: input.campaign_id,
    asset_id: input.asset_id,
    platform: input.platform,
    variant: input.variant,
    payload: input.payload,
    status: input.status ?? "draft",
    upload_job_id: null,
    post_url: null,
    published_at: null,
    created_at: now(),
    updated_at: now(),
  });
}

export async function updateCreative(
  id: string,
  patch: Partial<Creative>
): Promise<Creative> {
  const store = await getStore();
  return store.update<Creative>("creatives", id, patch);
}

export async function deleteCreative(id: string): Promise<void> {
  const store = await getStore();
  await store.remove("creatives", id);
}

/* ------------------------------------------------------------ publishing cfg */

export const DEFAULT_PUBLISHING_CONFIG: PublishingConfig = {
  app_url: null,
  default_platforms: ["instagram", "tiktok"],
  tiktok_privacy_level: null,
  tiktok_post_mode: "DIRECT_POST",
  youtube_privacy_status: "public",
  youtube_category_id: "22",
  youtube_tags: [],
  youtube_notify_subscribers: true,
  youtube_default_language: "en",
  youtube_playlist_id: null,
  utm_base_url: null,
};

export async function getPublishingConfig(): Promise<PublishingConfig> {
  const settings = await getSettings();
  return { ...DEFAULT_PUBLISHING_CONFIG, ...(settings.publishing_config ?? {}) };
}

/* ---------------------------------------------------- publishing app setup */

export async function getPublishingApp(
  platform: SocialPlatform
): Promise<PublishingApp | null> {
  const store = await getStore();
  return store.findOne<PublishingApp>("publishing_apps", { eq: { platform } });
}

export async function listPublishingApps(): Promise<PublishingApp[]> {
  const store = await getStore();
  return store.list<PublishingApp>("publishing_apps", {
    order: [{ column: "platform", ascending: true }],
  });
}

export async function savePublishingApp(input: {
  platform: SocialPlatform;
  client_id: string;
  client_secret: string;
}): Promise<PublishingApp> {
  const store = await getStore();
  return store.upsert<PublishingApp>(
    "publishing_apps",
    {
      id: crypto.randomUUID(),
      ...input,
      created_at: now(),
      updated_at: now(),
    },
    "platform"
  );
}

export async function deletePublishingApp(
  platform: SocialPlatform
): Promise<void> {
  const existing = await getPublishingApp(platform);
  if (!existing) return;
  const store = await getStore();
  await store.remove("publishing_apps", existing.id);
}

/* --------------------------------------------------- platform connections */

export type SavePlatformConnection = Omit<
  PlatformConnection,
  "id" | "created_at" | "updated_at"
>;

export async function getPlatformConnection(
  platform: SocialPlatform
): Promise<PlatformConnection | null> {
  const store = await getStore();
  return store.findOne<PlatformConnection>("platform_connections", {
    eq: { platform },
  });
}

export async function listPlatformConnections(): Promise<PlatformConnection[]> {
  const store = await getStore();
  return store.list<PlatformConnection>("platform_connections", {
    order: [{ column: "platform", ascending: true }],
  });
}

export async function savePlatformConnection(
  input: SavePlatformConnection
): Promise<PlatformConnection> {
  const store = await getStore();
  return store.upsert<PlatformConnection>(
    "platform_connections",
    {
      id: crypto.randomUUID(),
      ...input,
      created_at: now(),
      updated_at: now(),
    },
    "platform"
  );
}

export async function updatePlatformConnection(
  platform: SocialPlatform,
  patch: Partial<PlatformConnection>
): Promise<PlatformConnection> {
  const existing = await getPlatformConnection(platform);
  if (!existing) throw new Error(`No connection stored for ${platform}`);
  const store = await getStore();
  return store.update<PlatformConnection>(
    "platform_connections",
    existing.id,
    { ...patch, updated_at: now() }
  );
}

export async function deletePlatformConnection(
  platform: SocialPlatform
): Promise<void> {
  const existing = await getPlatformConnection(platform);
  if (!existing) return;
  const store = await getStore();
  await store.remove("platform_connections", existing.id);
}

/* -------------------------------------------------------- scheduled posts */

export async function createScheduledPost(input: {
  creative_id: string;
  platforms: SocialPlatform[];
  asset_id?: string | null;
  scheduled_for: string;
}): Promise<ScheduledPost> {
  const store = await getStore();
  return store.insert<ScheduledPost>("scheduled_posts", {
    id: crypto.randomUUID(),
    creative_id: input.creative_id,
    platforms: input.platforms,
    asset_id: input.asset_id ?? null,
    scheduled_for: input.scheduled_for,
    status: "pending",
    attempts: 0,
    last_error: null,
    result: null,
    created_at: now(),
    updated_at: now(),
  });
}

export async function getScheduledPost(
  id: string
): Promise<ScheduledPost | null> {
  const store = await getStore();
  return store.findOne<ScheduledPost>("scheduled_posts", { eq: { id } });
}

export async function updateScheduledPost(
  id: string,
  patch: Partial<ScheduledPost>
): Promise<ScheduledPost> {
  const store = await getStore();
  return store.update<ScheduledPost>("scheduled_posts", id, {
    ...patch,
    updated_at: now(),
  });
}

export async function listScheduledPosts(
  creativeId?: string
): Promise<ScheduledPost[]> {
  const store = await getStore();
  return store.list<ScheduledPost>("scheduled_posts", {
    ...(creativeId ? { eq: { creative_id: creativeId } } : {}),
    order: [{ column: "scheduled_for", ascending: true }],
    limit: 100,
  });
}

/** Pending posts whose scheduled time has arrived (oldest first). */
export async function listDueScheduledPosts(
  nowIso = now(),
  limit = 10
): Promise<ScheduledPost[]> {
  const store = await getStore();
  const rows = await store.list<ScheduledPost>("scheduled_posts", {
    eq: { status: "pending" },
    order: [{ column: "scheduled_for", ascending: true }],
    limit: 200,
  });
  return rows.filter((row) => row.scheduled_for <= nowIso).slice(0, limit);
}
