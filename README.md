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
8. **Variant writer** (up to twice daily, based on autonomy level): reads the
   measured results, explores under-tested creative formats, and favors the
   best measured treatment once there is enough evidence. New ads arrive as
   drafts and wait for the same one approval.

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
*   **Rendering:** `sharp` composites product imagery and `ffmpeg` renders MP4
    reels with timed overlays; optional ElevenLabs TTS adds generated narration
*   **Jobs & Scheduling:** Inngest (durable, crash-safe cron)
*   **Social/Analytics:** Self-hosted backend (`lib/publishing/`) calling
    Instagram Graph, TikTok Content Posting and YouTube Data APIs directly,
    with encrypted OAuth tokens
*   **Trend intelligence:** Source-backed web research through Tavily when
    `TAVILY_API_KEY` is configured. Search results are evidence to inspect,
    not official platform trend rankings.

***

## Video Audio (Optional)

Rendered videos can include AI narration and timed sound effects through
ElevenLabs. Add these values to `.env.local` (or your deployment environment)
and restart the server:

```env
ELEVENLABS_API_KEY=...
ELEVENLABS_VOICE_ID=...
ELEVENLABS_MODEL_ID=eleven_multilingual_v2

# Optional licensed music bed (local file path on the server)
ROAM_MUSIC_BED_PATH=/absolute/path/to/licensed-music.mp3
```

When both the ElevenLabs API key and voice ID are configured, Roam synthesizes
the creative's explicit voiceover, scene voiceover lines, or script (in that
order). With the API key configured, each render can also generate up to three
short sound effects from storyboard cues; these provider requests may incur
usage charges. Uploaded video audio is mixed beneath the narration and effects.
If `ROAM_MUSIC_BED_PATH` points to a local, non-empty audio file, Roam loops and
mixes that file at a low level. Supply only music you own or are licensed to
use; Roam does not download tracks from music discovery.

The creative card reports the resulting audio mode (voiceover, source audio,
music, sound effects, combinations, or silent). Remotion uses the four-beat
storyboard, shot/action/edit directions, varied image framing, title reveals,
captions, and transitions. With local editing, it animates supplied footage or
stills; it does not invent actors, locations, or missing product demonstrations.
The linked Remotion template repositories are references; their source code is
not bundled or copied into Roam.

For Vercel, put a licensed music file inside `public/audio/` and set
`ROAM_MUSIC_BED_PATH` to its project-relative path, for example
`public/audio/licensed-bed.mp3`. The video route traces that directory into its
deployment bundle.

### Remotion rendering on Vercel

On Vercel, the video route renders in a Remotion Vercel Sandbox and stores the
result in Cloudflare R2. Add `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and
`R2_SECRET_ACCESS_KEY` to the Vercel project's Environment Variables for every
deployment environment you use. `R2_PUBLIC_BASE_URL` is optional; without it,
Roam serves assets through its own `/api/assets/file/...` route. The render
function is configured for a 300-second timeout, so the Vercel plan must allow
that duration. The Vercel Sandbox SDK uses Vercel OIDC authentication when it
runs in a deployment; do not add a static Vercel token to the app's environment.
Use Node.js 22.19 or newer for the Vercel runtime.

The local Remotion path still uses the local browser and FFmpeg. For commercial
cloud rendering, follow Remotion's licensing terms; `REMOTION_LICENSE_KEY` can
be set in the server environment when required.

## Models & Providers

Roam uses a single, provider-neutral layer (`lib/llm/`) to talk to four kinds
of models:

| Provider | Endpoint | Key | Notes |
| :--- | :--- | :--- | :--- |
| **Google Gemini** | `https://generativelanguage.googleapis.com/v1beta` | `GEMINI_API_KEY` | Text/JSON generation and image input. NVIDIA NIM is used as the automatic fallback when configured. |
| **NVIDIA NIM** | `https://integrate.api.nvidia.com/v1` | `NVIDIA_API_KEY` | OpenAI-compatible chat completions, JSON mode and vision. |
| **Anthropic** | `https://api.anthropic.com` | `ANTHROPIC_API_KEY` | Messages API. |
| **OpenAI-compatible** | `OPENAI_COMPATIBLE_BASE_URL` | `OPENAI_COMPATIBLE_API_KEY` | For vLLM, Ollama, LM Studio, etc. |

Roam uses three roles: **Copy** (writes the ads), **JSON** (strict JSON calls
for creative briefs) and **Vision** (reads your product media).

