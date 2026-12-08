# Instructions for Future Coding Agents

Read this file alongside [`agent_instructions/design.md`](./design.md) before modifying Roam.

## 1. Non-negotiable architectural invariants

1. **Tool Registry decoupling (`lib/tools/`)**
   - Every tool implements `Tool { name, description, schema, run(input, ctx?) }` in `lib/tools/types.ts`.
   - Register new tools in `lib/tools/registry.ts` (`TOOLS` array).
   - **Never modify `lib/agent.ts` to add a new tool.**

2. **Pre-execution checks in `lib/agent.ts`**
   - Before executing *any* tool call inside the 12-step loop, `runAgent` MUST re-check:
     - `settings.kill_switch` (stop immediately if `true`)
     - `run.status` (`paused` or `stopped` stops execution immediately)
     - `dailyTokens >= settings.daily_token_budget`
     - `autonomy_level` rules
   - Every tool execution logs a row to `run_steps(run_id, tool, input, output)`.

3. **Evidence validator (`lib/validator.ts`)**
   - All signals and lessons pass through `validateEvidence({ claim, label, source_ids })`.
   - `"measured"` is only allowed if at least one UUID in `source_ids` exists in `tool_results` or `metrics`; otherwise it MUST downgrade to `"inferred"`.
   - Never surface `source === "mocked"` metrics without a visible `"mocked"` badge (`EvidenceBadge kind="mocked"`).

4. **Publishing safety & platform lock (`lib/tools/schedule-post.ts`, `lib/publishing/`)**
   - Platforms are strictly restricted to `["instagram", "tiktok"]` for experiments. Reject anything else via `validateAllowedPlatforms()`.
   - `schedule_post` MUST refuse any experiment whose `status` is not `"approved"` (or `"scheduled"`).
   - Every publish MUST include an idempotency key (`roam-exp-${experiment.id}`) and check `exp.upload_job_id` before uploading.
   - OAuth tokens live in `platform_connections`, encrypted with `ROAM_TOKEN_SECRET`. They are server-only; never expose them (or the OAuth client secrets) in client bundles.

5. **Strict JSON LLM outputs (`lib/llm/`)**
   - Any structured LLM call outside tool-calling uses `generateStrictJson<T>()`, which parses JSON and retries once on parse failure.
   - The LLM layer is provider-neutral: `lib/llm/types.ts` holds the message/tool types, `lib/llm/catalog.ts` the model registry, `lib/llm/config.ts` the resolution order (`settings.model_config` → env vars → auto-detected defaults), and `lib/llm/providers/*` the adapters.
   - **Never call a provider SDK directly** from `lib/agent.ts` or a tool. Go through `lib/llm` so provider swaps and fallbacks keep working.
   - Tool definitions are provider-neutral (`LlmToolDefinition`); `toLlmTools()` in `lib/tools/registry.ts` is the only place that converts them.

6. **UI & Design System (`agent_instructions/design.md`)**
   - App defaults to light theme (`Field Notes`) with violet (`--primary`) reserved for primary actions and agent activity; dark theme (`Nightshift`) must remain clean and verified.
   - Use CSS tokens (`bg-card`, `text-muted-foreground`, `shadow-pixel`), never hardcode hex values in React components.
   - Keep files small and single-purpose.

---

## 2. File map

- `supabase/schema.sql` — Postgres DDL for all 11 tables
- `supabase/seed.sql` — Sample niche, signals, patterns, angle scores, and demo experiment
- `lib/types.ts` — Shared TypeScript interfaces matching the DB schema
- `lib/supabase.ts` — Server-side Supabase client helper
- `lib/db.ts` — Typed queries and mutations
- `lib/validator.ts` — `validateEvidence()` and mocked tag helper
- `lib/llm/` — Provider-neutral LLM layer: `types.ts` (messages/tools), `catalog.ts` (model registry), `config.ts` (provider + model resolution), `providers/` (`anthropic.ts`, `nvidia.ts`, `openai-compatible.ts`), `index.ts` (`generateStrictJson()`, `callAgentModel()`, `analyzeImage()`)
- `lib/assets/preview.ts` — Draft preview card builder (SVG) + PNG rasterizer used by the vision reviewer
- `lib/publishing/` — self-hosted OAuth + publishing backend (Instagram Graph, TikTok Content Posting, YouTube Data API) + platform validator
- `lib/tools/*` — Modular `Tool` implementations + `registry.ts`
- `lib/agent.ts` — `runAgent(goal, jobName)` 12-step loop + memory context assembly
- `inngest/client.ts`, `inngest/jobs.ts` — 5 scheduled/event-driven jobs (`scout`, `strategist`, `publisher`, `analyst`, `reflector`)
- `app/api/**` — Route handlers (`/api/inngest`, `/api/state`, `/api/chat`, `/api/runs/[id]/control`, `/api/settings`, `/api/models`, `/api/experiments/[id]`, `/api/demo/fast-forward`, `/api/assets/preview`)
- `components/roam/**` — Chat-first UI components (`roam-app.tsx`, `sidebar.tsx`, `run-log-panel.tsx`, `approval-card.tsx`, `lesson-card.tsx`, `evidence-badge.tsx`, `tool-call-row.tsx`)
