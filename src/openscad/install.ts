/**
 * Getting OpenSCAD and BOSL2 onto the machine: the install hints of check_setup and
 * `openscad-mcp-v2 --install-bosl2`. The server itself never installs anything; only the CLI
 * subcommand writes, after a yes on the terminal or `--yes`.
 */
import { spawn } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import type { Config } from "../config.js";
import { getInfo } from "./info.js";
import { locateOpenScad, type OpenScadLocation } from "./locate.js";

export const SNAPSHOTS_URL = "https://openscad.org/downloads.html#snapshots";
export const BREW_SNAPSHOT = "brew install --cask openscad@snapshot";
export const BOSL2_REPO = "https://github.com/BelfrySCAD/BOSL2.git";
/** The default branch of BOSL2 as a zip, for machines without git. */
export const BOSL2_ZIP = "https://github.com/BelfrySCAD/BOSL2/archive/refs/heads/master.zip";
export const INSTALL_BOSL2_COMMAND = "npx -y openscad-mcp-v2 --install-bosl2";

/** How to get the development snapshot on this operating system, as one sentence. */
function snapshotInstall(platform: NodeJS.Platform): string {
  if (platform === "darwin") return `\`${BREW_SNAPSHOT}\` (Homebrew), or the .dmg from ${SNAPSHOTS_URL}`;
  if (platform === "win32")
    return `the installer from ${SNAPSHOTS_URL} (the 2021.01 release on the main download page is too old)`;
  return `the AppImage from ${SNAPSHOTS_URL} (distribution packages are usually the 2021.01 release, which is too old); make it executable (\`chmod +x\`) and put it on PATH as \`openscad\`, or set OPENSCAD_PATH to it`;
}

/** No OpenSCAD found at all. */
export function installHint(platform: NodeJS.Platform = process.platform): string {
  return `OpenSCAD was not found. Install the development snapshot: ${snapshotInstall(platform)}. Or set OPENSCAD_PATH to the executable in the MCP server configuration.`;
}

/** OpenSCAD found, but without the Manifold backend: 2021.01 or an old build. */
export function oldOpenScadHint(
  platform: NodeJS.Platform,
  location: OpenScadLocation,
  version: string,
): string {
  const head = `OpenSCAD ${version} has no Manifold backend (the 2021.01 release or an old build): full renders take seconds to minutes, and images fall back to the quick preview, which can show holes that are not in the model. Install a development snapshot (2024 or newer): ${snapshotInstall(platform)}.`;
  if (location.source === "OPENSCAD_PATH") return `${head} Then point OPENSCAD_PATH at the snapshot.`;
  if (platform === "darwin" && location.appBundle && path.basename(location.appBundle) === "OpenSCAD.app")
    return `${head} The old ${location.appBundle} is in the way, because the snapshot installs under the same name: remove it first (\`brew uninstall --cask openscad\` if Homebrew installed it, otherwise move it to the Trash).`;
  return `${head} If ${location.bin} stays installed, set OPENSCAD_PATH to the snapshot's executable, so this one is not picked first.`;
}

/** BOSL2 is missing: where it goes and the two ways to put it there. */
export function bosl2Hint(libraryDir: string | undefined): string {
  const target = libraryDir ? path.join(libraryDir, "BOSL2") : undefined;
  return `BOSL2 is not installed (optional; designs use it for rounded edges, screw holes and threads). Install it with \`${INSTALL_BOSL2_COMMAND}\`${target ? `, or: git clone --depth 1 ${BOSL2_REPO} "${target}"` : ""}.`;
}

export interface GitResult {
  /** Exit code; undefined when git could not be started at all. */
  code?: number;
  output: string;
}

/** Runs git with an argument array, never through a shell. */
export type GitRunner = (args: string[]) => Promise<GitResult>;

export const runGit: GitRunner = (args) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn("git", args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const timer = setTimeout(() => child.kill(), 300_000);
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ output: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, output });
    });
  });

/** Asks a yes/no question on the terminal; without a terminal the answer is no. */
export async function askOnTerminal(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^\s*y(es)?\s*$/i.test(await rl.question(question));
  } finally {
    rl.close();
  }
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

export interface InstallBosl2Options {
  config: Config;
  out: (text: string) => void;
  /** `--yes`: install without asking. */
  yes: boolean;
  confirm?: (question: string) => Promise<boolean>;
  git?: GitRunner;
  platform?: NodeJS.Platform;
}

/**
 * `openscad-mcp-v2 --install-bosl2`: clones BOSL2 into the user library folder that OpenSCAD
 * reports. Writes only after a yes (or `--yes`) and never over an existing folder. Returns the
 * exit code.
 */
export async function installBosl2({
  config,
  out,
  yes,
  confirm = askOnTerminal,
  git = runGit,
  platform = process.platform,
}: InstallBosl2Options): Promise<number> {
  let location: OpenScadLocation | undefined;
  try {
    location = await locateOpenScad(config.openscadPath);
  } catch (e) {
    out(`${(e as Error).message} BOSL2 goes into OpenSCAD's library folder, so OpenSCAD comes first.`);
    return 1;
  }
  if (!location) {
    out(`${installHint(platform)}\nBOSL2 goes into OpenSCAD's library folder, so OpenSCAD comes first.`);
    return 1;
  }
  const info = await getInfo(location.bin);
  const installed = info.libraries.find((l) => l.name === "BOSL2" && l.usage);
  if (installed) {
    out(`BOSL2 is already installed in ${installed.path}. Nothing to do.`);
    return 0;
  }
  const libraryDir = info.userLibraryPath ?? info.libraryPaths[0];
  if (!libraryDir) {
    out(`OpenSCAD at ${location.bin} reports no library folder, so there is no place for BOSL2.`);
    return 1;
  }
  const target = path.join(libraryDir, "BOSL2");
  if (await exists(target)) {
    out(
      `${target} exists but has no std.scad, so it is not a complete BOSL2. Remove or rename it, then run this again.`,
    );
    return 1;
  }

  out(`BOSL2 (${BOSL2_REPO}, latest version) goes into ${target}, OpenSCAD's user library folder.`);
  if (!yes && !(await confirm("Install it there? [y/N] "))) {
    out("Nothing installed. To install without the question, run it with --yes.");
    return 1;
  }

  await mkdir(libraryDir, { recursive: true });
  const r = await git(["clone", "--depth", "1", "--quiet", BOSL2_REPO, target]);
  if (r.code === undefined) {
    out(
      `git could not be started (${r.output.trim()}). Install git and run this again, or download ${BOSL2_ZIP}, unpack it and rename the folder BOSL2-master to ${target}.`,
    );
    return 1;
  }
  if (r.code !== 0 || !(await exists(path.join(target, "std.scad")))) {
    out(`git clone failed (exit code ${r.code}):\n${r.output.trim()}`);
    return 1;
  }
  out(
    `BOSL2 is installed in ${target}. Designs use it with include <BOSL2/std.scad>; get_guidelines lists it from now on. To update it later: git -C "${target}" pull`,
  );
  return 0;
}
