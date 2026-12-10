# Roam Architecture Documentation

## System Overview

Roam is an AI ad agent with one surface: the canvas. A person drops a product
photo (or types what they are selling), the agent looks at the media, writes
platform-native copy, renders real ad images and stops at a single approval
gate. Background jobs keep the loop moving once ads are live.

The layers are thin and each one owns exactly one job.

### 1. Persistence (`supabase/schema.sql`, `lib/store/`, `lib/db.ts`)

*   **Two backends, one interface.** `lib/store/` exposes `getStore()`, which
    returns either the Supabase store or the local JSON store
    (`data/roam-db.json`). Supabase is preferred; the local file is the
    fallback so the app still runs with no database. `getStoreInfo()` reports
    which one is live and the UI shows it.
*   **Product domain.** `campaigns` (one product) &rarr; `assets` (uploaded
    photos/footage and rendered ad images) &rarr; `creatives` (one ad for one
    platform, with its hook, caption, hashtags, script and rendered asset)
    &rarr; `creative_metrics` (measured `24h` / `72h` / `7d` windows).
*   **Control plane.** `settings` holds the brand profile, caps, the global
    kill switch, `model_config` (provider + model routing) and
    `publishing_config`.
*   **Publishing.** `platform_connections` stores one encrypted OAuth
    connection per platform (`instagram | tiktok | youtube`), `publishing_apps`
    stores the OAuth client credentials, and `scheduled_posts` is Roam's own
    scheduler.
*   **Operational.** `runs`, `run_steps` and `tool_results` record what the
    agent did, so a run can be inspected after the fact.
*   `lib/db.ts` is the only place that touches the store. Nothing else builds
    queries.

### 2. The agent pipeline (`app/api/canvas/pipeline/route.ts`)

A single server-sent-event stream that runs the whole job and narrates it:

1. **Read the brief** — creates the `campaign` from the instruction.
2. **Look at the media** — `analyzeAsset()` sends the uploaded image (or
    extracted video frames) to the vision model and returns what it can see
    plus the angles worth testing.
3. **Write the ads** — `generateCreatives()` writes platform-native hooks,
    captions, hashtags, scripts and YouTube titles, and persists one
    `creatives` row per platform and variant.
4. **Render the ad image** — `renderCreativeAd()` composites the product photo
    with the hook, CTA and branding using `sharp`, stores the PNG as an
    `assets` row and points the creative at it.
5. **Publish** — stays `pending` until the user approves. That is the only
    place the agent waits for a human.

The stream emits `message`, `block`, `step`, `campaign` and `done` events
(`lib/canvas/types.ts`), so the UI can show the work as it happens instead of
after it finishes.

### 3. Creative engine (`lib/creative/`)

*   `engine.ts` — `analyzeAsset()` (vision + visual mood/style suggestion) and
    `generateCreatives()` (framework-driven copy: PAS, AIDA, BAB, FAB, SLAY).
*   `guard.ts` — outbound safety gate (`scanOutboundContent`,
    `assertOutboundSafe`) blocking leaked secrets/paths and flagging AI
    self-disclosure before publishing.
*   `render.ts` — `renderAdImage()` and `renderCreativeAd()`, the shared
    render path used by the canvas, the render API and the background jobs.
    Formats: story `1080x1920`, portrait `1080x1350` (4:5), feed `1080x1080`,
    landscape `1280x720`; styles: `editorial`, `swiss`, `noir`, `bold`.
*   `publisher.ts` — `publishCreative()` runs outbound guard + platform
    validation, publishes the rendered ad asset for photos and the original
    footage for video, with UTM-tagged links; `publishDueScheduledPosts()` is
    what the cron job calls.
*   `scoring.ts` — `buildAttributionReport()` scores live creatives and
    frameworks (`measured` / `inferred` / `unknown`).
*   `agent.ts` — `generateNextVariant()`: the learning loop. It reads the
    measured numbers and attribution report, finds the weak spot and writes a
    challenger variant using an untested framework, which arrives as a draft
    and waits for the same one approval.

### 4. LLM layer (`lib/llm/`)

*   Provider-neutral: `types.ts` (messages), `catalog.ts` (model registry with
    capability flags), `config.ts` (resolves provider and the copy / JSON /
    vision models from `settings.model_config` &rarr; env vars &rarr; defaults).
*   Adapters: `providers/nvidia.ts` (OpenAI-compatible NIM API),
    `providers/anthropic.ts` (Messages API),
    `providers/openai-compatible.ts` (any OpenAI-compatible endpoint).
*   `index.ts` exposes `generateStrictJson()` (retries once on an empty or
    unparseable body, with thinking disabled and a larger token budget) and
    `analyzeImage()` (vision review), with optional fallback models on
    provider errors.

