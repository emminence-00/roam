Build "Roam": an autonomous AI growth agent for Instagram and TikTok with a chat-first UI. It must run on its own via scheduled jobs, not only when the user clicks.

Stack: Next.js (App Router) + Tailwind, Supabase (Postgres), Anthropic API with tool use, Inngest for cron + durable multi-step jobs (if the platform has its own scheduled jobs, use those instead). Keep files small. Strict JSON for all structured LLM output, retry once on parse failure.

1. DATABASE (Supabase)
settings(niche, brand_profile, autonomy_level default 2, daily_post_cap, daily_token_budget)
runs(id, job, goal, status[running|paused|stopped|done|failed], started_at)
run_steps(id, run_id, tool, input, output, created_at)  -- this is the log
tool_results(id, source, payload, created_at)  -- every external result gets an id
signals(id, text, type[question|unmet_need|overlooked], label[measured|inferred|unknown], source_ids, created_at)
patterns(id, niche, emotion, mechanic, format, why_it_works, source_ids)
experiments(id, signal_id, pattern_id, variant[exploit|explore_random|outside_category], hypothesis, draft_json, utm_url, status[draft|awaiting_approval|approved|scheduled|published|measured|rejected], upload_job_id, scheduled_for)
metrics(id, experiment_id, window[24h|72h|7d], data_json, source[platform|manual|mocked])
lessons(id, experiment_id, what_happened, why, change_next, label, source_ids)
angle_scores(angle_key, wins, losses)

2. AGENT CORE (lib/agent.ts)
runAgent(goal, jobName): create a run row. Loop max 12 steps: call the LLM with the system prompt, memory context, and the tool list. If it returns a tool call: BEFORE executing, check run.status (stop if paused/stopped), check budgets, check autonomy rules, then execute, store the result in tool_results, log a run_steps row. Stop when the model calls finish(summary). Post the summary into the chat.
Context assembly: settings, last 10 lessons, top 5 and bottom 3 angle_scores, recent signals, recent patterns.

3. TOOL REGISTRY (lib/tools/)
Interface Tool { name, description, schema, run(input) }. The agent picks tools. Adding a tool must not change agent.ts.
Tools: reddit_search, hashtag_suggestions (Roam's own model), decompose_trend (LLM: emotion, mechanic, format, why_it_works), generate_image, create_draft, request_approval, schedule_post (self-hosted platform APIs, platforms only ["instagram","tiktok"], reject others, idempotency key, encrypted OAuth tokens server-side), get_analytics (platform APIs), read_memory, write_lesson, finish.

4. EVIDENCE VALIDATOR
Every insight and lesson is {claim, label, source_ids}. Before saving, validate: "measured" requires source_ids that exist in tool_results or metrics; otherwise downgrade to "inferred". Never show a mocked metric without a visible "mocked" tag.

5. CRON JOBS (each calls runAgent with a goal)
- scout, every 6h: find new demand signals for the niche from 2+ tools, then decompose 3 viral patterns. Save signals and patterns.
- strategist, daily: read memory; pick up to daily_post_cap experiments. 80% exploit the best angle_scores; 20% explore (one random-angle, one outside_category using a pattern from a different niche). Each draft: hook, caption, hashtags, image prompt, UTM link. It must state which lesson it used and what it changed because of it. Set status awaiting_approval and post an approval card in chat.
- publisher, every 10 min: publish approved experiments that are due. Never publish unapproved ones.
- analyst, every 3h: for published experiments at +24h/+72h/+7d, pull analytics, add UTM clicks and manual sales, save metrics.
- reflector, after analyst: compare each result to the baseline, write a lesson (what happened, why, change next, with label), update angle_scores, promote an explore angle that beat baseline.

6. CHAT UI
ChatGPT-style, light theme, purple accents for agent activity. Sidebar: campaigns and runs. The user can: ask anything, say "run scout now", "pause", "stop", "why did you pick this", "focus on X". Cron jobs post proactive messages. Approval cards with Approve / Reject / Edit. Run log viewer from run_steps. Pause/Resume/Stop buttons. A global kill switch.

7. DEMO MODE
A "fast-forward" button: runs analyst + reflector immediately on seeded metrics with source "mocked", then triggers strategist so it cites the new lesson. Seed one niche with sample signals.

Build order: DB → agent core + tool registry → tools → validator → cron jobs → chat UI → control + logs → demo mode. Don't add features beyond this list. README with env vars