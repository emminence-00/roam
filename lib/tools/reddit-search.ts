import { saveToolResult } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";

interface RedditPostChild {
  data: {
    id: string;
    title: string;
    selftext?: string;
    subreddit: string;
    score: number;
    num_comments: number;
    permalink: string;
  };
}

export const redditSearchTool: Tool = {
  name: "reddit_search",
  description:
    "Search Reddit for real audience questions, pain points, and unmet needs in a niche. Stores raw output in tool_results.",
  schema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search query for Reddit posts" },
      subreddit: { type: "string", description: "Optional subreddit name without r/" },
      limit: { type: "number", description: "Number of results (1-15, default 8)" },
    },
    required: ["query"],
  },
  async run(input) {
    const query = String(input.query ?? "").trim();
    const subreddit = input.subreddit ? String(input.subreddit).replace(/^r\//, "").trim() : "";
    const limit = Math.min(Math.max(Number(input.limit ?? 8), 1), 15);

    if (!query) {
      return { ok: false, error: "query is required" };
    }

    const base = subreddit
      ? `https://www.reddit.com/r/${encodeURIComponent(subreddit)}/search.json`
      : "https://www.reddit.com/search.json";
    const url = `${base}?q=${encodeURIComponent(query)}&sort=top&t=month&limit=${limit}${
      subreddit ? "&restrict_sr=1" : ""
    }`;

    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "RoamGrowthAgent/1.0 (by /u/roam_app)" },
      });

      if (!res.ok) {
        return {
          ok: false,
          error: `Reddit search HTTP ${res.status}: ${res.statusText}`,
        };
      }

      const json = (await res.json()) as { data?: { children?: RedditPostChild[] } };
      const hits = (json.data?.children ?? []).map((c) => ({
        title: c.data.title,
        excerpt: (c.data.selftext ?? "").slice(0, 280),
        subreddit: `r/${c.data.subreddit}`,
        score: c.data.score,
        num_comments: c.data.num_comments,
        url: `https://reddit.com${c.data.permalink}`,
      }));

      const saved = await saveToolResult("reddit_search", { query, subreddit, hits });
      return {
        ok: true,
        tool_result_id: saved.id,
        data: { tool_result_id: saved.id, count: hits.length, hits },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Reddit search failed",
      };
    }
  },
};
