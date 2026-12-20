import { generateStrictJson } from "@/lib/llm";

export interface TrendMetricEvidence {
  views?: string;
  likes?: string;
  comments?: string;
  shares?: string;
  raw: string[];
}

export interface TrendBreakdown {
  hook: string;
  format: string;
  story: string;
  pacing: string;
  visualApproach: string;
  editing: string;
  audio: string;
  payoff: string;
  reusablePrinciple: string;
  confidence: "high" | "medium" | "low";
  evidence: string;
}

export interface TrendSignal {
  title: string;
  url: string;
  summary: string;
  publishedAt: string | null;
  relevance: number;
  priorityScore: number;
  priorityReasons: string[];
  sourceCount: number;
  metricEvidence: TrendMetricEvidence;
  breakdown: TrendBreakdown | null;
}

export interface TrendResearchResult {
  query: string;
  researchedAt: string;
  provider: "tavily" | "unavailable";
  platform: string;
  niche: string;
  signals: TrendSignal[];
  note: string;
  limitations: string[];
}

type TavilyResult = {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
  published_date?: string | null;
};

function buildQueries(niche: string, platform: string, focus?: string): string[] {
  const subject = [niche, focus].filter(Boolean).join(" ");
  const platformLabel = platform === "instagram"
    ? "Instagram Reels"
    : platform === "tiktok"
      ? "TikTok videos"
      : "YouTube Shorts";

  const platformDiscovery = platform === "tiktok"
    ? "TikTok Creative Center trending hashtags songs creators videos"
    : platform === "instagram"
      ? "Instagram Reels trending audio formats creators public examples"
      : "YouTube Shorts trending popular videos creator formats public examples";

  return [
    `${platformDiscovery} ${subject}`,
    `recent ${platformLabel} trends ${subject} viral video formats hooks creator examples`,
    `${platformLabel} high performing ${subject} videos views engagement creative breakdown editing storytelling`,
  ];
}

function safeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && !/(^localhost$|\.local$|\.internal$)/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

function parseMetricEvidence(text: string): TrendMetricEvidence {
  const raw = text.match(/\b[\d,.]+\s?(?:[KMB])?\s?(?:views?|likes?|comments?|shares?)\b/gi) ?? [];
  const pick = (kind: string) => raw.find((entry) => new RegExp(`\\b${kind}s?\\b`, "i").test(entry));
  return {
    views: pick("view"),
    likes: pick("like"),
    comments: pick("comment"),
    shares: pick("share"),
    raw: [...new Set(raw)].slice(0, 8),
  };
}

function recencyScore(publishedAt: string | null, now: number): number {
  if (!publishedAt) return 0.25;
  const time = new Date(publishedAt).getTime();
  if (!Number.isFinite(time)) return 0.25;
  const ageDays = Math.max(0, (now - time) / 86_400_000);
  if (ageDays <= 2) return 1;
  if (ageDays <= 7) return 0.85;
  if (ageDays <= 14) return 0.65;
  if (ageDays <= 30) return 0.4;
  return 0.15;
}

function makeBreakdownFallback(): TrendBreakdown {
  return {
    hook: "Not reliably extractable from the indexed source.",
    format: "Reference format needs manual/video-level inspection.",
    story: "Not enough source detail to map the narrative.",
    pacing: "Not observable from search metadata.",
    visualApproach: "Not observable from search metadata.",
    editing: "Not observable from search metadata.",
    audio: "Audio or song cannot be verified from this source.",
    payoff: "Not enough source detail to identify the payoff.",
    reusablePrinciple: "Use the link as a research lead; do not assume its creative mechanics.",
    confidence: "low",
    evidence: "No reliable creative breakdown was produced.",
  };
}

