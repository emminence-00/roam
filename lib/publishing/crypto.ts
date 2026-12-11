import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DATA_DIR = process.env.ROAM_DATA_DIR ?? join(process.cwd(), "data");
const SECRET_FILE = join(DATA_DIR, ".roam-token-secret");

let cachedSecret: string | null = null;

/**
 * Secret used to encrypt OAuth tokens and sign OAuth state.
 *
 * Set `ROAM_TOKEN_SECRET` in production. For local development Roam generates
 * a random secret once and keeps it in `data/.roam-token-secret` (gitignored).
 */
function secretString(): string {
  if (cachedSecret) return cachedSecret;

  const fromEnv = (process.env.ROAM_TOKEN_SECRET ?? "").trim();
  if (fromEnv) {
    cachedSecret = fromEnv;
    return cachedSecret;
  }

  try {
    if (existsSync(SECRET_FILE)) {
      cachedSecret = readFileSync(SECRET_FILE, "utf8").trim();
      if (cachedSecret) return cachedSecret;
    }
    mkdirSync(DATA_DIR, { recursive: true });
    const generated = randomBytes(32).toString("base64url");
    writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
    cachedSecret = generated;
    return generated;
  } catch {
    throw new Error(
      "Cannot create the local token secret. Set ROAM_TOKEN_SECRET (any long random string) in your environment."
    );
  }
}

function encryptionKey(): Buffer {
  return createHash("sha256").update(secretString()).digest();
}

/** AES-256-GCM. Output format: `v1:<iv>:<tag>:<ciphertext>` (base64url). */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

export function decryptSecret(value: string): string {
  const [version, ivRaw, tagRaw, dataRaw] = value.split(":");
  if (version !== "v1" || !ivRaw || !tagRaw || !dataRaw) {
    // Legacy plaintext values (should not happen) are returned as-is.
    return value;
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(ivRaw, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(dataRaw, "base64url")),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}

function hmac(value: string): string {
  return createHmac("sha256", secretString()).update(value).digest("base64url");
}

export interface OAuthState {
  platform: string;
  redirect: string;
  nonce: string;
  exp: number;
}

export function signState(payload: OAuthState): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  return `${body}.${hmac(body)}`;
}

export function verifyState(state: string): OAuthState | null {
  const [body, signature] = state.split(".");
  if (!body || !signature) return null;

  const expected = hmac(body);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8")
    ) as OAuthState;
    if (
      typeof payload.platform !== "string" ||
      typeof payload.redirect !== "string" ||
      typeof payload.exp !== "number" ||
      payload.exp < Date.now()
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
