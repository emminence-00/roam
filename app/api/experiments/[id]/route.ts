import { NextResponse } from "next/server";
import { postChatMessage, updateExperiment } from "@/lib/db";
import type { DraftJson } from "@/lib/types";
import { validateAllowedPlatforms } from "@/lib/upload-post";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = (await req.json()) as {
      action?: "approve" | "reject" | "edit" | "restore";
      draft_json?: Partial<DraftJson>;
      scheduled_for?: string;
    };

    if (body.action === "approve") {
      const scheduledFor = body.scheduled_for ?? new Date().toISOString();
      const updated = await updateExperiment(id, {
        status: "approved",
        scheduled_for: scheduledFor,
      });
      await postChatMessage({
        role: "system",
        content: `Approved experiment (${updated.angle_key ?? updated.variant}). Queued for publisher.`,
      });
      return NextResponse.json({ experiment: updated });
    }

    if (body.action === "reject") {
      const updated = await updateExperiment(id, { status: "rejected" });
      return NextResponse.json({ experiment: updated });
    }

    if (body.action === "restore") {
      const updated = await updateExperiment(id, { status: "awaiting_approval" });
      return NextResponse.json({ experiment: updated });
    }

    if (body.action === "edit" && body.draft_json) {
      if (body.draft_json.platforms) {
        validateAllowedPlatforms(body.draft_json.platforms);
      }
      const updated = await updateExperiment(id, {
        draft_json: body.draft_json as DraftJson,
      });
      return NextResponse.json({ experiment: updated });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update experiment" },
      { status: 500 }
    );
  }
}
