-- Roam — in-app OAuth app setup
-- Lets the end user paste Instagram/TikTok/Google OAuth app credentials in
-- Settings → Platforms instead of editing .env.local. Client secrets are
-- AES-256-GCM encrypted by the app before they are written here.

create table if not exists publishing_apps (
  id uuid primary key default gen_random_uuid(),
  platform text not null unique check (platform in ('instagram', 'tiktok', 'youtube')),
  client_id text not null,
  client_secret text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_publishing_apps_platform on publishing_apps (platform);
