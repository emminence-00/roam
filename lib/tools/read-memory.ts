import {
  getSettings,
  getTopAndBottomAngles,
  listExperiments,
  listRecentLessons,
  listRecentPatterns,
  listRecentSignals,
} from "@/lib/db";
import type { Tool } from "@/lib/tools/types";

export const readMemoryTool: Tool = {
  name: "read_memory",
  description:
    "Read Roam's memory: settings, last 10 lessons, top 5 and bottom 3 angle_scores, recent signals, recent patterns, and recent experiments.",
  schema: {
    type: "object",
    properties: {},
  },
  async run() {
    const [settings, lessons, angles, signals, patterns, experiments] = await Promise.all([
      getSettings(),
      listRecentLessons(10),
      getTopAndBottomAngles(),
      listRecentSignals(10),
      listRecentPatterns(10),
      listExperiments(),
    ]);

    return {
      ok: true,
      data: {
        settings,
        lessons,
        angle_scores: angles,
        recent_signals: signals,
        recent_patterns: patterns,
        recent_experiments: experiments.slice(0, 12),
      },
    };
  },
};
