/**
 * Builds the MCPB bundle for one-click install in Claude Desktop:
 *
 *   npm run bundle   →   build/openscad-mcp-v2-X.Y.Z.mcpb
 *
 * The folder build/mcpb/ is what goes into the bundle: manifest.json, icon.png, a minimal
 * package.json (ES module type and the version the server reports) and dist/index.js with every
 * dependency inlined (tsup.bundle.config.ts), so the bundle needs no node_modules, and dist/viewer.html,
 * the 3D viewer of show_model with three.js inlined (scripts/build-viewer.ts).
 */
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The mcpb CLI that validates the manifest and packs the folder; pinned so builds repeat. */
const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stage = path.join(root, "build", "mcpb");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const run = (args: string[]) => execFileSync(npx, args, { cwd: root, stdio: "inherit" });

const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
if (manifest.version !== pkg.version) {
  console.error(`manifest.json has version ${manifest.version}, package.json ${pkg.version}.`);
  process.exit(1);
}

await rm(stage, { recursive: true, force: true });
run(["tsup", "--config", "tsup.bundle.config.ts"]);
run(["tsx", "scripts/build-viewer.ts", path.join(stage, "dist", "viewer.html")]);
await copyFile(path.join(root, "manifest.json"), path.join(stage, "manifest.json"));
await copyFile(path.join(root, "assets", "icon.png"), path.join(stage, "icon.png"));
await writeFile(
  path.join(stage, "package.json"),
  `${JSON.stringify({ name: pkg.name, version: pkg.version, type: "module", private: true, license: pkg.license }, null, 2)}\n`,
);
await copyFile(path.join(root, "LICENSE"), path.join(stage, "LICENSE"));

const out = path.join(root, "build", `${pkg.name}-${pkg.version}.mcpb`);
await mkdir(path.dirname(out), { recursive: true });
await rm(out, { force: true });
run(["-y", MCPB_CLI, "pack", stage, out]);
console.log(`\nBundle: ${out}`);
