import type { LlmToolDefinition } from "@/lib/llm";
import { createAdCreativeTool } from "@/lib/tools/create-ad-creative";
import { createDraftTool } from "@/lib/tools/create-draft";
import { decomposeTrendTool } from "@/lib/tools/decompose-trend";
import { finishTool } from "@/lib/tools/finish";
import { generateImageTool } from "@/lib/tools/generate-image";
import { getAnalyticsTool } from "@/lib/tools/get-analytics";
import { hashtagSuggestionsTool } from "@/lib/tools/hashtag-suggestions";
import { publishCreativeTool } from "@/lib/tools/publish-creative";
import { readMemoryTool } from "@/lib/tools/read-memory";
import { redditSearchTool } from "@/lib/tools/reddit-search";
import { requestApprovalTool } from "@/lib/tools/request-approval";
import { reviewCreativeTool } from "@/lib/tools/review-creative";
import { saveSignalTool } from "@/lib/tools/save-signal";
import { schedulePostTool } from "@/lib/tools/schedule-post";
import type { Tool } from "@/lib/tools/types";
import { writeLessonTool } from "@/lib/tools/write-lesson";

/**
 * Central tool registry. Adding a new tool here automatically exposes it
 * to the agent loop in lib/agent.ts without modifying agent.ts.
 */
export const TOOLS: Tool[] = [
  redditSearchTool,
  hashtagSuggestionsTool,
  decomposeTrendTool,
  generateImageTool,
  reviewCreativeTool,
  saveSignalTool,
  createDraftTool,
  createAdCreativeTool,
  publishCreativeTool,
  requestApprovalTool,
  schedulePostTool,
  getAnalyticsTool,
  readMemoryTool,
  writeLessonTool,
  finishTool,
];

const TOOL_MAP = new Map<string, Tool>(TOOLS.map((t) => [t.name, t]));

export function getTool(name: string): Tool | undefined {
  return TOOL_MAP.get(name);
}

export function toLlmTools(): LlmToolDefinition[] {
  return TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    schema: tool.schema,
  }));
}