*Resolution Order:* Explicit `LLM_PROVIDER` / provider model environment
variables &rarr; saved `settings.model_config` &rarr; auto-detected defaults.
When Gemini is selected, configured NVIDIA models are the only automatic
fallbacks.

```env
# Google Gemini (primary)
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-4-hydrogen
LLM_PROVIDER=gemini

# NVIDIA NIM fallback
NVIDIA_API_KEY=nvapi-...
NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b

# Anthropic (alternative)
ANTHROPIC_API_KEY=sk-ant-...

# Provider choices: gemini | nvidia | anthropic | openai-compatible
```

`GET /api/models` shows the full catalog, effective configuration, and which
providers have keys. New NIM models can be added from the Settings dialog
without touching code.

***

## Environment Variables

Create `.env.local` in the project root (see `.env.example`):

```env
# Gemini primary with NVIDIA fallback
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-4-hydrogen
LLM_PROVIDER=gemini
NVIDIA_API_KEY=nvapi-...

# Self-hosted publishing (OAuth apps you own)
ROAM_TOKEN_SECRET=long-random-string
# Unified Login credentials: Meta App ID/secret and the login configuration ID.
META_APP_ID=...
META_APP_SECRET=...
INSTAGRAM_LOGIN_CONFIG_ID=...
# Optional Graph API version overrides (Unified Login defaults to v27.0).
INSTAGRAM_UNIFIED_GRAPH_VERSION=v27.0
# Legacy Instagram Login credentials (used only when no config ID is set).
INSTAGRAM_APP_ID=...
INSTAGRAM_APP_SECRET=...
# Optional unofficial Instagram login uploader (used when Bundle is not configured)
INSTAGRAM_PUBLISHER_USERNAME=...
INSTAGRAM_PUBLISHER_PASSWORD=...
# Optional persistent directory for its session cookies
# INSTAGRAM_PUBLISHER_COOKIE_DIR=/secure/persistent/path
# Verify token for Meta's webhook callback check (Settings -> Platforms shows the URL)
INSTAGRAM_WEBHOOK_VERIFY_TOKEN=...
# Optional Bundle Instagram publishing (takes precedence when configured)
BUNDLE_APIKEY=...
# Optional when the API key has access to multiple Bundle teams
# BUNDLE_TEAM_ID=...
TIKTOK_CLIENT_KEY=...
TIKTOK_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...

# Supabase (Postgres)
SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...

# Cloudflare R2 (assets and Vercel-rendered videos)
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_BUCKET=roam
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
# Optional public domain for R2 objects
# R2_PUBLIC_BASE_URL=https://cdn.example.com

# Optional Remotion cloud-rendering license
# REMOTION_LICENSE_KEY=...

# Inngest (cron for publisher, analyst and variant writer)
INNGEST_EVENT_KEY=your_inngest_event_key
INNGEST_SIGNING_KEY=signkey-prod-...

# Optional trend research (source-backed search, not an official trend feed)
TAVILY_API_KEY=tvly-...

# Optional app URL used for UTM tracking links
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Publishing credentials are optional until you want to post. Open
**Settings &rarr; Platforms** in the app for the step-by-step guide to getting
Instagram, TikTok and YouTube OAuth apps, or read
[`documentation/platform-setup.md`](documentation/platform-setup.md).
For Instagram Unified Login, register the exact redirect URI shown in Settings
&rarr; Platforms, including `/api/platforms/callback`, in the Meta configuration.

When `BUNDLE_APIKEY` is set on the server, Instagram connection and publishing
use Bundle's hosted account flow and API instead of Roam's Meta OAuth or
unofficial Instagram uploader. If the key can access more than one Bundle team,
also set `BUNDLE_TEAM_ID`; otherwise Roam selects the single available team.
The Bundle key stays server-side. Instagram publishing accepts Reels/videos and
images; Bundle's post status may remain processing briefly after Roam accepts it.
Bundle post analytics are not currently synced into Roam; Roam's Instagram
Insights still require its Meta OAuth connection.

If both `INSTAGRAM_PUBLISHER_USERNAME` and `INSTAGRAM_PUBLISHER_PASSWORD` are
set on the server, Bundle is not configured, and no Meta OAuth account is
connected, Instagram uploads use the version-pinned
[`instagram-publisher`](https://github.com/yuvraj108c/instagram-publisher)
package instead of Meta OAuth. Keep these values in server-side environment
secrets only; never put them in browser code or chat. The package uses
Instagram's unofficial login endpoints and stores session cookies in
`data/instagram-publisher/` by default (or `/tmp` on Vercel); set
`INSTAGRAM_PUBLISHER_COOKIE_DIR` to a private persistent directory if needed.
This method can trigger login challenges or account restrictions, and the
package has legacy dependencies with known npm audit advisories. Posts created
this way do not have Meta Graph media IDs, so Meta Insights cannot retrieve
their metrics. Unset both variables to return to the official Meta OAuth
publisher.

### Platform support

Roam supports official OAuth connections, publishing and analytics for
Instagram professional accounts, TikTok, and YouTube channels. Instagram can
use Bundle, Meta OAuth, or the optional unofficial username/password uploader;
Bundle is preferred when `BUNDLE_APIKEY` is configured. Threads, Facebook Pages,
Pinterest and other platforms are not implemented yet; each needs its own API
adapter, OAuth scopes and provider-side app permissions.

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

## Creative direction and learning

Roam now asks the creative model for distinct treatments instead of treating
all ads as the same caption template: direct-response, UGC-style concepts,
product demos, founder-story prompts, social proof (only when real evidence is
provided), educational explainers and source-backed trend remixes. Each video
concept includes production notes and a timed shot list. The reel renderer uses
that shot list for its beat timing and overlays; it does not yet synthesize new
camera footage or automatically source actors, locations or licensed music.

When a request asks for trends, Roam can search recent sources and attach the
source links to the creative. The daily autonomous variant job can do the same.
Trend research requires `TAVILY_API_KEY`. Without it, Roam explicitly avoids
claiming that an idea is currently trending. Trend search is not a substitute
for an official TikTok or Instagram trend ranking.

The learning loop now compares engagement, link-click and manually recorded
sales rates with a sample-size prior instead of choosing a platform by raw
like/comment totals. It explores creative formats before favoring the best
measured format, and creates a draft challenger rather than silently publishing
an experiment.

Autonomy levels are explicit: **1 / Assist** collects analytics but creates no
autonomous drafts; **2 / Collaborate** creates up to one challenger draft per
day; **3 / Proactive** creates up to two per day and uses trend research when
configured. Publishing always keeps the approval gate.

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


## Trend discovery and creative adaptation

The agent canvas includes **Find trending formats**. It searches recent, publicly indexed examples for Instagram Reels, TikTok, or YouTube Shorts in the current product niche. Each result includes its source URL and a short evidence summary. Selecting **Adapt this** sends the reference directly into the creative pipeline, preserving the selected URL in the creative brief and metadata.

Roam adapts the underlying hook, pacing, storytelling mechanic, shot language, and payoff into an original concept. It must not reuse another creator's footage, script, identity, watermark, or imply endorsement.

Trend results currently come from Tavily search (`TAVILY_API_KEY`) and are **not an official platform-wide trending feed or ranking**. Instagram and TikTok do not expose an unrestricted public endpoint for browsing every trending Reel/video. Native platform discovery, richer reference-video inspection, and visual frame-by-frame analysis require additional platform permissions or a compliant media-analysis provider.

## Music intelligence markets

Roam's YouTube Music discovery defaults to the global chart market (`ZZ`), not the server operator's location. The music settings panel allows a user to enter an ISO 3166-1 alpha-2 country code (for example `US`, `GB`, `JP`, or `PK`) to inspect a local chart market; `ZZ` returns global charts. This is YouTube Music chart metadata and search discovery, not a measure of Instagram/TikTok trending audio and not a music license. Roam must use the destination platform's authorized music catalog or other properly licensed audio when publishing.

Install the optional Python adapter with:

```bash
python3 -m pip install -r services/music/requirements.txt
```

No YouTube Music API key is required by this adapter. `ytmusicapi` is an unofficial client and may change if YouTube Music changes its service.


## Full creative production

Roam's canvas pipeline runs media inspection, optional source-backed trend and competitor research, concept generation, shot-level storyboards, platform-specific rendering, technical QA, creative review, and a human approval gate. See `documentation/creative-production-reality.md` for provider requirements and current limitations.

Optional billed image-to-video generation is disabled by default. Add `FAL_KEY` and set `ROAM_GENERATIVE_VIDEO_ENABLED=true` only when you intend to use it. Without that setting, Roam assembles supplied footage locally or uses motion graphics from supplied product images.

The optional fal/Kling image-to-video path is intentionally opt-in and currently generates one reusable product-motion hero clip per campaign run. It is not a substitute for filming people, locations or demonstrations that the product requires.
