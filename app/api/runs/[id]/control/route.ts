import { NextResponse } from "next/server";
import { getRun, listRunSteps, postChatMessage, setRunStatus } from "@/lib/db";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const [run, steps] = await Promise.all([getRun(id), listRunSteps(id)]);
  if (!run) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }
  return NextResponse.json({ run, steps });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = (await req.json()) as { action?: "pause" | "resume" | "stop" };
    const action = body.action;
    if (!action || !["pause", "resume", "stop"].includes(action)) {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }

    const nextStatus =
      action === "pause" ? "paused" : action === "resume" ? "running" : "stopped";

    const updated = await setRunStatus(id, nextStatus);
    await postChatMessage({
      run_id: id,
      role: "system",
      content: `Run ${updated.job} set to ${nextStatus}.`,
    });

    return NextResponse.json({ run: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Run control failed" },
      { status: 500 }
    );
  }
}
