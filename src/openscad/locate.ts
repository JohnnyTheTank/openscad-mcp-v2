/** Finds the OpenSCAD executable: OPENSCAD_PATH first, then the usual places per operating system. */
import { constants } from "node:fs";
import { access, readdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

async function isExecutable(file: string): Promise<boolean> {
  // Windows runs only programs without a shell; a .cmd, .bat or script file fails at spawn.
  if (process.platform === "win32" && !/\.(com|exe)$/i.test(file)) return false;
  try {
    const s = await stat(file);
    if (!s.isFile()) return false;
    await access(file, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Looks a command name up on PATH (no shell involved). On Windows only programs count: spawn without
 * a shell refuses .cmd and .bat files, so a wrapper script found first would hide the real OpenSCAD.
 */
async function onPath(command: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const dirs = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? windowsExtensions(command) : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}

/** A command given with .com or .exe is taken as is; without, openscad.com comes before openscad.exe. */
export function windowsExtensions(command: string): string[] {
  return /\.(com|exe)$/i.test(command) ? [""] : [".com", ".exe"];
}

async function macCandidates(): Promise<string[]> {
  const out: string[] = [];
  for (const appsDir of ["/Applications", path.join(os.homedir(), "Applications")]) {
    const names = await readdir(appsDir).catch(() => [] as string[]);
    // "OpenSCAD.app" first, then versioned bundles such as "OpenSCAD-2021.01.app".
    const apps = names.filter((n) => /^OpenSCAD.*\.app$/i.test(n)).sort((a, b) => a.length - b.length);
    for (const app of apps) out.push(path.join(appsDir, app, "Contents", "MacOS", "OpenSCAD"));
  }
  return out;
}

function windowsCandidates(env: NodeJS.ProcessEnv): string[] {
  const roots = [
    env.ProgramFiles,
    env["ProgramFiles(x86)"],
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs"),
  ];
  const out: string[] = [];
  for (const root of roots) {
    if (!root) continue;
    for (const dir of ["OpenSCAD", "OpenSCAD (Nightly)"]) {
      // openscad.com is the console wrapper: it keeps stdout and stderr attached.
      out.push(path.join(root, dir, "openscad.com"), path.join(root, dir, "openscad.exe"));
    }
  }
  return out;
}

export interface OpenScadLocation {
  /** Executable to spawn. */
  bin: string;
  /** macOS only: the .app bundle the executable belongs to (for `open -a`). */
  appBundle?: string;
  /** How it was found. */
  source: "OPENSCAD_PATH" | "PATH" | "default location";
}

async function describe(bin: string, source: OpenScadLocation["source"]): Promise<OpenScadLocation> {
  const real = await realpath(bin).catch(() => bin);
  const m = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(real);
  return { bin, source, ...(m ? { appBundle: m[1] } : {}) };
}

/**
 * Returns the executable, or undefined when OpenSCAD is not installed. An OPENSCAD_PATH that
 * does not point to an executable is an error of its own (thrown), not a reason to guess.
 */
export async function locateOpenScad(
  explicit: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<OpenScadLocation | undefined> {
  if (explicit) {
    if (explicit.includes("/") || explicit.includes("\\")) {
      const abs = path.resolve(explicit);
      // Accept the .app bundle itself too.
      const inBundle = path.join(abs, "Contents", "MacOS", "OpenSCAD");
      if (/\.app\/?$/.test(abs) && (await isExecutable(inBundle))) return describe(inBundle, "OPENSCAD_PATH");
      if (await isExecutable(abs)) return describe(abs, "OPENSCAD_PATH");
      throw new Error(
        process.platform === "win32"
          ? `OPENSCAD_PATH points to "${explicit}", which is not an .exe or .com file (openscad.com in OpenSCAD's folder works best).`
          : `OPENSCAD_PATH points to "${explicit}", which is not an executable file.`,
      );
    }
    const found = await onPath(explicit, env);
    if (found) return describe(found, "OPENSCAD_PATH");
    throw new Error(`OPENSCAD_PATH names the command "${explicit}", which is not on PATH.`);
  }
  for (const command of ["openscad", "openscad-nightly"]) {
    const found = await onPath(command, env);
    if (found) return describe(found, "PATH");
  }
  const candidates =
    process.platform === "darwin"
      ? await macCandidates()
      : process.platform === "win32"
        ? windowsCandidates(env)
        : [
            "/usr/bin/openscad",
            "/usr/local/bin/openscad",
            "/snap/bin/openscad",
            "/var/lib/flatpak/exports/bin/org.openscad.OpenSCAD",
          ];
  for (const candidate of candidates) {
    if (await isExecutable(candidate)) return describe(candidate, "default location");
  }
  return undefined;
}
