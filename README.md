# Roam: Your Autonomous AI Growth Agent

Roam is designed to handle your Instagram and TikTok growth loop autonomously. It’s not just a script; it’s a proactive growth partner that scouts audience demand, breaks down viral mechanics, drafts experiments, waits for your final approval before publishing, measures outcomes (+24h, +72h, +7d), and then rewrites its strategy based on real-world results.

***

## How Roam Works

1. **Scout** (Runs every 6 hours): Searches demand signals (Reddit, hashtag suggestions), validates evidence, and decomposes 3 core viral creative patterns (emotion, mechanic, format, why it works).
2. **Strategist** (Runs daily at 9 AM): Reads your memory (last 10 lessons, top/bottom angle scores, recent signals) and drafts experiments (80% exploitation, 20% exploration). It posts interactive Approval Cards for your sign-off.
3. **Publisher** (Runs every 10 hours): Publishes **only approved** experiments for Instagram and TikTok, plus any Studio creatives ready for scheduling.
4. **Analyst** (Runs every 3 hours): Pulls analytics straight from Instagram, TikTok, and YouTube (including UTM clicks and manual sales), and records structured metrics.
5. **Reflector** (After Analyst): Compares results to the baseline, writes a structured lesson (what happened, why, change next), updates angle scores, and promotes successful exploration angles.

***

## Tech Stack

*   **Framework:** Next.js (App Router) + TypeScript + Tailwind CSS v4
*   **Database:** Supabase (Postgres)
*   **Storage:** Cloudflare R2 (S3 compatible) for uploaded photos and footage
*   **LLM & Tooling:** Multi-provider layer (NVIDIA NIM default, Anthropic, or OpenAI-compatible) with strict JSON mode and single parse-failure retry.
*   **Vision:** NVIDIA NIM vision-language models score draft creatives.
*   **Jobs & Scheduling:** Inngest (for durable, crash-safe workflows and cron)
*   **Social/Analytics:** Self-hosted backend (via `lib/publishing/`) handling direct Instagram Graph / TikTok Content Posting / YouTube Data API calls, using encrypted tokens.

***

## Models & Providers

Roam uses a single, provider-neutral layer (`lib/llm/`) to talk to three types of models:

| Provider | Endpoint | Key | Notes |
| :--- | :--- | :--- | :--- |
| **NVIDIA NIM** (Default) | `https://integrate.api.nvidia.com/v1` | `NVIDIA_API_KEY` | OpenAI-compatible for chat completions, tool calling, JSON mode, and vision. |
| **Anthropic** | `https://api.anthropic.com` | `ANTHROPIC_API_KEY` | Messages API with tool use. |
| **OpenAI-compatible** | `OPENAI_COMPATIBLE_BASE_URL` | `OPENAI_COMPATIBLE_API_KEY` | For vLLM, Ollama, LM Studio, etc. |

Roam uses three roles: **Agent** (drives the tool-use loop), **JSON** (strict JSON calls like `decompose_trend`), and **Vision** (reviews visuals).

*Resolution Order:* `settings.model_config` (from Settings) &rarr; environment variables &rarr; auto-detected defaults.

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

`GET /api/models` shows the full catalog, effective configuration, and which providers have keys. New NIM models can be added via the Settings UI without code changes.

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

***

## Quick Start

1. **Install dependencies**: `npm install`
2. **Initialize Supabase**: Run `supabase/schema.sql` in the Supabase SQL Editor. Migrations (`supabase/migrations/`) must be run in order, starting with `20261208000100_add_model_config.sql`. Seed the demo niche (`indie coffee gear & home espresso rituals`) using `supabase/seed.sql`.
3. **Start the app**: `npm run dev`
4. **Start Inngest Dev Server**: `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`

Open [http://localhost:3000](http://localhost:3000).

***

## Using Roam

### Chat Commands
Type naturally or use `/` in the composer:
* `"run scout now"` — Run demand discovery & trend decomposition immediately.
* `"run strategist now"` — Draft experiments citing recent lessons.
* `"run publisher now"` — Publish approved due experiments.
* `"run analyst now"` / `"run reflector now"` — Pull analytics and write lessons.
* `"focus on <niche>"` — Switch Roam's active niche.
* `"why did you pick this"` — Ask Roam to explain its signal, pattern, and lesson evidence.
* `"pause"` / `"resume"` / `"stop"` — Control active runs.

### Safety and Control
*   **Approval Cards:** Every proposed post requires explicit **Approve and schedule**, **Edit**, or **Reject** via the chat interface. Nothing publishes without approval.
*   **Run Controls:** **Pause run** and **Stop run** are always visible in the top bar during active runs.
*   **Global Kill Switch:** Immediately stops all active and scheduled background jobs.
*   **Evidence Badges:** Insights are labeled `measured`, `inferred`, `unknown`, or `mocked`. Unverified claims are downgraded automatically.

### Demo Mode
Use **Fast-forward demo** in the top bar (or `⌘K` → `fast-forward demo`) to seed sample data, record a `+24h` **`mocked`** metric, run **Reflector** to write a new lesson, and trigger **Strategist** to draft the next post.

**Demo Assets:** Visual assets, including `home_ss.png`, are located in `assets/home_ss.png`.