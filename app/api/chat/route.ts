import { NextResponse } from "next/server";
import {
  runAnalystJob,
  runPublisherJob,
  runReflectorJob,
  runScoutJob,
  runStrategistJob,
} from "@/inngest/jobs";
import { runAgent } from "@/lib/agent";
import { listRuns, postChatMessage, setRunStatus, updateSettings } from "@/lib/db";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { message?: string };
    const text = String(body.message ?? "").trim();
    if (!text) {
      return NextResponse.json({ error: "message is required" }, { status: 400 });
    }

    await postChatMessage({ role: "user", content: text });
    const lower = text.toLowerCase();

    if (/^(?:\/run\s+)?scout|run scout now/.test(lower)) {
      const res = await runScoutJob();
      return NextResponse.json({ ok: true, action: "scout", result: res });
    }

    if (/^(?:\/run\s+)?strategist|run strategist now/.test(lower)) {
      const res = await runStrategistJob();
      return NextResponse.json({ ok: true, action: "strategist", result: res });
    }

    if (/^(?:\/run\s+)?publisher|run publisher now/.test(lower)) {
      const res = await runPublisherJob();
      if ("skipped" in res && res.skipped) {
        await postChatMessage({ role: "assistant", content: res.reason });
      }
      return NextResponse.json({ ok: true, action: "publisher", result: res });
    }

    if (/^(?:\/run\s+)?analyst|run analyst now/.test(lower)) {
      const res = await runAnalystJob();
      if ("skipped" in res && res.skipped) {
        await postChatMessage({ role: "assistant", content: res.reason });
      }
      return NextResponse.json({ ok: true, action: "analyst", result: res });
    }

    if (/^(?:\/run\s+)?reflector|run reflector now/.test(lower)) {
      const res = await runReflectorJob();
      return NextResponse.json({ ok: true, action: "reflector", result: res });
    }

    if (lower === "pause" || lower === "/pause") {
      const runs = await listRuns(10);
      const active = runs.filter((r) => r.status === "running");
      await Promise.all(active.map((r) => setRunStatus(r.id, "paused")));
      const msg = active.length
        ? `Paused ${active.length} active run(s). Roam won't act until you resume.`
        : "No active runs to pause.";
      await postChatMessage({ role: "assistant", content: msg });
      return NextResponse.json({ ok: true, action: "pause" });
    }

    if (lower === "resume" || lower === "/resume") {
      const runs = await listRuns(10);
      const paused = runs.filter((r) => r.status === "paused");
      await Promise.all(paused.map((r) => setRunStatus(r.id, "running")));
      const msg = paused.length
        ? `Resumed ${paused.length} paused run(s).`
        : "No paused runs found.";
      await postChatMessage({ role: "assistant", content: msg });
      return NextResponse.json({ ok: true, action: "resume" });
    }

    if (lower === "stop" || lower === "/stop") {
      const runs = await listRuns(10);
      const active = runs.filter((r) => r.status === "running" || r.status === "paused");
      await Promise.all(active.map((r) => setRunStatus(r.id, "stopped")));
      const msg = active.length
        ? `Stopped ${active.length} run(s).`
        : "No running or paused runs to stop.";
      await postChatMessage({ role: "assistant", content: msg });
      return NextResponse.json({ ok: true, action: "stop" });
    }

    const focusMatch = text.match(/^focus on\s+(.+)$/i);
    if (focusMatch?.[1]) {
      const newNiche = focusMatch[1].trim();
      await updateSettings({ niche: newNiche });
      await postChatMessage({
        role: "assistant",
        content: `Updated niche focus to **${newNiche}**. Say \`run scout now\` to discover demand signals for this niche.`,
      });
      return NextResponse.json({ ok: true, action: "focus", niche: newNiche });
    }

    // General conversation, e.g. "why did you pick this" or anything else
    const result = await runAgent(
      `Answer the user's message honestly using read_memory (cite exact signal/pattern/lesson IDs and evidence labels):\n"${text}"`,
      "chat"
    );
    return NextResponse.json({ ok: true, action: "chat", result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Chat request failed" },
      { status: 500 }
    );
  }
}