### 5. Publishing backend (`lib/publishing/`)

Self-hosted OAuth and posting for Instagram Graph, TikTok Content Posting and
the YouTube Data API. Tokens are AES-256-GCM encrypted with `ROAM_TOKEN_SECRET`
before insert and are never exposed to the client.

The public app URL used for OAuth redirects is resolved per request, in this
order: the URL saved in Settings → Platforms, the request origin, then
`NEXT_PUBLIC_APP_URL` / `APP_URL` / `VERCEL_PROJECT_PRODUCTION_URL`. A saved
`localhost` URL is ignored on a public host, and Vercel's per-deployment
`VERCEL_URL` is only a last resort. This prevents a redirect URI saved during
local development from leaking into a deployed app, where the provider answers
"URL not found". The settings panel also warns when the configured URL does not
match the origin the browser is on and shows the exact callback URL to
register.

### 6. Autonomous jobs (`inngest/jobs.ts`, `app/api/inngest/route.ts`)

*   `publisherJob` — `*/10 * * * *`: publishes creatives whose schedule is due.
*   `analystJob` — `0 */3 * * *`: pulls live numbers for published creatives
    that have aged into a new window and stores them.
*   `variantJob` — `30 9 * * *`: writes the next variant from measured
    performance.

Every job checks `settings.kill_switch` before doing anything.

### 7. API surface (`app/api/`)

*   `POST /api/canvas/pipeline` — the SSE agent run.
*   `POST /api/assets/upload`, `GET /api/assets/file/[id]` — upload and serve
    media (R2, Supabase Storage or local disk).
*   `GET/POST /api/campaigns`, `GET /api/campaigns/[id]` — the product domain.
*   `GET/POST /api/creatives`, `PATCH/GET /api/creatives/[id]` — edit, approve
    and inspect ads.
*   `POST /api/creatives/[id]/render` — re-render in another format.
*   `POST /api/creatives/[id]/publish` — publish one approved ad.
*   `POST /api/creatives/[id]/analytics` — pull live numbers.
*   `GET /api/platforms` — connection status and per-platform setup steps.
*   `GET /api/dashboard` — real aggregates for the Results view.
*   `GET /api/state` — settings, store info and daily token spend.
*   `PATCH /api/settings` — caps, model routing, publishing config, kill switch.
*   `GET /api/models` — model catalog and credential status (no key material).
*   `POST /api/brand/extract` — drafts a Brand Brain from a public website.
*   `POST /api/agent/plan` — plans an organic posting cadence across products
    and pillars (also the agent-facing planning entry point).
*   `GET/POST/PUT /api/inngest` — Inngest webhook handler.
*   `GET /documentation/platform-setup` — the platform setup guide, in-app.

### 8. UI (`components/roam/`)

*   `roam-app.tsx` — the shell: two views (`Agent`, `Results`), a settings
    dialog and the kill switch. No sidebar, no chat thread, no run log.
*   `agent-canvas.tsx` — drop a photo, watch the agent work, edit the copy
    inline, approve the whole batch in one click.
*   `dashboard.tsx` — the Results view: live posts, views, engagement and the
    per-platform breakdown.
*   `model-settings.tsx`, `platform-settings.tsx` — the two settings panels.
*   `brand-brain.tsx` — persistent account context (positioning, voice,
    pillars, guardrails, CTA).
*   `content-plan.tsx` — the Easel-style cadence planner; using an idea only
    prefills the composer, so the normal approval gate still applies.

### 9. Brand Brain, preflight score and planning

Three additions that make the agent feel like one account operator instead of
a one-shot ad generator:

*   **Brand Brain** (`lib/creative/brand.ts`, `components/roam/brand-brain.tsx`).
    `settings.brand_profile` holds positioning, audience, voice, content
    pillars, preferred hashtags, banned words and a default CTA. The pipeline
    injects a compact brief into every copy prompt, and
    `POST /api/brand/extract` drafts the profile from a public URL.
*   **Preflight score** (`lib/creative/preflight.ts`). Five deterministic
    levers (hook, specificity, urgency, brand fit, conversion) produce a 1-10
    score, a letter grade and named fixes. It is computed after sanitizing the
    copy at generation time and again whenever the user edits a hook or
    caption, so the badge always describes the copy that would publish. It is
    a preflight check, not a prediction of platform reach.
*   **Content plan** (`app/api/agent/plan/route.ts`,
    `components/roam/content-plan.tsx`). The planner rotates across products
    and brand pillars, mixing reels, carousels, singles and stories. It returns
    slots only; turning a slot into an ad still runs the normal pipeline and
    stops at the single approval gate. A deterministic fallback plan is used
    when the model call fails, so planning never hard-fails.
