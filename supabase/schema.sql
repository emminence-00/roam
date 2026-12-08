-- Roam — Supabase (Postgres) Schema
-- Run this in your Supabase SQL Editor to initialize all tables.

create extension if not exists pgcrypto;

-- 1. Global / workspace settings
create table if not exists settings (
  id uuid primary key default gen_random_uuid(),
  niche text not null default 'indie coffee gear & home espresso rituals',
  brand_profile jsonb not null default '{
    "name": "BrewCraft",
    "audience": "home espresso enthusiasts who are tired of inconsistent shots",
    "voice": "direct, practical, curious, zero hype",
    "offer_url": "https://example.com/roam-demo",
    "platforms": ["instagram", "tiktok"]
  }'::jsonb,
  autonomy_level integer not null default 2 check (autonomy_level in (1, 2, 3)),
  daily_post_cap integer not null default 3 check (daily_post_cap >= 1 and daily_post_cap <= 20),
  daily_token_budget integer not null default 120000 check (daily_token_budget >= 1000),
  kill_switch boolean not null default false,
  model_config jsonb,
  updated_at timestamptz not null default now()
);

-- Model routing config (provider + per-role model ids). Added after v1.
alter table settings add column if not exists model_config jsonb;

-- Publishing config (platform defaults, TikTok privacy, YouTube privacy...).
alter table settings add column if not exists publishing_config jsonb;

-- 2. Agent runs
create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  goal text not null,
  status text not null default 'running' check (status in ('running', 'paused', 'stopped', 'done', 'failed')),
  tokens_used integer not null default 0,
  summary text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_runs_started_at on runs (started_at desc);
create index if not exists idx_runs_status on runs (status);

-- 3. Execution log per run step
create table if not exists run_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references runs(id) on delete cascade,
  tool text not null,
  input jsonb not null default '{}'::jsonb,
  output jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_run_steps_run_id on run_steps (run_id, created_at asc);

