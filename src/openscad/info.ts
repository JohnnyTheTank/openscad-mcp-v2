/** What the installed OpenSCAD is: version, library folders and the libraries found there. */
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { runOpenScad } from "./run.js";

export interface LibraryInfo {
  name: string;
  path: string;
  /** How a design pulls it in; only for libraries this server knows. */
  usage?: string;
}

export interface OpenScadInfo {
  version?: string;
  /** Manifold version when the fast backend is built in. */
  manifold?: string;
  libraryPaths: string[];
  libraries: LibraryInfo[];
  /** Folder for user-installed libraries. */
  userLibraryPath?: string;
}

/** Entry file that proves a folder is that library, and how designs use it. */
const KNOWN_LIBRARIES: Record<string, { marker: string; usage: string }> = {
  BOSL2: { marker: "std.scad", usage: "include <BOSL2/std.scad>" },
  BOSL: { marker: "constants.scad", usage: "include <BOSL/constants.scad> use <BOSL/shapes.scad>" },
  NopSCADlib: { marker: "lib.scad", usage: "include <NopSCADlib/lib.scad>" },
  MCAD: { marker: "involute_gears.scad", usage: "use <MCAD/boxes.scad>" },
  YAPP_Box: { marker: "YAPPgenerator_v3.scad", usage: "include <YAPP_Box/YAPPgenerator_v3.scad>" },
  "threads-scad": { marker: "threads.scad", usage: "use <threads-scad/threads.scad>" },
  Round_Anything: { marker: "polyround.scad", usage: "use <Round_Anything/polyround.scad>" },
  dotSCAD: { marker: "src", usage: "use <dotSCAD/src/…>" },
};

async function exists(p: string): Promise<boolean> {
  return stat(p).then(
    () => true,
    () => false,
  );
}

async function findLibraries(dirs: string[]): Promise<LibraryInfo[]> {
  const out: LibraryInfo[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.name.startsWith(".") || seen.has(e.name)) continue;
      const full = path.join(dir, e.name);
      // Follow symlinked library folders too.
      const isDir =
        e.isDirectory() ||
        (e.isSymbolicLink() &&
          (await stat(full).then(
            (s) => s.isDirectory(),
            () => false,
          )));
      if (!isDir) continue;
      const known = KNOWN_LIBRARIES[e.name];
      // The usage line is only offered when the folder really has the expected entry file.
      const usable = known && (await exists(path.join(full, known.marker)));
      seen.add(e.name);
      out.push({ name: e.name, path: full, ...(known && usable ? { usage: known.usage } : {}) });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Reads `--info`: the library search path is the indented block after "OpenSCAD library path:". */
export function parseInfo(text: string): Omit<OpenScadInfo, "libraries"> {
  const lines = text.split(/\r?\n/);
  const version = /^OpenSCAD Version: (\S+)/m.exec(text)?.[1];
  const manifold = /^Manifold version: (\S+)/m.exec(text)?.[1];
  const userLibraryPath = /^User Library Path: (.+)$/m.exec(text)?.[1]?.trim();
  const libraryPaths: string[] = [];
  const start = lines.findIndex((l) => /^OpenSCAD library path:/.test(l));
  if (start >= 0) {
    for (const l of lines.slice(start + 1)) {
      if (!/^\s+\S/.test(l)) break;
      libraryPaths.push(l.trim());
    }
  }
  return { version, manifold, libraryPaths, userLibraryPath };
}

const cache = new Map<string, Promise<OpenScadInfo>>();

/** For tests: forget what `--info` said. */
export const clearInfoCache = () => cache.clear();

/** Cached per executable for the life of the process, apart from the library scan. */
export async function getInfo(bin: string, signal?: AbortSignal): Promise<OpenScadInfo> {
  let base = cache.get(bin);
  if (!base) {
    base = (async () => {
      const run = await runOpenScad(bin, { args: ["--info"], timeoutMs: 30_000, signal });
      const parsed = parseInfo(`${run.stdout}\n${run.stderr}`);
      if (!parsed.version) {
        const v = await runOpenScad(bin, { args: ["--version"], timeoutMs: 15_000, signal });
        parsed.version = /OpenSCAD version (\S+)/i.exec(`${v.stdout}\n${v.stderr}`)?.[1];
      }
      return { ...parsed, libraries: [] };
    })();
    cache.set(bin, base);
    // A failed or cancelled probe must not stick.
    base.then(
      (info) => {
        if (!info.version) cache.delete(bin);
      },
      () => cache.delete(bin),
    );
  }
  const info = await base;
  // Libraries can be installed while the server runs, so they are looked up every time.
  return { ...info, libraries: await findLibraries(info.libraryPaths) };
}
