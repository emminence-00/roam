import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "@remotion/renderer",
    "@remotion/compositor-win32-x64-msvc",
  ],
  outputFileTracingIncludes: {
    "/api/creatives/[id]/video": ["./.remotion/bundle/**/*"],
  },
  images: {
    unoptimized: true,
  },
  // Two dev servers on one checkout fight over the same build directory and
  // corrupt each other's manifests. Set NEXT_DIST_DIR to give a server its
  // own output directory.
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
