/**
 * Designs on disk. One folder per design:
 *
 *   <workspace>/<slug>/<slug>.scad      the current code (what the OpenSCAD GUI shows)
 *   <workspace>/<slug>/design.json      metadata
 *   <workspace>/<slug>/versions/0001.scad + 0001.json   every saved state, append-only
 *   <workspace>/<slug>/renders/         latest PNGs
 *   <workspace>/<slug>/exports/         exported 3MF/STL files
 *
 * Every saved state is a version. Restoring copies an old version into a new one, so nothing is
 * ever overwritten. Changes made outside the server (typing in OpenSCAD's editor) are picked up
 * as a version of their own before the next write.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Config } from "../config.js";
import { UserError } from "../errors.js";
import { type CodeChanges, describeChanges } from "./changes.js";
import { type DesignPaths, designPaths, versionLabel } from "./paths.js";

export const MAX_CODE_BYTES = 1024 * 1024;

export type VersionSource = "create" | "update" | "restore" | "external-edit" | "set-parameters";

export interface VersionMeta {
  version: number;
  created_at: string;
  source: VersionSource;
  note?: string;
  sha256: string;
  bytes: number;
  lines: number;
  /** For source "restore": the version whose code was brought back. */
  restored_from?: number;
  /** For source "external-edit": what changed against the latest version before it. */
  changes?: CodeChanges & { against_version: number };
}

export interface DesignMeta {
  name: string;
  description?: string;
  created_at: string;
  updated_at: string;
  /** Number of the latest version. */
  version: number;
}

export interface Design {
  paths: DesignPaths;
  meta: DesignMeta;
  code: string;
}

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const lineCount = (text: string) => (text === "" ? 0 : text.replace(/\r?\n$/, "").split(/\r?\n/).length);
const now = () => new Date().toISOString();

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

/** Write to a temporary file in the same folder, then rename: readers never see half a file. */
export async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  await writeFile(tmp, content, "utf8");
  await rename(tmp, file);
}

const locks = new Map<string, Promise<unknown>>();

/** Serializes writes per key (a design's folder, a state file), so two tool calls cannot interleave. */
export function locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const next = previous.then(fn, fn);
  const tail = next.catch(() => undefined);
  locks.set(key, tail);
  void tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return next;
}

function checkCode(code: string): void {
  if (!code.trim()) throw new UserError("The code is empty.");
  if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) {
    throw new UserError("The code is larger than 1 MB. Move large point lists into smaller modules.");
  }
  if (code.includes("\u0000")) throw new UserError("The code contains NUL characters.");
}

export async function listDesignNames(config: Pick<Config, "workspace">): Promise<string[]> {
  const entries = await readdir(config.workspace, { withFileTypes: true }).catch(() => []);
  const names: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith(".")) continue;
    const scad = path.join(config.workspace, e.name, `${e.name}.scad`);
    if (
      await stat(scad).then(
        (s) => s.isFile(),
        () => false,
      )
    )
      names.push(e.name);
  }
  return names.sort();
}

async function notFound(config: Pick<Config, "workspace">, slug: string): Promise<UserError> {
  const names = await listDesignNames(config);
  return new UserError(
    names.length
      ? `There is no design "${slug}". Existing designs: ${names.slice(0, 30).join(", ")}${names.length > 30 ? ", …" : ""}.`
      : `There is no design "${slug}", and the workspace is still empty. Use create_design first.`,
  );
}

