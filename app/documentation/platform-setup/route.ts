import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * Renders the platform setup guide (`documentation/platform-setup.md`) as a
 * simple, readable HTML page so it is reachable from inside the app.
 */
export async function GET() {
  let markdown: string;
  try {
    markdown = await readFile(
      join(process.cwd(), "documentation", "platform-setup.md"),
      "utf8"
    );
  } catch {
    notFound();
  }

  const html = renderMarkdown(markdown);

  return new Response(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Roam · Platform setup guide</title>
    <style>
      :root { color-scheme: light dark; }
      body {
        margin: 0;
        padding: 2.5rem 1.25rem 5rem;
        font: 15px/1.7 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
        background: #faf9fb;
        color: #1c1b21;
      }
      main { max-width: 46rem; margin: 0 auto; }
      h1, h2, h3 { line-height: 1.25; margin: 2rem 0 0.75rem; }
      h1 { margin-top: 0; font-size: 1.9rem; }
      h2 { font-size: 1.3rem; border-bottom: 1px solid #e4e1ea; padding-bottom: 0.35rem; }
      h3 { font-size: 1.05rem; }
      a { color: #6d38d6; }
      code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; }
      code { background: #efeaf7; padding: 0.1em 0.35em; border-radius: 4px; }
      pre { background: #1c1b21; color: #f2eff7; padding: 0.9rem 1rem; border-radius: 8px; overflow-x: auto; }
      pre code { background: none; padding: 0; color: inherit; }
      table { border-collapse: collapse; width: 100%; margin: 1rem 0; font-size: 0.92em; }
      th, td { border: 1px solid #e4e1ea; padding: 0.45rem 0.6rem; text-align: left; vertical-align: top; }
      th { background: #f1eef7; }
      blockquote { border-left: 3px solid #d7cdee; margin: 1rem 0; padding: 0.25rem 0 0.25rem 1rem; color: #55505f; }
      li { margin: 0.3rem 0; }
      hr { border: 0; border-top: 1px solid #e4e1ea; margin: 2rem 0; }
      @media (prefers-color-scheme: dark) {
        body { background: #17161d; color: #ece9f2; }
        h2 { border-color: #33303f; }
        code { background: #26232f; }
        th { background: #26232f; }
        th, td { border-color: #33303f; }
        blockquote { color: #a9a3b6; border-color: #4a3d6b; }
      }
    </style>
  </head>
  <body>
    <main>${html}</main>
  </body>
</html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    }
  );
}

/** Small, dependency-free Markdown renderer for the subset the guide uses. */
function renderMarkdown(markdown: string): string {
  const amp = String.fromCharCode(38);
  const escapeHtml = (value: string) =>
    value
      .replace(/&/g, amp + "amp;")
      .replace(/</g, amp + "lt;")
      .replace(/>/g, amp + "gt;")
      .replace(/"/g, amp + "quot;");

  const inline = (value: string) =>
    escapeHtml(value)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');

  const lines = markdown.split("\n");
  const out: string[] = [];
  let inCode = false;
  let inList = false;
  let inTable = false;

  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };
  const closeTable = () => {
    if (inTable) {
      out.push("</tbody></table>");
      inTable = false;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      if (inCode) {
        out.push("</code></pre>");
        inCode = false;
      } else {
        closeList();
        closeTable();
        out.push("<pre><code>");
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      out.push(escapeHtml(line));
      continue;
    }

    if (!line.trim()) {
      closeList();
      closeTable();
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeList();
      closeTable();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      closeList();
      closeTable();
      out.push("<hr />");
      continue;
    }

    if (line.trim().startsWith("|")) {
      const cells = line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim());

      const isDivider = cells.every((cell) => /^:?-{2,}:?$/.test(cell));
      if (isDivider) continue;

      if (!inTable) {
        closeList();
        out.push("<table><thead><tr>");
        out.push(cells.map((cell) => `<th>${inline(cell)}</th>`).join(""));
        out.push("</tr></thead><tbody>");
        inTable = true;
        continue;
      }

      out.push(`<tr>${cells.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`);
      continue;
    }

    closeTable();

    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }

    const numbered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (numbered) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${inline(numbered[1])}</li>`);
      continue;
    }

    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      closeList();
      out.push(`<blockquote>${inline(quote[1])}</blockquote>`);
      continue;
    }

    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }

  if (inCode) out.push("</code></pre>");
  closeList();
  closeTable();

  return out.join("\n");
}
