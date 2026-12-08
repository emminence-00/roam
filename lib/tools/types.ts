export interface ToolContext {
  runId: string;
  jobName: string;
}

export interface ToolOutput {
  ok: boolean;
  tool_result_id?: string;
  data?: unknown;
  error?: string;
  tokensUsed?: number;
  finished?: boolean;
  summary?: string;
}

export interface Tool {
  name: string;
  description: string;
  schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
  run(input: Record<string, unknown>, ctx?: ToolContext): Promise<ToolOutput>;
}
