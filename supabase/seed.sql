-- Roam — Demo Seed Data
-- Seeds one niche with realistic sample signals, patterns, baseline angle_scores,
-- and one published experiment ready for Demo Mode "fast-forward".

-- Ensure settings row
update settings
set
  niche = 'indie coffee gear & home espresso rituals',
  brand_profile = '{
    "name": "BrewCraft",
    "audience": "home espresso enthusiasts tired of sour or inconsistent morning shots",
    "voice": "direct, practical, curious, zero hype",
    "offer_url": "https://brewcraft.example/dial-in-guide",
    "platforms": ["instagram", "tiktok"]
  }'::jsonb,
  autonomy_level = 2,
  daily_post_cap = 3,
  daily_token_budget = 120000,
  kill_switch = false,
  updated_at = now();

-- Seed external tool_results so seeded signals/lessons pass evidence validation
with tr1 as (
  insert into tool_results (id, source, payload)
  values (
    '11111111-1111-4111-8111-111111111101',
    'reddit_search',
    '{"subreddit":"r/espresso","query":"sour shots dialing in","hits":[{"title":"Why do my light roast shots taste like battery acid every morning?","score":284,"num_comments":67},{"title":"Spent $400 on a grinder and still pulling sour shots","score":192,"num_comments":54}]}'::jsonb
  )
  on conflict (id) do nothing
  returning id
),
tr2 as (
  insert into tool_results (id, source, payload)
  values (
    '11111111-1111-4111-8111-111111111102',
    'reddit_search',
    '{"subreddit":"r/Coffee","query":"morning routine timing","hits":[{"title":"Does anyone else skip espresso on weekdays because cleanup takes 10 minutes?","score":412,"num_comments":118}]}'::jsonb
  )
  on conflict (id) do nothing
  returning id
),
tr3 as (
  insert into tool_results (id, source, payload)
  values (
    '11111111-1111-4111-8111-111111111103',
    'upload_post_hashtags',
    '{"niche":"home espresso","hashtags":["#espresso","#homebarista","#coffeetok","#dialedin"]}'::jsonb
  )
  on conflict (id) do nothing
  returning id
)
select 1;

-- Seed signals
insert into signals (id, text, type, label, source_ids)
values
  (
    '22222222-2222-4222-8222-222222222201',
    'Home baristas frequently ask why light-roast espresso shots taste sour even after upgrading their grinder.',
    'question',
    'measured',
    array['11111111-1111-4111-8111-111111111101']::uuid[]
  ),
  (
    '22222222-2222-4222-8222-222222222202',
    'Weekday commuters skip pulling espresso because puck prep and portafilter cleanup feel like a 10-minute chore.',
    'unmet_need',
    'measured',
    array['11111111-1111-4111-8111-111111111102']::uuid[]
  ),
  (
    '22222222-2222-4222-8222-222222222203',
    'Water temperature stability on entry-level machines is rarely visualised before buyers blame their beans.',
    'overlooked',
    'inferred',
    array['11111111-1111-4111-8111-111111111101']::uuid[]
  )
on conflict (id) do nothing;

-- Seed patterns (including one outside-category pattern for 20% explore)
insert into patterns (id, niche, emotion, mechanic, format, why_it_works, source_ids)
values
  (
    '33333333-3333-4333-8333-333333333301',
    'indie coffee gear & home espresso rituals',
    'relief + vindication',
    'Diagnose the hidden culprit in 3 seconds before showing the fix',
    'POV split-screen 15s reel',
    'Viewers feel immediate relief when told their expensive gear is fine and one tiny variable caused the failure.',
    array['11111111-1111-4111-8111-111111111101']::uuid[]
  ),
  (
    '33333333-3333-4333-8333-333333333302',
    'skincare & minimalist routines',
    'curiosity + speed envy',
    'Stop-watch timer overlay proving a 45-second routine',
    'Silent ASMR + bold on-screen step counter',
    'Borrowed from 60-second skincare shelfies: a visible timer turns an intimidating ritual into a frictionless habit.',
    array['11111111-1111-4111-8111-111111111103']::uuid[]
  )
on conflict (id) do nothing;

-- Seed angle_scores
insert into angle_scores (angle_key, wins, losses, promoted)
values
  ('diagnose_hidden_culprit', 3, 1, true),
  ('gear_vs_technique_myth', 2, 1, false),
  ('45s_stopwatch_ritual', 1, 0, false),
  ('aesthetic_cafe_broll', 0, 3, false)
on conflict (angle_key) do nothing;

-- Seed one published experiment ready for Demo Mode "fast-forward"
insert into experiments (
  id, signal_id, pattern_id, variant, angle_key, hypothesis, draft_json, utm_url, status, published_at
)
values (
  '44444444-4444-4444-8444-444444444401',
  '22222222-2222-4222-8222-222222222202',
  '33333333-3333-4333-8333-333333333302',
  'outside_category',
  '45s_stopwatch_ritual',
  'Applying the 45-second stopwatch format from minimalist skincare will beat our baseline hold rate on TikTok & Reels.',
  '{
    "hook": "Watch me pull and clean a full espresso shot in 45 seconds flat.",
    "caption": "You do not need a 10-minute ritual on a Tuesday morning. One bottomless prep trick cuts cleanup in half. Grab the 1-page dial-in sheet at the link.",
    "hashtags": ["#homebarista", "#espressotok", "#morningcoffee", "#coffeeritual"],
    "image_prompt": "Overhead clean morning kitchen counter, matte black espresso portafilter beside a small digital stopwatch showing 00:45, natural window light, editorial product photography",
    "platforms": ["instagram", "tiktok"]
  }'::jsonb,
  'https://brewcraft.example/dial-in-guide?utm_source=tiktok&utm_medium=organic&utm_campaign=45s_stopwatch_ritual&utm_content=exp_demo_1',
  'published',
  now() - interval '26 hours'
)
on conflict (id) do nothing;

-- Seed an initial welcome message
insert into messages (id, role, content, card_type, card_data)
select
  '55555555-5555-4555-8555-555555555501',
  'assistant',
  'Roam is ready for **indie coffee gear & home espresso rituals**. Ask anything, type `run scout now`, or use **Fast-forward demo** to simulate a 24h measurement → reflection → next-draft loop.',
  null,
  null
where not exists (select 1 from messages);