async function writeVersion(
  paths: DesignPaths,
  version: number,
  code: string,
  extra: Pick<VersionMeta, "source" | "note" | "restored_from" | "changes">,
): Promise<VersionMeta> {
  await mkdir(paths.versions, { recursive: true });
  const meta: VersionMeta = {
    version,
    created_at: now(),
    source: extra.source,
    ...(extra.note ? { note: extra.note } : {}),
    ...(extra.restored_from ? { restored_from: extra.restored_from } : {}),
    ...(extra.changes ? { changes: extra.changes } : {}),
    sha256: sha256(code),
    bytes: Buffer.byteLength(code, "utf8"),
    lines: lineCount(code),
  };
  const base = path.join(paths.versions, versionLabel(version));
  await writeFile(`${base}.scad`, code, "utf8");
  await writeFile(`${base}.json`, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  return meta;
}

async function writeMeta(paths: DesignPaths, meta: DesignMeta): Promise<void> {
  await writeAtomic(paths.meta, `${JSON.stringify(meta, null, 2)}\n`);
}

export async function listVersions(paths: DesignPaths): Promise<VersionMeta[]> {
  const files = await readdir(paths.versions).catch(() => [] as string[]);
  const metas: VersionMeta[] = [];
  for (const f of files.filter((n) => /^\d{4,}\.json$/.test(n)).sort()) {
    const m = await readJson<VersionMeta>(path.join(paths.versions, f));
    if (m && typeof m.version === "number") metas.push(m);
  }
  return metas.sort((a, b) => a.version - b.version);
}

export async function readVersion(
  paths: DesignPaths,
  version: number,
): Promise<{ meta: VersionMeta; code: string }> {
  const base = path.join(paths.versions, versionLabel(version));
  const meta = await readJson<VersionMeta>(`${base}.json`);
  const code = await readFile(`${base}.scad`, "utf8").catch(() => undefined);
  if (!meta || code === undefined) {
    const known = (await listVersions(paths)).map((v) => v.version);
    throw new UserError(
      `Design "${paths.slug}" has no version ${version}. Versions: ${known.length ? `${known[0]}–${known[known.length - 1]}` : "none"}.`,
    );
  }
  return { meta, code };
}

/** What the file on disk changed against a saved version. Keeping the file as a version never depends on it. */
async function changesSince(
  paths: DesignPaths,
  version: number,
  code: string,
): Promise<VersionMeta["changes"]> {
  try {
    const before = await readFile(path.join(paths.versions, `${versionLabel(version)}.scad`), "utf8");
    return { against_version: version, ...describeChanges(before, code) };
  } catch {
    return undefined;
  }
}

/**
 * Loads a design and brings its history up to date: a .scad file that differs from the latest
 * version (edited in OpenSCAD's editor, or a folder made by hand) is saved as a new version.
 */
async function load(
  config: Pick<Config, "workspace">,
  name: string,
): Promise<Design & { external?: VersionMeta }> {
  const paths = designPaths(config, name);
  const code = await readFile(paths.scad, "utf8").catch(() => undefined);
  if (code === undefined) throw await notFound(config, paths.slug);
  let meta = await readJson<DesignMeta>(paths.meta);
  const versions = await listVersions(paths);
  const latest = versions[versions.length - 1];
  if (!meta) {
    const s = await stat(paths.scad);
    meta = {
      name: paths.slug,
      created_at: s.birthtime.toISOString(),
      updated_at: s.mtime.toISOString(),
      version: latest?.version ?? 0,
    };
  }
  // The version files are the truth for the counter.
  meta.version = Math.max(meta.version, latest?.version ?? 0);
  let external: VersionMeta | undefined;
  if (!latest || latest.sha256 !== sha256(code)) {
    external = await writeVersion(paths, meta.version + 1, code, {
      source: "external-edit",
      note: latest ? "Changed outside the MCP server" : "Imported from an existing file",
      changes: latest ? await changesSince(paths, latest.version, code) : undefined,
    });
    meta.version = external.version;
    meta.updated_at = external.created_at;
    await writeMeta(paths, meta);
  }
  return { paths, meta, code, ...(external ? { external } : {}) };
}

export function readDesign(
  config: Pick<Config, "workspace">,
  name: string,
): Promise<Design & { external?: VersionMeta }> {
  const { dir } = designPaths(config, name);
  return locked(dir, () => load(config, name));
}

/**
 * The current code as it is on disk, without bringing the history up to date. For plain reads
 * (the design resource): a change typed in OpenSCAD stays unrecorded until a tool works on the
 * design, and that tool's result then reports it.
 */
export async function readDesignCode(config: Pick<Config, "workspace">, name: string): Promise<string> {
  const paths = designPaths(config, name);
  const code = await readFile(paths.scad, "utf8").catch(() => undefined);
  if (code === undefined) throw await notFound(config, paths.slug);
  return code;
}

export interface SaveResult extends Design {
  /** The version this call created. */
  saved: VersionMeta;
  /** Set when changes made outside the server were found and kept as their own version first. */
  external?: VersionMeta;
}

export function createDesign(
  config: Pick<Config, "workspace">,
  input: { name: string; code: string; description?: string },
): Promise<SaveResult> {
  const paths = designPaths(config, input.name);
  return locked(paths.dir, async () => {
    checkCode(input.code);
    if (
      await stat(paths.scad).then(
        () => true,
        () => false,
      )
    ) {
      throw new UserError(
        `A design named "${paths.slug}" already exists. Change it with update_design, or pick another name.`,
      );
    }
    await mkdir(paths.dir, { recursive: true });
    await writeAtomic(paths.scad, input.code);
    const saved = await writeVersion(paths, 1, input.code, { source: "create", note: input.description });
    const meta: DesignMeta = {
      name: paths.slug,
      ...(input.description ? { description: input.description } : {}),
      created_at: saved.created_at,
      updated_at: saved.created_at,
      version: 1,
    };
    await writeMeta(paths, meta);
    return { paths, meta, code: input.code, saved };
  });
}

export interface TextEdit {
  old_string: string;
  new_string: string;
  replace_all?: boolean;
}

/** Applies exact-text replacements in order. Each `old_string` must be found, and be unique unless `replace_all`. */
export function applyEdits(code: string, edits: TextEdit[]): string {
  let out = code;
  edits.forEach((edit, i) => {
    const label = `Edit ${i + 1}`;
    if (!edit.old_string) throw new UserError(`${label}: old_string is empty.`);
    if (edit.old_string === edit.new_string)
      throw new UserError(`${label}: old_string and new_string are equal.`);
    const count = out.split(edit.old_string).length - 1;
    if (count === 0) {
      throw new UserError(
        `${label}: old_string was not found in the current code (whitespace and line breaks must match exactly). Read the code with get_design, or send the full code instead.`,
      );
    }
    if (count > 1 && !edit.replace_all) {
      throw new UserError(
        `${label}: old_string occurs ${count} times. Add surrounding lines to make it unique, or set replace_all.`,
      );
    }
    out = edit.replace_all
      ? out.split(edit.old_string).join(edit.new_string)
      : out.replace(edit.old_string, () => edit.new_string);
  });
  return out;
}

export interface SaveInput {
  name: string;
  /** New full code, or a function of the current code (edits, parameter changes, a restore). */
  code: string | ((current: string, design: Design) => string | Promise<string>);
  source: Exclude<VersionSource, "create" | "external-edit">;
  note?: string;
  restored_from?: number;
  description?: string;
}

/** Replaces the current code and records the new state as a version. */
export function saveDesign(config: Pick<Config, "workspace">, input: SaveInput): Promise<SaveResult> {
  const { dir } = designPaths(config, input.name);
  return locked(dir, async () => {
    const design = await load(config, input.name);
    const code = typeof input.code === "string" ? input.code : await input.code(design.code, design);
    checkCode(code);
    if (code === design.code) {
      throw new UserError(
        input.source === "restore"
          ? "The design already has exactly this code. Nothing was changed."
          : "The new code is identical to the current code. Nothing was saved.",
      );
    }
    await writeAtomic(design.paths.scad, code);
    const saved = await writeVersion(design.paths, design.meta.version + 1, code, {
      source: input.source,
      note: input.note,
      restored_from: input.restored_from,
    });
    const meta: DesignMeta = {
      ...design.meta,
      ...(input.description ? { description: input.description } : {}),
      updated_at: saved.created_at,
      version: saved.version,
    };
    await writeMeta(design.paths, meta);
    return {
      paths: design.paths,
      meta,
      code,
      saved,
      ...(design.external ? { external: design.external } : {}),
    };
  });
}

export interface DesignSummary {
  name: string;
  description?: string;
  version: number;
  updated_at: string;
  created_at: string;
  path: string;
}

/** All designs, most recently changed first. Reads metadata only, so nothing is snapshotted here. */
export async function listDesigns(config: Pick<Config, "workspace">): Promise<DesignSummary[]> {
  const out: DesignSummary[] = [];
  for (const slug of await listDesignNames(config)) {
    const paths = designPaths(config, slug);
    const meta = await readJson<DesignMeta>(paths.meta);
    const s = await stat(paths.scad).catch(() => undefined);
    if (!s) continue;
    out.push({
      name: slug,
      ...(meta?.description ? { description: meta.description } : {}),
      version: meta?.version ?? 0,
      // The file's own time wins: it also reflects edits made in OpenSCAD's editor.
      updated_at: s.mtime.toISOString(),
      created_at: meta?.created_at ?? s.birthtime.toISOString(),
      path: paths.scad,
    });
  }
  return out.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function ensureWorkspace(config: Pick<Config, "workspace">): Promise<void> {
  await mkdir(config.workspace, { recursive: true });
}
