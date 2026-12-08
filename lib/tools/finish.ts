import type { Tool } from "@/lib/tools/types";

export const finishTool: Tool = {
  name: "finish",
  description:
    "Call this tool when you have completed the run's goal. Provide a concise, honest summary citing evidence labels.",
  schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "Summary of actions taken and evidence labels" },
    },
    required: ["summary"],
  },
  async run(input) {
    const summary = String(input.summary ?? "Run finished.").trim();
    return {
      ok: true,
      finished: true,
      summary,
      data: { summary },
    };
  },
};
