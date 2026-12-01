/** Design names and paths. Everything a tool touches stays inside the workspace folder. */
import path from "node:path";
import type { Config } from "../config.js";
import { UserError } from "../errors.js";

const MAX_SLUG = 64;

/**
 * Turns a design name into its folder and file name: lower-case letters, digits and dashes.
 * "Wandhalter Besen 28mm" → "wandhalter-besen-28mm". Path separators and dots cannot survive.
 */
export function designSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    // Combining marks left over from decomposed umlauts and accents.
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
  if (!slug) {
    throw new UserError(
      `"${name}" is not usable as a design name. Use letters, digits and dashes, e.g. "broom-holder-28mm".`,
    );
  }
  return slug;
}

/** True when `candidate` is `root` or inside it. Both must be absolute and resolved. */
export function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Joins path segments below the workspace and refuses anything that would leave it. */
export function inWorkspace(config: Pick<Config, "workspace">, ...segments: string[]): string {
  const full = path.resolve(config.workspace, ...segments);
  if (!isInside(config.workspace, full) || full === config.workspace) {
    throw new UserError("That path is outside the design workspace.");
  }
  return full;
}

export interface DesignPaths {
  slug: string;
  /** The design's folder in the workspace: metadata, versions, renders, exports. */
  dir: string;
  /** <dir>/<slug>.scad, or for a linked design the absolute path of the user's file outside the workspace. */
  scad: string;
  /** True when the .scad file is an existing file linked with link_file and edited where it is. */
  linked: boolean;
  /** <dir>/design.json */
  meta: string;
  versions: string;
  renders: string;
  exports: string;
}

export function designPaths(config: Pick<Config, "workspace">, name: string): DesignPaths {
  const slug = designSlug(name);
  const dir = inWorkspace(config, slug);
  return {
    slug,
    dir,
    scad: path.join(dir, `${slug}.scad`),
    linked: false,
    meta: path.join(dir, "design.json"),
    versions: path.join(dir, "versions"),
    renders: path.join(dir, "renders"),
    exports: path.join(dir, "exports"),
  };
}

/** OpenSCAD runs inside the folder of the .scad file, so relative include<> and use<> resolve as in the GUI. */
export const scadDir = (paths: Pick<DesignPaths, "scad">) => path.dirname(paths.scad);
export const scadFileName = (paths: Pick<DesignPaths, "scad">) => path.basename(paths.scad);

/** Server-side state that is not a design (dot folders are never listed as designs). */
export const stateDir = (config: Pick<Config, "workspace">) => path.join(config.workspace, ".openscad-mcp");

/** "0007" for version 7: version files sort by name. */
export const versionLabel = (version: number) => String(version).padStart(4, "0");
