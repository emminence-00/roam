import { bundle } from "@remotion/bundler";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDir, "..");
const outputDir = join(projectRoot, ".remotion", "bundle");

await mkdir(dirname(outputDir), { recursive: true });
await rm(outputDir, { recursive: true, force: true });

await bundle({
  entryPoint: join(projectRoot, "remotion", "index.ts"),
  outDir: outputDir,
  rootDir: projectRoot,
  publicDir: join(projectRoot, "remotion", "public"),
});

console.log(`Remotion bundle ready: ${outputDir}`);