async function breakDownSignals(
  signals: TrendSignal[],
  platform: string,
): Promise<TrendSignal[]> {
  if (!signals.length) return signals;
  try {
    const result = await generateStrictJson<{ analyses: Array<{ url: string } & TrendBreakdown> }>({
      system: [
        "You are a rigorous short-form video creative analyst.",
        "Analyze only the evidence included in each source title and indexed summary.",
        "Do not pretend you watched a Reel, TikTok, or Short. Do not invent view counts, audio names, editing techniques, shots, or causal explanations.",
        "If the source does not reveal a detail, say it is not observable from the indexed source and lower confidence.",
        "Separate observed evidence from your interpretation. Explain reusable creative principles, not exact copying instructions.",
      ].join(" "),
      userPrompt: [
        `Platform: ${platform}`,
        "For each reference return: url, hook, format, story, pacing, visualApproach, editing, audio, payoff, reusablePrinciple, confidence (high|medium|low), evidence.",
        "Keep each field concise. Audio must say not observable unless the source explicitly names or describes it.",
        JSON.stringify(signals.map(({ title, url, summary, publishedAt, metricEvidence }) => ({ title, url, summary, publishedAt, metricEvidence }))),
        "Return {\"analyses\":[...]} with one analysis per input URL.",
      ].join("\n\n"),
      maxTokens: 2600,
    });
    const byUrl = new Map((result.data.analyses ?? []).map((item) => [item.url, item]));
    return signals.map((signal) => {
      const analysis = byUrl.get(signal.url);
      if (!analysis) return { ...signal, breakdown: makeBreakdownFallback() };
      const text = (value: unknown, fallback: string) =>
        typeof value === "string" && value.trim() ? value.trim().slice(0, 500) : fallback;
      const confidence = ["high", "medium", "low"].includes(analysis.confidence)
        ? analysis.confidence
        : "low";
      return {
        ...signal,
        breakdown: {
          hook: text(analysis.hook, "Not observable from indexed source."),
          format: text(analysis.format, "Not observable from indexed source."),
          story: text(analysis.story, "Not observable from indexed source."),
          pacing: text(analysis.pacing, "Not observable from indexed source."),
          visualApproach: text(analysis.visualApproach, "Not observable from indexed source."),
          editing: text(analysis.editing, "Not observable from indexed source."),
          audio: text(analysis.audio, "Audio is not verifiable from this source."),
          payoff: text(analysis.payoff, "Not observable from indexed source."),
          reusablePrinciple: text(analysis.reusablePrinciple, "Use as a research lead, not a template."),
          confidence,
          evidence: text(analysis.evidence, "Based on indexed title and summary only."),
        },
      };
    });
  } catch {
    return signals.map((signal) => ({ ...signal, breakdown: makeBreakdownFallback() }));
  }
}

/**
 * Multi-query trend research. The priority score ranks which references are
 * worth inspecting; it is NOT a prediction of virality or a platform ranking.
 * Indexed public pages are not equivalent to platform-native Reels analytics.
 */
