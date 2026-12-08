import { getSupabase } from "@/lib/supabase";
import { saveToolResult, updateExperiment } from "@/lib/db";
import type { Tool } from "@/lib/tools/types";
import type { Experiment } from "@/lib/types";
import {
  createUploadPostClient,
  getUploadPostProfile,
  validateAllowedPlatforms,
} from "@/lib/upload-post";

export const schedulePostTool: Tool = {
  name: "schedule_post",
  description:
    "Publish or schedule an APPROVED experiment to Instagram and/or TikTok via Upload-Post SDK. Rejects any other platform and refuses unapproved experiments.",
  schema: {
    type: "object",
    properties: {
      experiment_id: { type: "string", description: "UUID of the approved experiment" },
      platforms: {
        type: "array",
        items: { type: "string", enum: ["instagram", "tiktok"] },
        description: "Only ['instagram', 'tiktok'] allowed",
      },
      scheduled_for: {
        type: "string",
        description: "Optional ISO-8601 timestamp for scheduling",
      },
    },
    required: ["experiment_id"],
  },
  async run(input) {
    const experimentId = String(input.experiment_id ?? "").trim();
    if (!experimentId) return { ok: false, error: "experiment_id is required" };

    const sb = getSupabase();
    const { data: expRow, error: fetchErr } = await sb
      .from("experiments")
      .select("*")
      .eq("id", experimentId)
      .single();

    if (fetchErr || !expRow) {
      return { ok: false, error: `Experiment ${experimentId} not found.` };
    }

    const exp = expRow as Experiment;

    // Human-in-the-loop safety invariant: never publish unapproved experiments
    if (exp.status !== "approved" && exp.status !== "scheduled") {
      return {
        ok: false,
        error: `Blocked: experiment ${experimentId} has status "${exp.status}". Only "approved" experiments can be scheduled or published.`,
      };
    }

    // Idempotency guard: if already uploaded, return existing job
    if (exp.upload_job_id) {
      return {
        ok: true,
        data: {
          experiment_id: exp.id,
          upload_job_id: exp.upload_job_id,
          idempotent_replay: true,
          status: exp.status,
        },
      };
    }

    let platforms;
    try {
      platforms = validateAllowedPlatforms(
        input.platforms ?? exp.draft_json?.platforms ?? ["instagram", "tiktok"]
      );
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid platforms",
      };
    }

    const idempotencyKey = `roam-exp-${exp.id}`;
    const caption = [
      exp.draft_json?.hook,
      exp.draft_json?.caption,
      ...(exp.draft_json?.hashtags ?? []),
      exp.utm_url ? `Link: ${exp.utm_url}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      const client = createUploadPostClient();
      const profile = getUploadPostProfile();
      const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
      const rawImg = exp.draft_json?.image_url ?? "";
      const mediaUrl = rawImg.startsWith("http")
        ? rawImg
        : `${baseUrl}${rawImg || `/api/assets/preview?hook=${encodeURIComponent(exp.draft_json?.hook ?? "Roam")}`}`;

      const scheduledDate = input.scheduled_for
        ? String(input.scheduled_for)
        : exp.scheduled_for ?? undefined;

      const response = await client.uploadPhotos([mediaUrl], {
        title: caption.slice(0, 2200),
        user: profile,
        platforms,
        idempotencyKey,
        ...(scheduledDate ? { scheduledDate } : {}),
      });

      const resAny = response as unknown as Record<string, unknown>;
      const uploadJobId = String(
        resAny.request_id ?? resAny.job_id ?? resAny.id ?? idempotencyKey
      );

      const savedResult = await saveToolResult("upload_post_publish", {
        experiment_id: exp.id,
        idempotency_key: idempotencyKey,
        platforms,
        response: resAny,
      });

      const updated = await updateExperiment(exp.id, {
        status: "published",
        upload_job_id: uploadJobId,
        published_at: new Date().toISOString(),
      });

      return {
        ok: true,
        tool_result_id: savedResult.id,
        data: {
          tool_result_id: savedResult.id,
          experiment: updated,
          upload_job_id: uploadJobId,
          idempotency_key: idempotencyKey,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Upload-Post publish failed",
      };
    }
  },
};
