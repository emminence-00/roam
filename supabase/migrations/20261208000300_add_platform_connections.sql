-- Roam — self-hosted publishing backend
-- Replaces the Upload-Post SaaS dependency with OAuth connections Roam owns,
-- plus a scheduler that lives in Postgres. Run in the Supabase SQL Editor
-- (or via `supabase db push`).

-- 1. Metrics can now come straight from the platform APIs.
alter table metrics drop constraint if exists metrics_source_check;
alter table metrics
  add constraint metrics_source_check
  check (source in ('platform', 'upload_post', 'manual', 'mocked'));

alter table creative_metrics alter column source set default 'platform';

-- Allow Cloudflare R2 as an asset provider (the app already supports it).
alter table assets drop constraint if exists assets_provider_check;
alter table assets
  add constraint assets_provider_check
  check (provider in ('local', 'supabase', 'r2'));

-- 2. OAuth connections. Tokens are AES-256-GCM encrypted by the app before
--    they reach this table, so the columns hold ciphertext, not raw tokens.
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

-- 3. Roam's own scheduler. A row is a future publish the app owns.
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
