import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

const projectRoot = resolve(import.meta.dirname, "..");
const sourceRoot = resolve(projectRoot, "clipper");
const outputRoot = resolve(sourceRoot, "dist");

await rm(outputRoot, { recursive: true, force: true });
await mkdir(resolve(outputRoot, "icons"), { recursive: true });

await build({
  entryPoints: {
    content: resolve(sourceRoot, "src/content.ts"),
    popup: resolve(sourceRoot, "src/popup.ts"),
  },
  bundle: true,
  format: "iife",
  outdir: outputRoot,
  target: "chrome120",
  minify: true,
  sourcemap: false,
  legalComments: "none",
});

await Promise.all([
  cp(resolve(sourceRoot, "manifest.json"), resolve(outputRoot, "manifest.json")),
  cp(resolve(sourceRoot, "popup.html"), resolve(outputRoot, "popup.html")),
  cp(resolve(sourceRoot, "popup.css"), resolve(outputRoot, "popup.css")),
  cp(resolve(projectRoot, "src-tauri/icons/32x32.png"), resolve(outputRoot, "icons/icon-32.png")),
  cp(resolve(projectRoot, "src-tauri/icons/128x128.png"), resolve(outputRoot, "icons/icon-128.png")),
]);

console.log(`AIShow Clipper built at ${outputRoot}`);
