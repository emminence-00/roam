import { buildPreviewSvg } from "@/lib/assets/preview";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const hook = searchParams.get("hook") ?? "Roam Draft Preview";
  const prompt = searchParams.get("prompt") ?? "";

  const svg = buildPreviewSvg(prompt, hook);

  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
