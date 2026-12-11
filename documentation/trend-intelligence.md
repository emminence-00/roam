# Roam Trend Intelligence

Roam's trend research is a discovery and creative-analysis layer, not a claim to have a complete feed of Instagram Reels, TikTok, or YouTube Shorts.

## How it works

1. For the selected platform, Roam runs three recent web searches: platform-specific discovery, recent niche formats, and high-performing examples with creative/performance breakdowns.
2. Results are deduplicated by URL. The `sourceCount` field records how many of those three queries surfaced the same URL.
3. Each reference receives a **research priority** score from 0-100. It combines search relevance (42%), recency (30%), repeat discovery across queries (20%), and whether the indexed text explicitly mentions performance metrics (8%). This score ranks references for inspection; it is not a view count, virality prediction, or platform ranking.
4. Roam extracts only performance figures explicitly mentioned in the indexed title/summary. It does not treat those as live-verified metrics.
5. The configured LLM analyzes the title and indexed summary for hook, format, story, pacing, visual approach, editing, audio, payoff, and a reusable principle. It is instructed to mark details as unobservable when the source does not support them.
6. The breakdown and source references are passed into creative generation and saved on the resulting creative as `trend_context`.

## Configuration

Set `TAVILY_API_KEY` to enable discovery. The creative breakdown uses the LLM provider already configured in Roam. No new environment variables are required.

## Important limitations

- Public search indexes are incomplete and cannot represent every trending post.
- Instagram Insights is for connected professional-account media; it is not a universal competitor analytics feed.
- A single snapshot cannot calculate view velocity. Roam needs repeated observations of the same public post to calculate velocity reliably.
- Search summaries cannot verify exact audio, cuts, transitions, or frame-level visual details. Those require accessible video inspection or a platform-approved data source.
- High view counts do not prove which creative element caused the result. Treat breakdowns as evidence-led hypotheses to test, not causal conclusions.
