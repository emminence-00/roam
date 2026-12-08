"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface DashboardPayload {
  store: {
    kind: "supabase" | "local";
    location: string;
    supabaseConfigured: boolean;
    supabaseReachable: boolean;
    warning: string | null;
  };
  llm_providers: Array<{
    provider: string;
    configured: boolean;
    envVar: string;
    baseUrl: string;
  }>;
  publishing_configured: boolean;
  totals: {
    campaigns: number;
    assets: number;
    creatives: number;
    draft_creatives: number;
    approved_creatives: number;
    published_creatives: number;
    published_experiments: number;
    runs: number;
    failed_runs: number;
    daily_tokens_used: number;
    views: number;
    likes: number;
    comments: number;
    shares: number;
    saves: number;
    engagement_rate: number;
    measured_creatives: number;
  };
  by_platform: Array<{
    platform: string;
    creatives: number;
    published: number;
    views: number;
    engagements: number;
  }>;
  top_creatives: Array<{
    id: string;
    platform: string;
    hook: string;
    published_at: string | null;
    post_url: string | null;
    views: number;
    likes: number;
    comments: number;
    shares: number;
  }>;
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-md border border-border bg-card p-3">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 font-display text-2xl font-bold tabular-nums">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function DashboardPanel() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to load dashboard");
      setData(payload);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Loading metrics
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="mx-auto max-w-[720px] rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const maxViews = Math.max(1, ...data.by_platform.map((p) => p.views));

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-4 pb-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold">Dashboard</h1>
          <p className="text-xs text-muted-foreground">
            Numbers come from published posts and the social provider. Nothing
            here is mocked.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="size-3.5" />
          Refresh
        </Button>
      </div>

      {data.store.warning && (
        <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{data.store.warning}</span>
        </div>
      )}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="Views"
          value={data.totals.views}
          hint={`${data.totals.measured_creatives} posts measured`}
        />
        <Stat label="Likes" value={data.totals.likes} />
        <Stat label="Comments" value={data.totals.comments} />
        <Stat
          label="Engagement rate"
          value={`${(data.totals.engagement_rate * 100).toFixed(1)}%`}
          hint={`${data.totals.shares} shares · ${data.totals.saves} saves`}
        />
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Campaigns" value={data.totals.campaigns} />
        <Stat
          label="Creatives"
          value={data.totals.creatives}
          hint={`${data.totals.draft_creatives} draft · ${data.totals.approved_creatives} approved`}
        />
        <Stat
          label="Published"
          value={data.totals.published_creatives}
          hint={`${data.totals.published_experiments} experiment posts`}
        />
        <Stat
          label="Tokens today"
          value={data.totals.daily_tokens_used}
          hint={`${data.totals.runs} runs · ${data.totals.failed_runs} failed`}
        />
      </section>

      <section className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-md border border-border bg-card p-3">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            By platform
          </h2>
          {data.by_platform.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No creatives yet. Generate one in the Studio.
            </p>
          ) : (
            <div className="space-y-2">
              {data.by_platform.map((platform) => (
                <div key={platform.platform} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="capitalize">{platform.platform}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {platform.views} views · {platform.published} live
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: `${Math.round((platform.views / maxViews) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-md border border-border bg-card p-3">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Connections
          </h2>
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span>Database</span>
              <Badge variant="outline" className="font-mono text-[10px]">
                {data.store.kind}
              </Badge>
            </div>
            {data.llm_providers.map((provider) => (
              <div key={provider.provider} className="flex items-center justify-between">
                <span className="capitalize">{provider.provider}</span>
                <Badge
                  variant={provider.configured ? "secondary" : "outline"}
                  className="font-mono text-[10px]"
                >
                  {provider.configured ? provider.envVar : `${provider.envVar} missing`}
                </Badge>
              </div>
            ))}
            <div className="flex items-center justify-between">
              <span>Publishing backend</span>
              <Badge
                variant={data.publishing_configured ? "secondary" : "outline"}
                className="font-mono text-[10px]"
              >
                {data.publishing_configured
                  ? "OAuth apps configured"
                  : "OAuth apps missing"}
              </Badge>
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-md border border-border bg-card p-3">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Top published creatives
        </h2>
        {data.top_creatives.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Nothing published yet. Publish a creative from the Studio to start
            collecting real numbers.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3">Hook</th>
                  <th className="py-1 pr-3">Platform</th>
                  <th className="py-1 pr-3">Views</th>
                  <th className="py-1 pr-3">Likes</th>
                  <th className="py-1 pr-3">Comments</th>
                  <th className="py-1" />
                </tr>
              </thead>
              <tbody>
                {data.top_creatives.map((creative) => (
                  <tr key={creative.id} className="border-t border-border">
                    <td className="max-w-[320px] truncate py-1.5 pr-3">
                      {creative.hook}
                    </td>
                    <td className="py-1.5 pr-3 capitalize">{creative.platform}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{creative.views}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{creative.likes}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{creative.comments}</td>
                    <td className="py-1.5">
                      {creative.post_url && (
                        <a
                          href={creative.post_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary underline"
                        >
                          Open
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
