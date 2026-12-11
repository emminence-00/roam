import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import { join } from "node:path";

export const dynamic = "force-dynamic";
export const maxDuration = 25;

type MusicRequest = { mode?: "search" | "charts"; query?: string; country?: string };

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as MusicRequest;
  const mode = body.mode === "charts" ? "charts" : "search";
  const query = String(body.query ?? "").trim().slice(0, 160);
  const requestedCountry = String(body.country ?? "ZZ").trim().toUpperCase();
  const country = requestedCountry === "ZZ" || /^[A-Z]{2}$/.test(requestedCountry)
    ? requestedCountry
    : "ZZ";
  if (mode === "search" && !query) {
    return NextResponse.json({ error: "Enter a song, artist, genre or mood." }, { status: 400 });
  }

  const script = join(process.cwd(), "services", "music", "ytmusic_service.py");
  const python = process.env.PYTHON_BIN?.trim() || "python3";
  const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(python, [script], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 22_000);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    child.on("error", (error: Error) => { clearTimeout(timer); reject(error); });
    child.on("close", (code: number | null) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end(JSON.stringify({ mode, query, country }));
  }).catch((error) => ({
    code: 1,
    stdout: "",
    stderr: error instanceof Error ? error.message : "Python process failed",
  }));

  if (result.code !== 0 && !result.stdout.trim()) {
    return NextResponse.json({
      provider: "ytmusicapi", available: false, tracks: [],
      message: `Music discovery service could not start. Install Python 3.10+ and run python3 -m pip install -r services/music/requirements.txt. ${result.stderr.slice(0, 240)}`,
    }, { status: 503 });
  }
  try {
    const data = JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "{}");
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({
      provider: "ytmusicapi", available: false, tracks: [],
      message: "Music discovery returned an unreadable response.",
    }, { status: 502 });
  }
}
