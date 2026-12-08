import sharp from "sharp";

const XML_ENTITIES: Record<string, string> = {
  "<": "&" + "lt;",
  ">": "&" + "gt;",
  "&": "&" + "amp;",
  "'": "&" + "apos;",
  '"': "&" + "quot;",
};

function escapeXml(value: string): string {
  return value.replace(
    /[<>&'"]/g,
    (c) => XML_ENTITIES[c] ?? c
  );
}

/**
 * Builds the draft preview card. Shared by the preview route (browser) and
 * the vision reviewer (which rasterizes it before sending it to a VLM).
 */
export function buildPreviewSvg(prompt: string, hook: string): string {
  const safeHook = escapeXml(hook.slice(0, 72) || "Roam Draft Preview");
  const safePrompt = escapeXml(prompt.slice(0, 120));

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="720" height="405" viewBox="0 0 720 405">
  <rect width="720" height="405" fill="#1E1A33"/>
  <rect x="24" y="24" width="672" height="357" rx="8" fill="#0A0813" stroke="#6B4AE0" stroke-width="2"/>
  <rect x="44" y="44" width="120" height="24" rx="4" fill="#6B4AE0"/>
  <text x="56" y="60" font-family="monospace" font-size="12" fill="#F5EEDC">ROAM PREVIEW</text>
  <text x="44" y="135" font-family="sans-serif" font-size="26" font-weight="600" fill="#F5EEDC">${safeHook}</text>
  <text x="44" y="195" font-family="monospace" font-size="13" fill="#B9A6FF">${safePrompt}</text>
  <rect x="44" y="325" width="16" height="6" fill="#8B6CF2"/>
</svg>`;
}

/**
 * Rasterizes the preview card to a PNG data URL so vision models can read it.
 * Returns null when rasterization is unavailable.
 */
export async function previewPngDataUrl(
  prompt: string,
  hook: string
): Promise<string | null> {
  try {
    const svg = buildPreviewSvg(prompt, hook);
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}
