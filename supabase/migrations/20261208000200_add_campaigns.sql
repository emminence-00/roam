-- Roam — campaigns, assets and generated creatives (product ad engine)
-- Run in the Supabase SQL Editor (or via `supabase db push`).

alter table settings add column if not exists publishing_config jsonb;

-- 1. Campaigns: one product Roam writes organic ads for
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

-- 2. Uploaded media (product photos, raw footage)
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

-- 3. Generated creatives (one platform, one variant)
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

-- 4. Per-creative metrics pulled from the social provider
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

-- 5. Account-level snapshots (followers, impressions) per platform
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
