-- Roam — Seed Data
-- The canvas is the product: a person drops a product photo and the agent
-- does the rest. There is no seeded demo state any more, because there is no
-- demo mode. This file only sets the defaults the agent reads on first run.

update settings
set
  niche = 'indie coffee gear & home espresso rituals',
  brand_profile = '{
    "name": "BrewCraft",
    "audience": "home espresso enthusiasts tired of sour or inconsistent morning shots",
    "voice": "direct, practical, curious, zero hype",
    "offer_url": "https://brewcraft.example/dial-in-guide",
    "platforms": ["instagram", "tiktok", "youtube"]
  }'::jsonb,
  autonomy_level = 2,
  daily_post_cap = 3,
  daily_token_budget = 120000,
  kill_switch = false,
  updated_at = now()
where exists (select 1 from settings);
