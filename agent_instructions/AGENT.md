# Instructions for Future Coding Agents

Read this file alongside [`agent_instructions/design.md`](./design.md) before
modifying Roam.

## 0. What Roam is now

Roam is an AI ad agent with one surface: the canvas. A person drops a product
photo (or types what they are selling); the agent looks at the media, writes
platform-native copy, renders real ad images and stops at a single approval
gate. Background jobs keep the loop moving once ads are live.

The old chat-first product (12-step tool loop, scout/strategist/reflector
jobs, signals, patterns, experiments, lessons, angle scores, approval cards,
run logs, fast-forward demo) has been **removed**. Do not reintroduce it.

## 1. Non-negotiable architectural invariants

1. **One surface, one approval.**
    - The canvas (`components/roam/agent-canvas.tsx`) is the product.
    - There is no chat thread, no sidebar, no job switcher and no run log in
        the UI.
    - Nothing publishes without the user's explicit approval. The agent may
        do everything else on its own.

2. **The pipeline is one streamed job (`app/api/canvas/pipeline/route.ts`).**
    - Brief &rarr; vision &rarr; copy &rarr; render &rarr; approval gate.
    - It narrates itself through `lib/canvas/types.ts` events
        (`message`, `block`, `step`, `campaign`, `done`).
    - A step failure must not sink the batch: a render error is reported and
        the copy stays usable.

3. **One render path (`lib/creative/render.ts`).**
    - `renderCreativeAd()` is the only place that composites an ad image.
    - The asset id must be shared between storage and the `assets` row,
        otherwise the proxied public URL points at a row that does not exist.

4. **Publishing safety (`lib/creative/publisher.ts`, `lib/publishing/`).**
    - A publish MUST refuse any creative that is not `approved`.
    - Photos publish the rendered ad asset; videos publish the original
        footage. YouTube is video-only and requires a title, so photo
        creatives are rejected for YouTube.
    - OAuth tokens live in `platform_connections`, encrypted with
        `ROAM_TOKEN_SECRET`. They are server-only; never expose them (or the
        OAuth client secrets) in client bundles.
    - `lib/publishing/` is owned by a separate agent. Do not refactor it
        casually; check before editing.

5. **Strict JSON LLM outputs (`lib/llm/`).**
    - Any structured LLM call uses `generateStrictJson<T>()`, which parses
        JSON and retries once on an empty or unparseable body with thinking
        disabled and a larger token budget.
    - The LLM layer is provider-neutral: `lib/llm/types.ts` holds the message
        types, `lib/llm/catalog.ts` the model registry, `lib/llm/config.ts` the
        resolution order (`settings.model_config` &rarr; env vars &rarr;
        auto-detected defaults), and `lib/llm/providers/*` the adapters.
    - **Never call a provider SDK directly** from app code. Go through
        `lib/llm` so provider swaps and fallbacks keep working.

6. **Storage is pluggable (`lib/store/`).**
    - `getStore()` returns the Supabase store or the local JSON fallback.
    - `lib/db.ts` is the only module that talks to the store. Nothing else
        builds queries.

7. **UI & Design System (`agent_instructions/design.md`).**
    - Use CSS tokens (`bg-card`, `text-muted-foreground`, `shadow-pixel`),
        never hardcode hex values in React components.
    - Keep files small and single-purpose.

## 2. File map

*   `supabase/schema.sql` — Postgres DDL for the current schema
*   `supabase/migrations/` — ordered migrations; the legacy research tables
    are dropped by `20261209000200_drop_legacy_research_tables.sql`
*   `lib/types.ts` — shared TypeScript interfaces matching the DB schema
*   `lib/store/` — Supabase and local JSON backends behind one interface
*   `lib/db.ts` — typed queries and mutations (the only store caller)
*   `lib/llm/` — provider-neutral LLM layer (`types.ts`, `catalog.ts`,
    `config.ts`, `providers/`, `index.ts`)
*   `lib/creative/` — `engine.ts` (vision + copy), `render.ts` (ad images),
    `publisher.ts` (publishing + UTM), `agent.ts` (next variant from measured
    results)
*   `lib/assets/storage.ts` — file storage (R2 &rarr; Supabase Storage &rarr;
    local disk) and media probing
*   `lib/publishing/` — self-hosted OAuth + publishing backend (Instagram
    Graph, TikTok Content Posting, YouTube Data API)
*   `lib/canvas/types.ts` — canvas event and block types
*   `app/api/**` — route handlers (`/api/canvas/pipeline`, `/api/assets/*`,
    `/api/campaigns/*`, `/api/creatives/*`, `/api/platforms`,
    `/api/dashboard`, `/api/state`, `/api/settings`, `/api/models`,
    `/api/inngest`)
*   `components/roam/**` — `roam-app.tsx` (shell), `agent-canvas.tsx`
    (canvas), `dashboard.tsx` (results), `model-settings.tsx`,
    `platform-settings.tsx`
*   `documentation/architecture.md` — the full architecture write-up
*   `documentation/platform-setup.md` — TikTok / YouTube / Instagram setup
    guide (rendered in-app at `/documentation/platform-setup`)
