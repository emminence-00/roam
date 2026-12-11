import { createHmac, timingSafeEqual } from "node:crypto";

/** Path Meta calls to verify and then deliver Instagram webhook events. */
export const INSTAGRAM_WEBHOOK_PATH = "/api/platforms/webhook/instagram";

export function instagramWebhookUrl(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return base ? `${base}${INSTAGRAM_WEBHOOK_PATH}` : INSTAGRAM_WEBHOOK_PATH;
}

/** True when the platform configured its webhook verify token. */
export function isWebhookVerifyTokenConfigured(): boolean {
  return Boolean((process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN ?? "").trim());
}

export interface VerificationResult {
  status: number;
  body: string;
  contentType: string;
}

const PLAIN_TEXT = "text/plain; charset=utf-8";

/**
 * Answers Meta's callback verification request.
 *
 * Meta proves the callback URL is yours by GETting it with `hub.mode`,
 * `hub.verify_token` and `hub.challenge`, and expects the raw challenge back
 * as `text/plain`. Any other shape (a redirect, an HTML page, JSON) makes Meta
 * report the URL as unverified.
 *
 * Returns null when the request is not a verification probe, so callers —
 * including the OAuth callback route — can pass it through to their own
 * handling untouched.
 */
export function answerMetaVerification(
  params: URLSearchParams
): VerificationResult | null {
  const mode = params.get("hub.mode");
  if (!mode) return null; // Not a Meta probe.

  if (!isWebhookVerifyTokenConfigured()) {
    return {
      status: 503,
      body: "INSTAGRAM_WEBHOOK_VERIFY_TOKEN is not set on this deployment.",
      contentType: PLAIN_TEXT,
    };
  }

  if (mode !== "subscribe") {
    return {
      status: 400,
      body: "Meta only supports hub.mode=subscribe.",
      contentType: PLAIN_TEXT,
    };
  }

  if (!verifyTokenMatches(params.get("hub.verify_token") ?? "", process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN ?? "")) {
    return {
      status: 403,
      body: "Verification token mismatch.",
      contentType: PLAIN_TEXT,
    };
  }

  return {
    status: 200,
    body: params.get("hub.challenge") ?? "",
    contentType: PLAIN_TEXT,
  };
}

/**
 * Constant-time comparison of the `hub.verify_token` Meta sends with the token
 * configured on the server. The value is not a secret, so timing only matters
 * once both sides have the same length — which this still checks.
 */
export function verifyTokenMatches(received: string, expected: string): boolean {
  const a = received.trim();
  const b = expected.trim();
  if (!a || !b) return false;
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Validates Meta's `X-Hub-Signature-256` header (hex HMAC-SHA256 of the raw
 * request body, including the `sha256=` prefix) against the Instagram App
 * secret. A missing or malformed header is rejected, so an unsigned payload
 * never reaches the handler.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signature: string | null,
  appSecret: string
): boolean {
  if (!signature || !appSecret) return false;
  const value = signature.startsWith("sha256=")
    ? signature.slice("sha256=".length)
    : signature;
  if (!/^[0-9a-fA-F]{64}$/.test(value)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return timingSafeEqual(Buffer.from(value, "utf8"), Buffer.from(expected, "utf8"));
}