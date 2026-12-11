Build "Roam": an AI ad agent that turns a product photo into real organic ads
for Instagram, TikTok and YouTube, publishes them after one approval, and
then keeps improving from the measured results. It must run on its own via
scheduled jobs, not only when the user clicks.

The product surface is deliberately tiny: one canvas and one results view. No
chat thread, no sidebar, no job switcher, no demo mode. The person supplies a
product photo and a sentence of intent; the agent does everything else.

Stack: Next.js (App Router) + Tailwind, Supabase (Postgres) with a local
fallback, Cloudflare R2 for media, a multi-provider LLM layer (NVIDIA NIM by
default) with vision, `sharp` for ad rendering, Inngest for cron + durable
jobs. Keep files small. Strict JSON for all structured LLM output, retry once
on an empty or unparseable body.

1. DATABASE (Supabase)
settings(id, niche, brand_profile, autonomy_level default 2, daily_post_cap, daily_token_budget, kill_switch, model_config, publishing_config, created_at, updated_at)
campaigns(id, product_name, brief, offer_url, brand_json, status, created_at, updated_at)
assets(id, campaign_id, kind[image|video], filename, mime_type, bytes, width, height, duration, storage_path, public_url, provider, created_at)
creatives(id, campaign_id, asset_id, platform[instagram|tiktok|youtube], variant, status[draft|approved|scheduled|published|failed], payload jsonb, upload_job_id, post_url, published_at, scheduled_for, created_at, updated_at)
creative_metrics(id, creative_id, platform, window[24h|72h|7d], data_json, source[platform|upload_post|manual|mocked], post_id, post_url, created_at)
account_snapshots(id, platform, data_json, created_at)
platform_connections(id, platform, account_id, account_name, access_token_enc, refresh_token_enc, expires_at, scopes, created_at, updated_at)
publishing_apps(id, platform, client_id, client_secret_enc, redirect_uri, scopes, created_at, updated_at)
scheduled_posts(id, creative_id, platform, scheduled_for, status, post_id, post_url, error, created_at, updated_at)
runs(id, job, goal, status[running|paused|stopped|done|failed], started_at, finished_at)
run_steps(id, run_id, tool, input, output, created_at)
tool_results(id, source, payload, created_at)

2. THE PIPELINE (app/api/canvas/pipeline/route.ts)
One SSE stream that runs the job and narrates it:
- Read the brief: create the campaign from the instruction.
- Look at the media: send the uploaded image (or extracted video frames) to
  the vision model. Report what it sees, the angles worth testing and the
  risks.
- Write the ads: platform-native hooks, captions, hashtags, scripts and
  YouTube titles. Two variants per platform. One `creatives` row each.
- Render the ad image: composite the product photo with hook, CTA and
  branding into a real 9:16 / 1:1 / 16:9 PNG and store it as an asset.
- Publish: stays pending until the user approves. That is the only wait.
Events: message, block, step, campaign, done.

3. PLATFORM CHOICE IS THE AGENT'S JOB
Photos go to Instagram and TikTok. Footage also goes to YouTube, because
YouTube only accepts video. The user does not pick platforms.

4. ONE APPROVAL GATE
Nothing publishes without an explicit approval. The canvas offers a single
"Approve & publish all" action that approves the batch and publishes it. The
publish API must refuse a creative that is not `approved`.

5. LEARNING LOOP
The analyst pulls live numbers from the platform APIs into `creative_metrics`
per window (24h / 72h / 7d). The variant writer reads those numbers, finds
the weak spot (the hook that did not land, the caption that got no comments)
and writes a new variant that tries to beat it. The new creative is a draft
and waits for the same one approval.

6. CRON JOBS
- publisher, every 10 min: publish creatives whose schedule is due.
- analyst, every 3h: for published creatives that have aged into a new window,
  pull analytics and save metrics.
- variant, daily: write the next variant from measured performance.
Every job checks the kill switch first.

7. UI
Two views only. Agent: a canvas with a drop zone, a step trail, what the
agent saw, and one card per ad (rendered image, hook, caption, hashtags,
inline editing, re-render, download PNG). Results: live posts, views, likes,
comments, engagement rate, a per-platform breakdown and the top ads. A
settings dialog holds model routing and platform setup. A global kill switch
sits in the header.

8. PLATFORM SETUP
Instagram, TikTok and YouTube OAuth apps are configured by the user. The app
ships a guide (documentation/platform-setup.md, rendered in-app at
/documentation/platform-setup) plus a status panel that says exactly what is
missing for each platform.

Build order: DB → store abstraction → LLM layer → creative engine → renderer
→ pipeline → canvas → publish → dashboard → background jobs. Don't add
features beyond this list. README with env vars.
