# Roam Architecture Documentation

## System Overview

Roam is organized into four thin layers:

1. **Persistence (`supabase/schema.sql`, `lib/db.ts`)**
   - `settings`: Active niche, brand profile JSON, `autonomy_level` (default `2`), `daily_post_cap`, `daily_token_budget`, `kill_switch`.
   - `runs` & `run_steps`: Every agent invocation creates a `runs` row (`running | paused | stopped | done | failed`) and logs each tool call to `run_steps`.
   - `tool_results`: Immutable store for external tool payloads (`reddit_search`, `hashtag_suggestions`, `generate_image`, `platform_publish`, `platform_analytics`).
   - `platform_connections`: One encrypted OAuth connection per platform (`instagram | tiktok | youtube`). Access/refresh tokens are AES-256-GCM encrypted with `ROAM_TOKEN_SECRET` before insert.
   - `scheduled_posts`: Roam's own scheduler for Studio creatives (`pending | running | published | failed`).
   - `signals` & `patterns`: Demand signals (`question | unmet_need | overlooked`) and decomposed trend patterns (`niche`, `emotion`, `mechanic`, `format`, `why_it_works`).
   - `experiments` & `metrics`: Creative experiments (`exploit | explore_random | outside_category`), approval status lifecycle, UTM tracking, and `+24h / +72h / +7d` metrics (`platform | manual | mocked`).
   - `lessons` & `angle_scores`: Reflector memory loop tracking wins/losses and promoted explore angles.
   - `messages`: Persistent chat thread including proactive cron messages, Approval Cards, Lesson Cards, and error notices.

2. **Agent Core (`lib/agent.ts`)**
   - `runAgent(goal, jobName)` assembles context (`settings`, last 10 `lessons`, top 5 + bottom 3 `angle_scores`, recent `signals`, recent `patterns`).
   - Runs up to 12 LLM tool-use steps, enforcing `run.status`, `kill_switch`, daily token budget, and autonomy rules before every tool execution.
   - Posts the `finish(summary)` output to `messages`.

3. **LLM Layer (`lib/llm/`)**
   - Provider-neutral: `types.ts` (messages, tool calls, turns), `catalog.ts` (model registry with capability flags), `config.ts` (resolves provider + agent/JSON/vision models from `settings.model_config` → env vars → auto-detected defaults).
   - Adapters: `providers/nvidia.ts` (OpenAI-compatible NIM API), `providers/anthropic.ts` (Messages API), `providers/openai-compatible.ts` (any OpenAI-compatible endpoint).
   - `index.ts` exposes `callAgentModel()`, `generateStrictJson()` (1 retry on parse failure) and `analyzeImage()` (vision review), with optional fallback models on provider errors.

4. **Autonomous Jobs (`inngest/jobs.ts` & `app/api/inngest/route.ts`)**
   - `scoutJob`: `0 */6 * * *` (and `roam/scout.trigger`)
   - `strategistJob`: `0 9 * * *` (and `roam/strategist.trigger`)
   - `publisherJob`: `*/10 * * * *` (and `roam/publisher.trigger`)
   - `analystJob`: `0 */3 * * *` (and `roam/analyst.trigger`) — emits `roam/analyst.completed`
   - `reflectorJob`: triggered by `roam/analyst.completed` (and `roam/reflector.trigger`)

5. **API Surface (`app/api/`)**
   - `GET /api/state` — Hydrates chat UI, runs, experiments, signals, patterns, lessons, angle scores, and metrics.
   - `POST /api/chat` — Handles natural commands (`run scout now`, `pause`, `stop`, `focus on ...`) and general Q&A (`why did you pick this`).
   - `GET / POST /api/runs/[id]/control` — Inspect `run_steps` or pause/resume/stop a run.
   - `PATCH /api/experiments/[id]` — Approve, reject, restore (Undo), or edit an experiment draft.
   - `PATCH /api/settings` — Update niche, caps, autonomy level, model routing (`model_config`), or toggle the global kill switch.
   - `GET /api/models` — Model catalog, effective provider/model configuration, and per-provider credential status (no key material).
   - `POST /api/demo/fast-forward` — Seeds niche + experiment if missing, writes `mocked` 24h metrics, runs `reflector`, and triggers `strategist`.
   - `GET / POST / PUT /api/inngest` — Inngest webhook handler.
