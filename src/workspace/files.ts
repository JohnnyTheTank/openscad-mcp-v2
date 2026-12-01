/** .scad files outside the workspace: finding them in a folder. Linking lives in designs.ts. */
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { type Config, expandHome } from "../config.js";
import { UserError } from "../errors.js";
import { isInside } from "./paths.js";

export const FIND_MAX_DEPTH = 3;
export const FIND_MAX_FILES = 200;

/** Folders that never hold a user's parts but can hold thousands of files. */
const SKIP = new Set(["node_modules", "Library", "Applications", "System"]);

export interface FoundFile {
  path: string;
  bytes: number;
  modified: string;
}

export interface FindResult {
  folder: string;
  files: FoundFile[];
  /** True when the limit stopped the search. */
  truncated: boolean;
  /** True when the workspace lies inside the folder and was left out. */
  skipped_workspace: boolean;
}

/**
 * The .scad files in a folder and its sub-folders (up to FIND_MAX_DEPTH levels), newest first.
 * Hidden folders, node_modules and the design workspace are left out.
 */
export async function findScadFiles(config: Pick<Config, "workspace">, folder: string): Promise<FindResult> {
  const given = expandHome(folder.trim());
  if (!path.isAbsolute(given)) {
    throw new UserError(
      `"${folder}" is not an absolute path. Pass the full path of a folder, e.g. "~/3d-print".`,
    );
  }
  const root = await realpath(given).catch(() => undefined);
  if (!root || !(await stat(root)).isDirectory()) throw new UserError(`There is no folder at ${given}.`);
  const workspace = await realpath(config.workspace).catch(() => path.resolve(config.workspace));
  if (isInside(workspace, root)) {
    throw new UserError(`${given} is the design workspace. list_designs lists its designs.`);
  }
  const files: FoundFile[] = [];
  let truncated = false;
  let skippedWorkspace = false;
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length >= FIND_MAX_FILES) {
        truncated = true;
        return;
      }
      if (e.name.startsWith(".")) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (full === workspace) {
          skippedWorkspace = true;
          continue;
        }
        if (depth < FIND_MAX_DEPTH && !SKIP.has(e.name)) await walk(full, depth + 1);
      } else if (e.isFile() && e.name.toLowerCase().endsWith(".scad")) {
        const s = await stat(full).catch(() => undefined);
        if (s) files.push({ path: full, bytes: s.size, modified: s.mtime.toISOString() });
      }
    }
  };
  await walk(root, 0);
  files.sort((a, b) => b.modified.localeCompare(a.modified));
  return { folder: root, files, truncated, skipped_workspace: skippedWorkspace };
}

/** The real path of a file, or undefined when it does not exist (any more). */
export const existingFile = (file: string) =>
  realpath(file).then(
    async (real) => ((await stat(real)).isFile() ? real : undefined),
    () => undefined,
  );
