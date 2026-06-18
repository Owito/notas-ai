// Bundles main + preload (Node) and renderer (browser) with esbuild.
import { build } from "esbuild";

const common = { bundle: true, sourcemap: true, logLevel: "info" };

await Promise.all([
  // Main process (Electron/Node). Keep electron + native node deps external.
  build({
    ...common,
    entryPoints: ["src/main.ts"],
    outfile: "dist/main.js",
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["electron"],
  }),
  // Preload script (runs in a privileged context with access to electron).
  build({
    ...common,
    entryPoints: ["src/preload.ts"],
    outfile: "dist/preload.js",
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["electron"],
  }),
  // Renderer (browser). No node access; talks to main via the preload bridge.
  build({
    ...common,
    entryPoints: ["src/renderer.ts"],
    outfile: "public/renderer.js",
    platform: "browser",
    format: "iife",
    target: "chrome120",
  }),
]);

console.log("Build OK");