export async function researchTrendSignals(
  niche: string,
  platform: string,
  focus?: string,
  options: { fast?: boolean } = {}
): Promise<TrendResearchResult> {
  // Fast mode (the default for interactive runs) uses two targeted searches
  // and skips the extra LLM breakdown pass; the ranked sources still ground
  // the creative brief.
  const fast = options.fast ?? process.env.ROAM_FAST_RESEARCH !== "false";
  const queries = buildQueries(niche, platform, focus).slice(0, fast ? 2 : 3);
  const query = queries.join(" | ");
  const researchedAt = new Date().toISOString();
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  const limitations = [
    "Public search results do not provide a complete or representative feed of all Reels, TikToks, or Shorts.",
    "View and engagement figures are shown only when explicitly present in indexed source text; they may be stale and are not verified live metrics.",
    "A single public snapshot cannot establish view velocity or prove which creative element caused performance.",
    "Audio identity, exact cuts, transitions, and visual details require accessible video-level inspection; search snippets alone cannot verify them.",
  ];

  if (!apiKey) {
    return {
      query, researchedAt, provider: "unavailable", platform, niche, signals: [],
      note: "Trend research is not configured. Add TAVILY_API_KEY to enable source-backed discovery. Roam will not invent current trends or performance figures.",
      limitations,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 16_000);
  try {
    const responses = await Promise.all(queries.map(async (searchQuery) => {
      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          query: searchQuery,
          topic: "general",
          time_range: "week",
          search_depth: "advanced",
          max_results: 8,
          include_answer: false,
          include_raw_content: false,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Trend provider returned ${response.status}.`);
      return (await response.json()) as { results?: TavilyResult[] };
    }));

    const grouped = new Map<string, { item: TavilyResult; queries: Set<number>; bestScore: number }>();
    responses.forEach((response, queryIndex) => {
      for (const item of response.results ?? []) {
        if (!item.title || !item.url || !item.content || !safeHttpsUrl(item.url)) continue;
        const existing = grouped.get(item.url);
        if (existing) {
          existing.queries.add(queryIndex);
          existing.bestScore = Math.max(existing.bestScore, Number(item.score ?? 0));
        } else {
          grouped.set(item.url, { item, queries: new Set([queryIndex]), bestScore: Number(item.score ?? 0) });
        }
      }
    });

    const now = Date.now();
    const ranked = [...grouped.values()].map(({ item, queries: matchedQueries, bestScore }) => {
      const summary = String(item.content).replace(/\s+/g, " ").slice(0, 1100);
      const publishedAt = item.published_date ?? null;
      const metricEvidence = parseMetricEvidence(`${item.title} ${summary}`);
      const relevance = Math.max(0, Math.min(1, bestScore));
      const fresh = recencyScore(publishedAt, now);
      const recurrence = Math.min(1, matchedQueries.size / queries.length);
      const hasMetrics = metricEvidence.raw.length > 0;
      const priorityScore = Math.round(100 * (
        relevance * 0.42 + fresh * 0.30 + recurrence * 0.20 + (hasMetrics ? 0.08 : 0)
      ));
      const priorityReasons = [
        fresh >= 0.8 ? "Recent source date" : publishedAt ? "Older or mixed recency" : "Publication date unavailable",
        matchedQueries.size > 1 ? `Appeared in ${matchedQueries.size} separate research queries` : "Found in one research query",
        hasMetrics ? "Indexed text mentions performance figures" : "No explicit performance figures in indexed text",
      ];
      return {
        title: String(item.title).slice(0, 180),
        url: String(item.url),
        summary,
        publishedAt,
        relevance,
        priorityScore,
        priorityReasons,
        sourceCount: matchedQueries.size,
        metricEvidence,
        breakdown: null as TrendBreakdown | null,
      };
    }).sort((a, b) => b.priorityScore - a.priorityScore).slice(0, 8);

    const signals = fast
      ? ranked.map((signal) => ({ ...signal, breakdown: makeBreakdownFallback() }))
      : await breakDownSignals(ranked, platform);
    return {
      query, researchedAt, provider: "tavily", platform, niche, signals,
      note: signals.length
        ? `Roam searched ${queries.length} angles and ranked source-backed references by recency, search relevance, repeat discovery, and whether indexed text mentions metrics. The score is a research priority, not a virality score.${fast ? " Detailed breakdowns were skipped for speed." : " Creative breakdowns are based on indexed summaries, not a claim that Roam watched each video."}`
        : "The search provider returned no usable public trend sources for these queries.",
      limitations,
    };
  } catch (error) {
    return {
      query, researchedAt, provider: "unavailable", platform, niche, signals: [],
      note: error instanceof Error ? `Trend research failed: ${error.message}` : "Trend research failed. No trend claims were added.",
      limitations,
    };
  } finally {
    clearTimeout(timeout);
  }
}


export interface MarketResearchResult {
  provider: "tavily" | "unavailable";
  researchedAt: string;
  competitors: Array<{ title: string; url: string; summary: string; evidence: string }>;
  categorySignals: Array<{ title: string; url: string; summary: string }>;
  note: string;
}

/** Source-backed competitor/category scan. It is market context, not a claim of market share. */
export async function researchMarketLandscape(
  product: string,
  niche: string,
  productUrl?: string | null,
  options: { fast?: boolean } = {}
): Promise<MarketResearchResult> {
  const researchedAt = new Date().toISOString();
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) return {
    provider: "unavailable", researchedAt, competitors: [], categorySignals: [],
    note: "Market research is not configured. Add TAVILY_API_KEY to discover public competitor and category sources.",
  };
  const fast = options.fast ?? process.env.ROAM_FAST_RESEARCH !== "false";
  const queries = [
    `leading brands competitors alternatives to ${product} ${niche}`,
    `${niche} customer complaints buying questions product comparisons alternatives`,
    `${niche} emerging product trends consumer needs 2026`,
  ].slice(0, fast ? 2 : 3);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18000);
  try {
    const results = await Promise.all(queries.map(async (query) => {
      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ query, topic: "general", search_depth: "advanced", max_results: 6, include_answer: false }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Market research provider returned ${response.status}.`);
      return (await response.json()) as { results?: TavilyResult[] };
    }));
    const unique = new Map<string, { title: string; url: string; summary: string }>();
    for (const response of results) for (const item of response.results ?? []) {
      if (!item.title || !item.url || !item.content || !safeHttpsUrl(item.url)) continue;
      if (productUrl && item.url.replace(/\/$/, "") === productUrl.replace(/\/$/, "")) continue;
      if (!unique.has(item.url)) unique.set(item.url, {
        title: String(item.title).slice(0, 180), url: item.url,
        summary: String(item.content).replace(/\s+/g, " ").slice(0, 900),
      });
    }
    const rows = [...unique.values()].slice(0, 12);
    const competitors = rows.filter((row) => /competitor|alternative|brand|versus|vs\.?|review|comparison/i.test(`${row.title} ${row.summary}`)).slice(0, 6)
      .map((row) => ({ ...row, evidence: "Public indexed source; not independently verified market-share data." }));
    const categorySignals = rows.filter((row) => !competitors.some((item) => item.url === row.url)).slice(0, 6);
    return {
      provider: "tavily", researchedAt, competitors, categorySignals,
      note: rows.length ? `Reviewed ${rows.length} public sources. Treat findings as research leads, not verified market rankings.` : "No relevant public sources were found.",
    };
  } catch (error) {
    return {
      provider: "unavailable", researchedAt, competitors: [], categorySignals: [],
      note: error instanceof Error ? error.message : "Market research failed.",
    };
  } finally {
    clearTimeout(timeout);
  }
}
