import type { CreativeMetric } from "@/lib/db";
import type { Creative, MetricData } from "@/lib/types";

export type EvidenceKind = "measured" | "inferred" | "unknown";

export interface CreativeScore {
  creativeId: string;
  platform: string;
  framework: string | null;
  creativeFormat: string | null;
  visualStyle: string | null;
  hook: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  holdRate: number;
  clicks: number;
  sales: number;
  clickRate: number;
  saleRate: number;
  engagements: number;
  engagementRate: number;
  evidence: EvidenceKind;
  diagnosis: string;
}

export interface DimensionBreakdown {
  key: string;
  creatives: number;
  views: number;
  engagements: number;
  engagementRate: number;
}

export interface AttributionReport {
  measuredCount: number;
  topFramework: DimensionBreakdown | null;
  topFormat: DimensionBreakdown | null;
  topStyle: DimensionBreakdown | null;
  byFramework: DimensionBreakdown[];
  byFormat: DimensionBreakdown[];
  byStyle: DimensionBreakdown[];
  scores: CreativeScore[];
  nextHypothesis: {
    evidence: EvidenceKind;
    summary: string;
  };
}

export function latestMetricPerCreative(
  rows: CreativeMetric[]
): Map<string, CreativeMetric> {
  const newest = new Map<string, CreativeMetric>();
  for (const row of rows) {
    const current = newest.get(row.creative_id);
    if (
      !current ||
      new Date(row.created_at).getTime() > new Date(current.created_at).getTime()
    ) {
      newest.set(row.creative_id, row);
    }
  }
  return newest;
}

function diagnosePerformance(
  hasMetrics: boolean,
  data: Partial<MetricData>,
  engagementRate: number
): { evidence: EvidenceKind; diagnosis: string } {
  if (!hasMetrics) {
    return {
      evidence: "unknown",
      diagnosis: "Waiting for platform measurement.",
    };
  }
  const views = Number(data.views ?? 0);
  const saves = Number(data.saves ?? 0);
  const shares = Number(data.shares ?? 0);

  if (views < 100) {
    return {
      evidence: "inferred",
      diagnosis:
        "Low reach — test a sharper 0-2s hook or higher-contrast visual style.",
    };
  }
  if (engagementRate < 0.02) {
    return {
      evidence: "inferred",
      diagnosis:
        "Impressions without interaction — tighten the value proposition and add a specific CTA.",
    };
  }
  if (saves + shares === 0) {
    return {
      evidence: "inferred",
      diagnosis:
        "Getting reactions without saves/shares — add a concrete takeaway worth bookmarking.",
    };
  }
  return {
    evidence: "measured",
    diagnosis: "Outperforming baseline engagement; ready for a challenger variant.",
  };
}

function aggregateBy(
  scores: CreativeScore[],
  pick: (score: CreativeScore) => string | null
): DimensionBreakdown[] {
  const map = new Map<
    string,
    { creatives: number; views: number; engagements: number }
  >();
  for (const s of scores) {
    if (s.evidence === "unknown") continue;
    const key = pick(s);
    if (!key) continue;
    const entry = map.get(key) ?? { creatives: 0, views: 0, engagements: 0 };
    entry.creatives += 1;
    entry.views += s.views;
    entry.engagements += s.engagements;
    map.set(key, entry);
  }
  return Array.from(map.entries())
    .map(([key, entry]) => ({
      key,
      creatives: entry.creatives,
      views: entry.views,
      engagements: entry.engagements,
      engagementRate: entry.views > 0 ? entry.engagements / entry.views : 0,
    }))
    .sort((a, b) => b.engagementRate - a.engagementRate || b.views - a.views);
}

/**
 * Builds an attribution report from real platform metrics. Every insight is
 * strictly labeled `measured`, `inferred`, or `unknown` (never mocked).
 */
export function buildAttributionReport(
  creatives: Creative[],
  metrics: CreativeMetric[]
): AttributionReport {
  const latestMap = latestMetricPerCreative(metrics);
  const scores: CreativeScore[] = [];

  for (const creative of creatives) {
    if (creative.status !== "published") continue;
    const row = latestMap.get(creative.id);
    const data: Partial<MetricData> = row?.data_json ?? {};
    const views = Number(data.views ?? 0);
    const likes = Number(data.likes ?? 0);
    const comments = Number(data.comments ?? 0);
    const shares = Number(data.shares ?? 0);
    const saves = Number(data.saves ?? 0);
    const holdRate = Number(data.hold_rate ?? 0);
    const clicks = Number(data.utm_clicks ?? 0);
    const sales = Number(data.manual_sales ?? 0);
    const engagements = likes + comments + shares + saves;
    const engagementRate = views > 0 ? engagements / views : 0;
    const { evidence, diagnosis } = diagnosePerformance(
      Boolean(row),
      data,
      engagementRate
    );

    scores.push({
      creativeId: creative.id,
      platform: creative.platform,
      framework: creative.payload.framework ? String(creative.payload.framework) : null,
      creativeFormat: creative.payload.creative_format ? String(creative.payload.creative_format) : null,
      visualStyle: creative.payload.rendered_style
        ? String(creative.payload.rendered_style)
        : creative.payload.visual_style
          ? String(creative.payload.visual_style)
          : null,
      hook: creative.payload.hook ?? "",
      views,
      likes,
      comments,
      shares,
      saves,
      holdRate,
      clicks,
      sales,
      clickRate: views > 0 ? clicks / views : 0,
      saleRate: views > 0 ? sales / views : 0,
      engagements,
      engagementRate,
      evidence,
      diagnosis,
    });
  }

  const measured = scores.filter((s) => s.evidence !== "unknown");
  const byFramework = aggregateBy(scores, (s) => s.framework);
  const byFormat = aggregateBy(scores, (s) => s.creativeFormat);
  const byStyle = aggregateBy(scores, (s) => s.visualStyle);
  const topFramework = byFramework[0] ?? null;
  const topFormat = byFormat[0] ?? null;
  const topStyle = byStyle[0] ?? null;

  let nextHypothesis: AttributionReport["nextHypothesis"];
  if (measured.length === 0) {
    nextHypothesis = {
      evidence: "unknown",
      summary:
        "No live posts have 24h platform metrics yet. Publish approved ads and run Analyst to collect real numbers.",
    };
  } else {
    const sorted = [...measured].sort(
      (a, b) => b.engagementRate - a.engagementRate || b.views - a.views
    );
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    const parts: string[] = [];
    if (topFramework) {
      parts.push(
        `${topFramework.key} leads at ${(topFramework.engagementRate * 100).toFixed(1)}% engagement across ${topFramework.creatives} post${topFramework.creatives === 1 ? "" : "s"}`
      );
    }
    if (topFormat) {
      parts.push(`${topFormat.key} format leads at ${(topFormat.engagementRate * 100).toFixed(1)}% engagement`);
    }
    if (topStyle) {
      parts.push(`${topStyle.key} style has ${topStyle.views} views`);
    }
    if (worst && worst.creativeId !== best.creativeId) {
      parts.push(`weakest post (${worst.platform}): ${worst.diagnosis}`);
    } else if (best) {
      parts.push(best.diagnosis);
    }
    nextHypothesis = {
      evidence: "inferred",
      summary: parts.join(". "),
    };
  }

  return {
    measuredCount: measured.length,
    topFramework,
    topFormat,
    topStyle,
    byFramework,
    byFormat,
    byStyle,
    scores,
    nextHypothesis,
  };
}
