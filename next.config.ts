import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const nextConfig = (phase: string): NextConfig => ({
  serverExternalPackages: [
    "@remotion/vercel",
    "@remotion/renderer",
    "@remotion/compositor-win32-x64-msvc",
    "@vercel/sandbox",
    "instagram-publisher",
  ],
  outputFileTracingIncludes: {
    "/api/creatives/[id]/video": [
      "./.remotion/bundle/**/*",
      "./public/audio/**/*",
    ],
    "/api/platforms": ["./node_modules/instagram-publisher/**/*"],
    "/api/creatives/[id]/publish": [
      "./node_modules/instagram-publisher/**/*",
    ],
  },
  images: {
    unoptimized: true,
  },
  // Keep development and production build artifacts from overwriting each other.
  // NEXT_DIST_DIR can still isolate multiple dev servers on the same checkout.
  distDir:
    process.env.NEXT_DIST_DIR ||
    (phase === PHASE_DEVELOPMENT_SERVER ? ".next-dev" : ".next"),
});

export default nextConfig;