-- 4. External tool results (evidence registry)
create table if not exists tool_results (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 5. Demand signals discovered by scout
create table if not exists signals (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  type text not null check (type in ('question', 'unmet_need', 'overlooked')),
  label text not null check (label in ('measured', 'inferred', 'unknown')),
  source_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists idx_signals_created_at on signals (created_at desc);

-- 6. Viral creative patterns decomposed from trends
create table if not exists patterns (
  id uuid primary key default gen_random_uuid(),
  niche text not null,
  emotion text not null,
  mechanic text not null,
  format text not null,
  why_it_works text not null,
  source_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists idx_patterns_created_at on patterns (created_at desc);

-- 7. Growth experiments (drafts -> approval -> scheduled -> published -> measured)
create table if not exists experiments (
  id uuid primary key default gen_random_uuid(),
  signal_id uuid references signals(id) on delete set null,
  pattern_id uuid references patterns(id) on delete set null,
  variant text not null check (variant in ('exploit', 'explore_random', 'outside_category')),
  angle_key text,
  hypothesis text not null,
  draft_json jsonb not null default '{}'::jsonb,
  utm_url text,
  utm_clicks integer not null default 0,
  manual_sales integer not null default 0,
  status text not null default 'draft' check (
    status in ('draft', 'awaiting_approval', 'approved', 'scheduled', 'published', 'measured', 'rejected')
  ),
  upload_job_id text,
  scheduled_for timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_experiments_status on experiments (status, scheduled_for asc);
create index if not exists idx_experiments_created_at on experiments (created_at desc);

-- 8. Experiment performance metrics
create table if not exists metrics (
  id uuid primary key default gen_random_uuid(),
  experiment_id uuid not null references experiments(id) on delete cascade,
  "window" text not null check ("window" in ('24h', '72h', '7d')),
  data_json jsonb not null default '{}'::jsonb,
  source text not null check (source in ('platform', 'upload_post', 'manual', 'mocked')),
  created_at timestamptz not null default now()
);

create index if not exists idx_metrics_experiment_id on metrics (experiment_id, created_at desc);

-- 9. Memory lessons written by reflector
create table if not exists lessons (
  id uuid primary key default gen_random_uuid(),
  experiment_id uuid references experiments(id) on delete set null,
  what_happened text not null,
  why text not null,
  change_next text not null,
  label text not null check (label in ('measured', 'inferred', 'unknown')),
  source_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists idx_lessons_created_at on lessons (created_at desc);

-- 10. Multi-armed bandit / angle score tracking
create table if not exists angle_scores (
  angle_key text primary key,
  wins integer not null default 0,
  losses integer not null default 0,
  promoted boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 11. Chat thread messages (user, assistant, and proactive cron posts)
create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references runs(id) on delete set null,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  card_type text,
  card_data jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_created_at on messages (created_at asc);

-- Ensure at least one default settings row exists
insert into settings (niche)
select 'indie coffee gear & home espresso rituals'
where not exists (select 1 from settings);

-- 12. Campaigns, assets, creatives and their metrics
create table if not exists campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  product_name text not null,
  product_url text,
  offer text,
  price text,
  audience text,
  brand_voice text,
  goal text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists assets (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references campaigns(id) on delete cascade,
  kind text not null check (kind in ('image', 'video')),
  filename text not null,
  mime_type text not null,
  bytes bigint not null default 0,
  width integer,
  height integer,
  storage_path text not null,
  public_url text not null,
  provider text not null default 'local' check (provider in ('local', 'supabase', 'r2')),
  created_at timestamptz not null default now()
);

create index if not exists idx_assets_campaign_id on assets (campaign_id);

create table if not exists creatives (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  asset_id uuid references assets(id) on delete set null,
  platform text not null check (platform in ('instagram', 'tiktok', 'youtube')),
  variant integer not null default 1,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'approved', 'published', 'failed')),
  upload_job_id text,
  post_url text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_creatives_campaign_id on creatives (campaign_id);
create index if not exists idx_creatives_status on creatives (status);

create table if not exists creative_metrics (
  id uuid primary key default gen_random_uuid(),
  creative_id uuid not null references creatives(id) on delete cascade,
  platform text not null,
  "window" text not null,
  data_json jsonb not null default '{}'::jsonb,
  source text not null default 'platform',
  post_id text,
  post_url text,
  created_at timestamptz not null default now()
);

create index if not exists idx_creative_metrics_creative_id on creative_metrics (creative_id);

create table if not exists account_snapshots (
  id uuid primary key default gen_random_uuid(),
  platform text not null,
  followers integer,
  impressions integer,
  reach integer,
  profile_views integer,
  captured_at timestamptz not null default now(),
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_account_snapshots_platform on account_snapshots (platform, created_at desc);

-- 13. Self-hosted publishing: OAuth connections owned by Roam.
-- Tokens are encrypted with AES-256-GCM by the app before they reach this table.
create table if not exists platform_connections (
  id uuid primary key default gen_random_uuid(),
  platform text not null unique check (platform in ('instagram', 'tiktok', 'youtube')),
  account_id text not null,
  handle text,
  display_name text,
  avatar_url text,
  access_token text not null,
  refresh_token text,
  token_expires_at timestamptz,
  refresh_expires_at timestamptz,
  scopes text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_platform_connections_platform on platform_connections (platform);

-- 14. Roam's own scheduler. A row is a future publish the app owns.
create table if not exists scheduled_posts (
  id uuid primary key default gen_random_uuid(),
  creative_id uuid not null references creatives(id) on delete cascade,
  platforms text[] not null default '{}',
  asset_id uuid references assets(id) on delete set null,
  scheduled_for timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'published', 'failed')),
  attempts integer not null default 0,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_scheduled_posts_due on scheduled_posts (status, scheduled_for asc);
