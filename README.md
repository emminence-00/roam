# Roam

An autonomous AI growth agent for **Instagram** and **TikTok** with a chat-first UI.

Roam runs its own growth loop on a schedule—scouting audience demand, decomposing viral mechanics, drafting experiments, waiting for your approval before publishing, measuring outcomes at `+24h / +72h / +7d`, and rewriting its strategy based on what actually happened.

---

## How Roam works

1. **Scout (`0 */6 * * *`)** — Searches demand signals using 2+ tools (`reddit_search`, `hashtag_suggestions`), validates evidence, and decomposes 3 viral creative patterns (`{emotion, mechanic, format, why_it_works}`).
2. **Strategist (`0 9 * * *`)** — Reads memory (last 10 lessons, top 5 & bottom 3 `angle_scores`, recent signals & patterns) and drafts up to `daily_post_cap` experiments: ~80% **exploit** (best angles) and ~20% **explore** (`explore_random` + `outside_category`). Posts interactive Approval Cards in chat.
3. **Publisher (`*/10 * * * *`)** — Publishes **only approved** experiments that are due (`instagram` and `tiktok` only, with idempotency keys), plus any Studio creatives whose scheduled time has arrived. Roam talks to the platform APIs directly.
4. **Analyst (`0 */3 * * *`)** — Pulls `+24h / +72h / +7d` post analytics straight from Instagram, TikTok and YouTube, combines UTM clicks and manual sales, and saves `metrics` with `source: "platform"`.
5. **Reflector (after Analyst)** — Compares each measured result to baseline, writes a structured lesson (`what_happened`, `why`, `change_next`), updates `angle_scores`, and promotes explore angles that beat baseline.

---

## Stack

- **Framework:** Next.js (App Router) + TypeScript + Tailwind CSS v4
- **Database:** Supabase (Postgres)
- **Storage:** Cloudflare R2 (S3-compatible) for uploaded product photos & footage
- **LLM & Tool Use:** Multi-provider layer — NVIDIA NIM (default), Anthropic, or any OpenAI-compatible endpoint — with strict JSON + single parse-failure retry
- **Vision:** NVIDIA NIM vision-language models score draft creatives (`review_creative`)
- **Scheduling & Durable Jobs:** Inngest
- **Social Publishing & Analytics:** Self-hosted backend (`lib/publishing/`) — OAuth connections Roam owns, direct Instagram Graph / TikTok Content Posting / YouTube Data API calls, encrypted tokens, and an in-database scheduler

---

## Models & providers

Roam talks to three providers through one provider-neutral layer (`lib/llm/`):

| Provider | Endpoint | Key | Notes |
|----------|----------|-----|-------|
| **NVIDIA NIM** (default) | `https://integrate.api.nvidia.com/v1` | `NVIDIA_API_KEY` | OpenAI-compatible chat completions, tool calling, JSON mode, vision |
| **Anthropic** | `https://api.anthropic.com` | `ANTHROPIC_API_KEY` | Messages API with tool use |
| **OpenAI-compatible** | `OPENAI_COMPATIBLE_BASE_URL` | `OPENAI_COMPATIBLE_API_KEY` | vLLM, Ollama, LM Studio, … |

Three roles can point at different models:

- **Agent model** — drives the 12-step tool-use loop (needs tool calling).
- **JSON model** — strict-JSON calls such as `decompose_trend` (retry once on parse failure).
- **Vision model** — reviews draft visuals in `review_creative`.

Resolution order: `settings.model_config` (what you pick in **Settings → Models**) → environment variables → auto-detected defaults for whichever provider has a key.

```env
# NVIDIA NIM (default)
NVIDIA_API_KEY=nvapi-...
NVIDIA_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
NVIDIA_VISION_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b

# Anthropic (alternative)
ANTHROPIC_API_KEY=sk-ant-...

# Force a provider (nvidia | anthropic | openai-compatible)
LLM_PROVIDER=nvidia
```

`GET /api/models` returns the full catalog, the effective configuration, and which providers have credentials — never key material. Custom model ids can be typed straight into the Settings dialog, so a new NIM model works without a code change.

---

## Environment variables

Create `.env.local` in the project root (see `.env.example`):

```env
# LLM provider (NVIDIA NIM by default, Anthropic or OpenAI-compatible also work)
NVIDIA_API_KEY=nvapi-...
# ANTHROPIC_API_KEY=sk-ant-...

# Self-hosted publishing (OAuth apps you own)
ROAM_TOKEN_SECRET=long-random-string
INSTAGRAM_APP_ID=...
INSTAGRAM_APP_SECRET=...
TIKTOK_CLIENT_KEY=...
TIKTOK_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...

# Supabase (Postgres)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=eyJ...

# Cloudflare R2 (uploaded photos & footage)
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_BUCKET=roam
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...

# Inngest (cron + durable multi-step jobs)
INNGEST_EVENT_KEY=your_inngest_event_key
INNGEST_SIGNING_KEY=signkey-prod-...

# Optional app URL for UTM links & preview assets
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

---

## Quick start

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Initialize Supabase database**

   Run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor.  
   Already have a database? Run the files in [`supabase/migrations/`](./supabase/migrations) in order. The latest, `20261208000300_add_platform_connections.sql`, adds the self-hosted publishing tables and the `platform` metric source.  
   Optionally run [`supabase/seed.sql`](./supabase/seed.sql) to seed the demo niche (`indie coffee gear & home espresso rituals`), sample signals, patterns, and a ready-to-measure experiment.

3. **Start the app**

   ```bash
   npm run dev
   ```

4. **Start Inngest Dev Server (for local cron & event testing)**

   ```bash
   npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
   ```

Open [http://localhost:3000](http://localhost:3000).

---

## Using Roam

### Chat commands
Type naturally or use `/` in the composer:
- `"run scout now"` — Run demand discovery & trend decomposition immediately
- `"run strategist now"` — Draft experiments citing recent lessons
- `"run publisher now"` — Publish approved due experiments
- `"run analyst now"` / `"run reflector now"` — Pull analytics and write lessons
- `"focus on <niche>"` — Switch Roam's active niche
- `"why did you pick this"` — Ask Roam to explain its signal, pattern, and lesson evidence
- `"pause"` / `"resume"` / `"stop"` — Control active runs

### Human-in-the-loop safety
- **Approval Cards:** Every proposed post appears in chat with **Approve and schedule**, **Edit**, and **Reject** (`A` / `E` / `R` shortcuts). Nothing publishes without approval.
- **Run controls:** **Pause run** and **Stop run** stay visible in the top bar while a run is active.
- **Global kill switch:** Immediately stops active runs and blocks all scheduled background jobs.
- **Evidence badges:** Insights and lessons are labeled `measured`, `inferred`, `unknown`, or `mocked`. `measured` claims without valid `tool_results` or `metrics` UUIDs are automatically downgraded to `inferred`.

### Demo Mode
Click **Fast-forward demo** in the top bar (or `⌘K` → `fast-forward demo`) to seed sample data, record a `+24h` **`mocked`** metric, run **Reflector** to write a new lesson, and trigger **Strategist** to draft the next post citing that exact lesson.
