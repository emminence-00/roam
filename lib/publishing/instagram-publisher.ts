import { spawn, type ChildProcessByStdio } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { extractVideoFrame } from "@/lib/assets/storage";
import { readMediaBytes } from "./http";
import sharp from "sharp";

const WORKER_SOURCE = `
process.umask(0o077);
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", async () => {
  try {
    const data = JSON.parse(input);
    const InstagramPublisher = require(process.env.ROAM_INSTAGRAM_PUBLISHER_MODULE);
    const client = new InstagramPublisher({
      email: data.username,
      password: data.password,
    });
    const result = data.isVideo
      ? await client.createReel({
          video_path: data.mediaPath,
          thumbnail_path: data.thumbnailPath,
          caption: data.caption,
        })
      : await client.createSingleImage({
          image_path: data.mediaPath,
          caption: data.caption,
        });
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    process.stderr.write(error instanceof Error ? error.message : "Instagram upload failed");
    process.exitCode = 1;
  }
});
`;

interface PublisherResult {
  succeeded?: boolean;
  code?: string;
}

export interface InstagramPublisherCredentials {
  username: string;
  password: string;
}

export function isInstagramPublisherConfigured(): boolean {
  return Boolean(
    process.env.INSTAGRAM_PUBLISHER_USERNAME?.trim() &&
    process.env.INSTAGRAM_PUBLISHER_PASSWORD
  );
}

export interface InstagramPublisherResult {
  postId: string;
  url: string;
}

export function getInstagramPublisherCredentials():
  | InstagramPublisherCredentials
  | null {
  const username = process.env.INSTAGRAM_PUBLISHER_USERNAME?.trim() ?? "";
  const password = process.env.INSTAGRAM_PUBLISHER_PASSWORD ?? "";
  if (!username && !password) return null;
  if (!username || !password) {
    throw new Error(
      "Instagram Publisher needs both INSTAGRAM_PUBLISHER_USERNAME and INSTAGRAM_PUBLISHER_PASSWORD."
    );
  }
  return { username, password };
}

function cookieDirectory(username: string): string {
  const accountHash = createHash("sha256")
    .update(username.toLowerCase())
    .digest("hex")
    .slice(0, 20);
  const configured = process.env.INSTAGRAM_PUBLISHER_COOKIE_DIR?.trim();
  const base = configured
    ? resolve(configured)
    : process.env.VERCEL
      ? join(tmpdir(), "roam-instagram-publisher")
      : join(resolve(process.env.ROAM_DATA_DIR?.trim() || "data"), "instagram-publisher");
  return join(base, accountHash);
}

function runPublisherWorker(
  payload: {
    username: string;
    password: string;
    mediaPath: string;
    thumbnailPath?: string;
    caption: string;
    isVideo: boolean;
  },
  cwd: string,
  secrets: string[]
): Promise<PublisherResult> {
  const requireFromApp = createRequire(import.meta.url);
  const packagePath = requireFromApp.resolve("instagram-publisher");
  const child: ChildProcessByStdio<Writable, Readable, Readable> = spawn(
    process.execPath,
    ["-e", WORKER_SOURCE],
    {
      cwd,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? cwd,
        TMPDIR: process.env.TMPDIR ?? tmpdir(),
        NODE_ENV: process.env.NODE_ENV ?? "production",
        ROAM_INSTAGRAM_PUBLISHER_MODULE: packagePath,
      },
      stdio: ["pipe", "pipe", "pipe"] as const,
    }
  );

  return new Promise((resolveResult, rejectResult) => {
    let stdout = "";
    let stderr = "";
    let finished = false;
    const finishError = (error: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      rejectResult(error);
    };
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      finishError(new Error("Instagram upload timed out. Check the account and try again."));
    }, 170_000);

    child.once("error", (error) => finishError(error));
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > 32_000) {
        child.kill("SIGTERM");
        finishError(new Error("Instagram uploader returned an unexpectedly large response."));
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (stderr.length > 32_000) {
        child.kill("SIGTERM");
        finishError(new Error("Instagram uploader returned an unexpectedly large error."));
      }
    });
    child.once("close", (code, signal) => {
      if (finished) return;
      clearTimeout(timeout);
      if (code !== 0) {
        let message = stderr.trim() || `Instagram uploader exited (${signal ?? code}).`;
        for (const secret of secrets) {
          if (secret) message = message.split(secret).join("[redacted]");
        }
        finishError(new Error(message.slice(0, 1200)));
        return;
      }
      try {
        resolveResult(JSON.parse(stdout) as PublisherResult);
        finished = true;
      } catch {
        finishError(new Error("Instagram uploader returned an invalid response."));
      }
    });
    child.stdin.once("error", (error) => finishError(error));
    child.stdin.end(JSON.stringify(payload));
  });
}

