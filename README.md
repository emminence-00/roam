# Roam: Your AI Ad Agent

 ![Home Screen Mockup](assets/home_ss.png)

Roam turns a photo of your product into organic ads for Instagram, TikTok and
YouTube. You drop the product in, it looks at the media, writes platform-native
copy, renders the finished ad image, and posts it once you say yes. Then it
pulls the real numbers back and writes the next variant based on what actually
performed.

There is no dashboard to babysit and no job queue to configure. The canvas is
the product.

***

## How Roam Works

**In the canvas (you drive):**

1. **Drop a product photo.** Roam picks the channels itself: photos go to
   Instagram and TikTok, footage also goes to YouTube because YouTube only
   accepts video.
2. **Roam looks at the media.** A vision model reads the actual photo and
   reports what it can see, plus the angles the shot supports.
3. **Roam writes the ads.** Platform-native hooks, captions, scripts,
   hashtags and YouTube titles, two variants per channel.
4. **Roam renders the images.** Your product photo is composited with the
   hook, CTA and branding into a real 9:16, 1:1 or 16:9 ad.
5. **You approve once.** One click publishes the whole batch. Nothing goes
   live without that single approval.

**In the background (Roam drives):**

6. **Publisher** (every 10 minutes): posts creatives that were scheduled.
7. **Analyst** (every 3 hours): pulls live views, likes, comments and shares
   from the platform APIs and stores them per window (24h / 72h / 7d).
8. **Variant writer** (daily): reads the measured results, finds the weak
   spot, and writes a new variant that tries to beat it. The new ad arrives
   as a draft and waits for the same one approval.

***

## Tech Stack

*   **Framework:** Next.js (App Router) + TypeScript + Tailwind CSS v4
*   **Database:** Supabase (Postgres), with a local JSON fallback so the app
    still runs when Supabase is unreachable
*   **Storage:** Cloudflare R2 (S3 compatible) for uploaded photos, footage and
    rendered ad images
*   **LLM:** Multi-provider layer (NVIDIA NIM default, Anthropic, or
    OpenAI-compatible) with strict JSON mode and a parse-failure retry
*   **Vision:** NVIDIA NIM vision-language models read the uploaded media
*   **Rendering:** `sharp` composites the product photo with generated text
    into a real ad image
*   **Jobs & Scheduling:** Inngest (durable, crash-safe cron)
*   **Social/Analytics:** Self-hosted backend (`lib/publishing/`) calling
    Instagram Graph, TikTok Content Posting and YouTube Data APIs directly,
    with encrypted OAuth tokens

***

## Models & Providers

Roam uses a single, provider-neutral layer (`lib/llm/`) to talk to three kinds
of models:

| Provider | Endpoint | Key | Notes |
| :--- | :--- | :--- | :--- |
| **NVIDIA NIM** (Default) | `https://integrate.api.nvidia.com/v1` | `NVIDIA_API_KEY` | OpenAI-compatible chat completions, JSON mode and vision. |
| **Anthropic** | `https://api.anthropic.com` | `ANTHROPIC_API_KEY` | Messages API. |
| **OpenAI-compatible** | `OPENAI_COMPATIBLE_BASE_URL` | `OPENAI_COMPATIBLE_API_KEY` | For vLLM, Ollama, LM Studio, etc. |

Roam uses three roles: **Copy** (writes the ads), **JSON** (strict JSON calls
for creative briefs) and **Vision** (reads your product media).

*Resolution Order:* `settings.model_config` (from Settings) &rarr; environment
variables &rarr; auto-detected defaults.

```env
# NVIDIA NIM (default)
NVIDIA_API_KEY=nvapi-...
NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
NVIDIA_VISION_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b

# Anthropic (alternative)
ANTHROPIC_API_KEY=sk-ant-...

# Provider selection (nvidia | anthropic | openai-compatible)
LLM_PROVIDER=nvidia
```

`GET /api/models` shows the full catalog, effective configuration, and which
providers have keys. New NIM models can be added from the Settings dialog
without touching code.

***

## Environment Variables

Create `.env.local` in the project root (see `.env.example`):

```env
# LLM provider (NVIDIA NIM by default)
NVIDIA_API_KEY=nvapi-...

# Self-hosted publishing (OAuth apps you own)
ROAM_TOKEN_SECRET=long-random-string
INSTAGRAM_APP_ID=...
INSTAGRAM_APP_SECRET=...
# Verify token for Meta's webhook callback check (Settings -> Platforms shows the URL)
INSTAGRAM_WEBHOOK_VERIFY_TOKEN=...
TIKTOK_CLIENT_KEY=...
TIKTOK_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...

# Supabase (Postgres)
SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...

# Cloudflare R2 (uploaded photos & footage)
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_BUCKET=roam
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...

# Inngest (cron for publisher, analyst and variant writer)
INNGEST_EVENT_KEY=your_inngest_event_key
INNGEST_SIGNING_KEY=signkey-prod-...

# Optional app URL used for UTM tracking links
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Publishing credentials are optional until you want to post. Open
**Settings &rarr; Platforms** in the app for the step-by-step guide to getting
TikTok and YouTube OAuth apps, or read
[`documentation/platform-setup.md`](documentation/platform-setup.md).

***

## Quick Start

1. **Install dependencies**: `npm install`
2. **Initialize Supabase**: Run `supabase/schema.sql` in the Supabase SQL
    Editor. Migrations (`supabase/migrations/`) must be run in order, starting
    with `20261208000100_add_model_config.sql`.
3. **Prepare Remotion's browser** (once): `npm run remotion:browser`
4. **Start the app**: `npm run dev` (the Remotion composition bundle is built
    automatically before the dev server starts).
5. **Start Inngest Dev Server**: `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`

Open [http://localhost:3000](http://localhost:3000), drop a product photo and
press **Run agent**.

***

## Using Roam

### The canvas

*   Drop a photo or type what you are selling. Either one starts the agent.
*   The step trail shows what Roam is doing, and **What Roam saw** shows what
    the vision model actually read in your media.
*   Every ad appears as a card with its rendered image, the hook, the caption
    and the hashtags. Edit the hook or caption inline, re-render in 9:16 or
    1:1, download the PNG, or create a scripted, animated 9:16 reel and
    download the MP4.
*   **Approve & publish all** publishes the whole batch in one click.
*   Keep typing to refine the same product, or press **New product** to start
    over with something else.

### Results

The Results view shows what is actually live: views, likes, comments,
engagement rate, a per-platform breakdown and the top performing ads. Every
number comes from the platform API. Nothing is mocked.

### Safety and control

*   **One approval gate.** Nothing publishes without your explicit approval.
*   **Daily post cap.** Roam stops publishing once the cap is reached.
*   **Global kill switch.** Stops every background job immediately.
*   **Tokens budget.** Daily token spend is tracked and capped.

***

## Project Layout

```
app/
  api/canvas/pipeline    SSE stream that runs the agent end to end
  api/creatives          Creative CRUD, render, publish and analytics
  api/assets             Upload, preview and file serving
  api/platforms          Connection status and OAuth callbacks
components/roam/         Agent canvas, results dashboard, settings panels
lib/
  creative/              Vision + copy engine, ad renderer, publisher
  llm/                   Provider-neutral model layer
  publishing/            Instagram / TikTok / YouTube OAuth and posting
  store/                 Supabase and local JSON backends
  canvas/                Canvas event types
inngest/                 Publisher, analyst and variant-writer jobs
```
