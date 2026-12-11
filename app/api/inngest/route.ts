import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { INNGEST_FUNCTIONS } from "@/inngest/jobs";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: INNGEST_FUNCTIONS,
});