export async function publishWithInstagramPublisher(params: {
  media: string;
  mimeType: string;
  caption: string;
  isVideo: boolean;
}): Promise<InstagramPublisherResult> {
  const credentials = getInstagramPublisherCredentials();
  if (!credentials) {
    throw new Error(
      "Instagram Publisher is not configured. Set its username and password in the server environment."
    );
  }
  const bytes = await readMediaBytes(params.media);
  if (bytes.length === 0 || bytes.length > 150 * 1024 * 1024) {
    throw new Error("Instagram media has an unexpected file size.");
  }
  if (params.isVideo && params.mimeType !== "video/mp4") {
    throw new Error("Instagram Publisher requires an MP4 video.");
  }

  const mediaDir = await mkdtemp(join(tmpdir(), "roam-instagram-media-"));
  const mediaPath = join(mediaDir, params.isVideo ? "upload.mp4" : "upload.jpg");
  let thumbnailPath: string | undefined;
  try {
    if (params.isVideo) {
      await writeFile(mediaPath, bytes, { mode: 0o600 });
      const frame = await extractVideoFrame(mediaPath, 0.5);
      if (!frame) {
        throw new Error("Could not extract a thumbnail from the video for Instagram.");
      }
      thumbnailPath = join(mediaDir, "thumbnail.jpg");
      await sharp(frame).jpeg({ quality: 90 }).toFile(thumbnailPath);
      await chmod(thumbnailPath, 0o600);
    } else {
      await sharp(bytes)
        .rotate()
        .jpeg({ quality: 90 })
        .toFile(mediaPath);
      await chmod(mediaPath, 0o600);
    }

    const cookiesDir = cookieDirectory(credentials.username);
    await mkdir(cookiesDir, { recursive: true, mode: 0o700 });
    await chmod(cookiesDir, 0o700);
    const result = await runPublisherWorker(
      {
        ...credentials,
        mediaPath,
        ...(thumbnailPath ? { thumbnailPath } : {}),
        caption: params.caption.slice(0, 2200),
        isVideo: params.isVideo,
      },
      cookiesDir,
      [credentials.username, credentials.password]
    );
    if (result.succeeded !== true || !result.code || !/^[A-Za-z0-9_-]+$/.test(result.code)) {
      throw new Error("Instagram did not confirm that the post was published.");
    }
    const postId = result.code;
    return {
      postId,
      url: `https://www.instagram.com/${params.isVideo ? "reel" : "p"}/${postId}/`,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/404/i.test(detail) && /not-logged-in|page not found|instagram\.com/i.test(detail)) {
      throw new Error(
        "Instagram's unofficial username/password uploader received an HTML 404. Account credentials alone do not enable official publishing. Configure a Meta app and connect Instagram in Settings > Platforms."
      );
    }
    throw error;
  } finally {
    try {
      await rm(mediaDir, { recursive: true, force: true });
    } catch (error) {
      console.error(
        "[instagram-publisher] Could not remove temporary media:",
        error instanceof Error ? error.message : "unknown cleanup error"
      );
    }
  }
}
