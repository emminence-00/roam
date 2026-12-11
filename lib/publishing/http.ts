export interface JsonRequestOptions extends RequestInit {
  /** Label used in error messages, e.g. "Instagram". */
  label: string;
}

function errorMessage(body: unknown, status: number, statusText: string): string {
  if (typeof body === "string" && body.trim()) return body.trim().slice(0, 1200);
  if (body && typeof body === "object") {
    const raw = body as Record<string, unknown>;
    const error = raw.error;
    if (typeof error === "string") return error;
    if (error && typeof error === "object") {
      const nested = error as Record<string, unknown>;
      const message = nested.message ?? nested.error_description ?? nested.code;
      if (message) return String(message);
    }
    const message = raw.error_description ?? raw.message;
    if (message) return String(message);
  }
  return `${status} ${statusText}`.trim();
}

/**
 * Fetch JSON and turn non-2xx responses into errors that name the provider.
 * Body parsing is tolerant: some platform endpoints answer 204 or plain text.
 */
export async function jsonFetch<T>(
  url: string,
  options: JsonRequestOptions
): Promise<T> {
  const { label, ...init } = options;
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!res.ok) {
    throw new Error(`${label} API error (${res.status}): ${errorMessage(body, res.status, res.statusText)}`);
  }
  return (body ?? {}) as T;
}

export function urlencoded(data: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) params.set(key, value);
  }
  return params.toString();
}

export function withQuery(
  base: string,
  query: Record<string, string | number | undefined>
): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/** Reads media bytes from a local path or an absolute URL. */
export async function readMediaBytes(media: string): Promise<Buffer> {
  if (/^https?:\/\//i.test(media)) {
    const res = await fetch(media);
    if (!res.ok) {
      throw new Error(
        `Could not download media from ${media} (${res.status} ${res.statusText})`
      );
    }
    return Buffer.from(await res.arrayBuffer());
  }

  const { readFile } = await import("node:fs/promises");
  return readFile(media);
}

/** True when a URL is absolute and not a loopback host. */
export function isPublicUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const host = new URL(value).hostname;
    return !["localhost", "127.0.0.1", "0.0.0.0", "::1"].includes(host);
  } catch {
    return false;
  }
}

export function requirePublicUrl(value: string, platform: string): string {
  if (!isPublicUrl(value)) {
    throw new Error(
      `${platform} downloads media from a public URL, but "${value}" is not reachable from the internet. ` +
        "Set NEXT_PUBLIC_APP_URL to a public HTTPS URL (or configure R2_PUBLIC_BASE_URL) and retry."
    );
  }
  return value;
}
