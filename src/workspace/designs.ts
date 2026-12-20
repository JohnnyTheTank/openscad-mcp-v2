/**
 * Designs on disk. One folder per design:
 *
 *   <workspace>/<slug>/<slug>.scad      the current code (what the OpenSCAD GUI shows)
 *   <workspace>/<slug>/design.json      metadata
 *   <workspace>/<slug>/versions/0001.scad + 0001.json   every saved state, append-only
 *   <workspace>/<slug>/renders/         latest PNGs
 *   <workspace>/<slug>/exports/         exported 3MF/STL files
 *
 * A linked design (link_file) is an existing .scad file outside the workspace that is edited where
 * it is: design.json names it in `file`, and the folder holds everything else as above. The server
 * writes outside the workspace only into such a file, and only after link_file named it.
 *
 * Every saved state is a version. Restoring copies an old version into a new one, so nothing is
 * ever overwritten. Changes made outside the server (typing in OpenSCAD's editor) are picked up
 * as a version of their own before the next write.
 */
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Config, expandHome } from "../config.js";
import { UserError } from "../errors.js";
import { type CodeChanges, describeChanges } from "./changes.js";
import { type DesignPaths, designPaths, designSlug, isInside, versionLabel } from "./paths.js";

export const MAX_CODE_BYTES = 1024 * 1024;

export type VersionSource = "create" | "link" | "update" | "restore" | "external-edit" | "set-parameters";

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
  /** Linked design: absolute path of the .scad file outside the workspace that is edited in place. */
  file?: string;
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

/** A file name next to `file` that nobody can have prepared: random, and created exclusively by the caller. */
export const scratchName = (file: string, suffix: string) =>
  path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(6).toString("hex")}.${suffix}`);

/**
 * Write to a temporary file in the same folder, then rename: readers never see half a file, and
 * OpenSCAD's automatic reload picks the new file up. An existing file keeps its permissions.
 * The temporary file has a random name and is created exclusively (`wx`), so a symlink placed
 * there by someone else (a linked file can lie in a shared folder) is never followed.
 */
export async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = scratchName(file, "tmp");
  const mode = await stat(file).then(
    (s) => s.mode & 0o7777,
    () => undefined,
  );
  try {
    await writeFile(tmp, content, { encoding: "utf8", flag: "wx" });
    if (mode !== undefined) await chmod(tmp, mode);
    await rename(tmp, file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") await rm(tmp, { force: true });
    throw e;
  }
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

/** OpenSCAD reads an argument that starts with "-" as an option, also a file name. */
const optionLike = (file: string) => path.basename(file).startsWith("-");

/** The linked file named in design.json, when it is a usable one (the file can be edited by hand). */
function linkedFile(meta: DesignMeta | undefined): string | undefined {
  const file = meta?.file;
  return typeof file === "string" && path.isAbsolute(file) && /\.scad$/i.test(file) && !optionLike(file)
    ? file
    : undefined;
}

/** A design's paths, with `scad` pointing at the linked file for a linked design. */
export async function resolvePaths(config: Pick<Config, "workspace">, name: string): Promise<DesignPaths> {
  const paths = designPaths(config, name);
  const file = linkedFile(await readJson<DesignMeta>(paths.meta));
  return file ? { ...paths, scad: file, linked: true } : paths;
}

const isFile = (file: string) =>
  stat(file).then(
    (s) => s.isFile(),
    () => false,
  );

/** Names of all designs: folders with their own .scad file, and linked designs (also when their file is gone). */
export async function listDesignNames(config: Pick<Config, "workspace">): Promise<string[]> {
  const entries = await readdir(config.workspace, { withFileTypes: true }).catch(() => []);
  const names: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith(".")) continue;
    const dir = path.join(config.workspace, e.name);
    if (
      (await isFile(path.join(dir, `${e.name}.scad`))) ||
      linkedFile(await readJson<DesignMeta>(path.join(dir, "design.json")))
    )
      names.push(e.name);
  }
  return names.sort();
}

async function notFound(config: Pick<Config, "workspace">, paths: DesignPaths): Promise<UserError> {
  const { slug } = paths;
  if (paths.linked) {
    return new UserError(
      `The file of design "${slug}" is gone: ${paths.scad}. If it was moved or renamed, link_file with name "${slug}" and the new path connects the design again; its versions are kept.`,
    );
  }
  const names = await listDesignNames(config);
  return new UserError(
    names.length
      ? `There is no design "${slug}". Existing designs: ${names.slice(0, 30).join(", ")}${names.length > 30 ? ", …" : ""}.`
      : `There is no design "${slug}", and the workspace is still empty. Use create_design first.`,
  );
}

/**
 * Writes a version as the next free number, at least `atLeast`. Version files are created
 * exclusively (`wx`): nothing overwrites a version, also not a second server process on the same
 * workspace or a design created again under a name whose versions/ folder is still there.
 */
async function writeVersion(
  paths: DesignPaths,
  atLeast: number,
  code: string,
  extra: Pick<VersionMeta, "source" | "note" | "restored_from" | "changes">,
): Promise<VersionMeta> {
  await mkdir(paths.versions, { recursive: true });
  let version = atLeast;
  for (const f of await readdir(paths.versions).catch(() => [] as string[])) {
    const m = /^(\d{4,})\.(?:scad|json)$/.exec(f);
    if (m) version = Math.max(version, Number(m[1]) + 1);
  }
  for (;;) {
    try {
      await writeFile(path.join(paths.versions, `${versionLabel(version)}.scad`), code, {
        encoding: "utf8",
        flag: "wx",
      });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      version++;
    }
  }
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
  await writeFile(
    path.join(paths.versions, `${versionLabel(version)}.json`),
    `${JSON.stringify(meta, null, 2)}\n`,
    { encoding: "utf8", flag: "wx" },
  );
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
 * The design's code, or undefined when its file does not exist. Only regular .scad files of at most
 * MAX_CODE_BYTES are read: design.json and the workspace can be changed by hand or synced from
 * elsewhere, and a symlink there must not hand another file (a key, a config) to the model. A
 * workspace design's file must really lie in the workspace; a linked design's file must really be
 * a .scad file.
 */
async function readScad(config: Pick<Config, "workspace">, paths: DesignPaths): Promise<string | undefined> {
  const real = await realpath(paths.scad).catch(() => undefined);
  if (!real) return undefined;
  const refuse = (why: string) =>
    new UserError(`The file of design "${paths.slug}" (${paths.scad}) ${why}, so it is not read.`);
  if (paths.linked) {
    if (path.extname(real).toLowerCase() !== ".scad")
      throw refuse("points to a file that is not a .scad file");
  } else if (!isInside(await realWorkspace(config), real)) {
    throw refuse("points outside the design workspace");
  }
  const s = await stat(real);
  if (!s.isFile()) throw refuse("is not a regular file");
  if (s.size > MAX_CODE_BYTES) throw refuse("is larger than 1 MB");
  return readFile(real, "utf8");
}

/**
 * Loads a design and brings its history up to date: a .scad file that differs from the latest
 * version (edited in OpenSCAD's editor, or a folder made by hand) is saved as a new version.
 */
async function load(
  config: Pick<Config, "workspace">,
  name: string,
): Promise<Design & { external?: VersionMeta }> {
  const paths = await resolvePaths(config, name);
  const code = await readScad(config, paths);
  if (code === undefined) throw await notFound(config, paths);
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
  const paths = await resolvePaths(config, name);
  const code = await readScad(config, paths);
  if (code === undefined) throw await notFound(config, paths);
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
      (await stat(paths.scad).then(
        () => true,
        () => false,
      )) ||
      (await resolvePaths(config, input.name)).linked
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
      version: saved.version,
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
  /** A note, or a function called after `code` (so it can describe what the code function did). */
  note?: string | (() => string | undefined);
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
    await writeAtomic(design.paths.scad, code).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EACCES" && e.code !== "EPERM" && e.code !== "EROFS") throw e;
      throw new UserError(
        `${design.paths.scad} cannot be written (${e.code}). The file is replaced through a temporary file next to it, so its folder must be writable too. Ask the user to fix the permissions, or create_design a copy in the workspace.`,
      );
    });
    const saved = await writeVersion(design.paths, design.meta.version + 1, code, {
      source: input.source,
      note: typeof input.note === "function" ? input.note() : input.note,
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
  /** The file lies outside the workspace and is edited where it is. */
  linked?: true;
  /** A linked design whose file is gone. */
  missing?: true;
}

/** All designs, most recently changed first. Reads metadata only, so nothing is snapshotted here. */
export async function listDesigns(config: Pick<Config, "workspace">): Promise<DesignSummary[]> {
  const out: DesignSummary[] = [];
  for (const slug of await listDesignNames(config)) {
    const paths = await resolvePaths(config, slug);
    const meta = await readJson<DesignMeta>(paths.meta);
    const s = await stat(paths.scad).catch(() => undefined);
    if (!s && !paths.linked) continue;
    out.push({
      name: slug,
      ...(meta?.description ? { description: meta.description } : {}),
      version: meta?.version ?? 0,
      // The file's own time wins: it also reflects edits made in OpenSCAD's editor.
      updated_at: s?.mtime.toISOString() ?? meta?.updated_at ?? "",
      created_at: meta?.created_at ?? s?.birthtime.toISOString() ?? "",
      path: paths.scad,
      ...(paths.linked ? { linked: true as const } : {}),
      ...(paths.linked && !s ? { missing: true as const } : {}),
    });
  }
  return out.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function ensureWorkspace(config: Pick<Config, "workspace">): Promise<void> {
  await mkdir(config.workspace, { recursive: true });
}

export interface LinkResult extends SaveResult {
  /** "linked": a new design; "already_linked": the file was linked before; "relinked": a linked design whose file was gone now points to this file. */
  status: "linked" | "already_linked" | "relinked";
}

/** The real path of an existing .scad file given by the client; refuses everything else. */
export async function resolveScadFile(input: string): Promise<string> {
  const given = expandHome(input.trim());
  if (!path.isAbsolute(given)) {
    throw new UserError(
      `"${input}" is not an absolute path. Pass the full path of the .scad file, e.g. "/Users/me/parts/knob.scad".`,
    );
  }
  const real = await realpath(given).catch(() => undefined);
  if (!real)
    throw new UserError(`There is no file at ${given}. find_scad_files lists .scad files in a folder.`);
  const s = await stat(real);
  if (!s.isFile())
    throw new UserError(`${given} is not a file. find_scad_files lists the .scad files in a folder.`);
  if (path.extname(real).toLowerCase() !== ".scad") {
    throw new UserError(`${given} is not an OpenSCAD file. Only .scad files can be linked.`);
  }
  if (optionLike(real)) {
    throw new UserError(
      `${given} starts with "-", which OpenSCAD reads as an option instead of a file name. Rename the file (e.g. without the dash) and link it again.`,
    );
  }
  if (s.size > MAX_CODE_BYTES) throw new UserError(`${given} is larger than 1 MB.`);
  return real;
}

/** The workspace's real path (the workspace may itself be reached through a symlink, like /tmp on macOS). */
const realWorkspace = (config: Pick<Config, "workspace">) =>
  realpath(config.workspace).catch(() => path.resolve(config.workspace));

/**
 * Makes an existing .scad file outside the workspace a design that is edited where it is. Version 1
 * keeps the file as it was found. Linking a file again returns its design; linking a design whose
 * file is gone to a new path connects it again.
 */
export async function linkDesign(
  config: Pick<Config, "workspace">,
  input: { path: string; name?: string; description?: string },
): Promise<LinkResult> {
  const file = await resolveScadFile(input.path);
  const workspace = await realWorkspace(config);
  if (isInside(workspace, file)) {
    const first = path.relative(workspace, file).split(path.sep)[0];
    throw new UserError(
      `${file} lies in the design workspace${first ? ` (design "${first}")` : ""}. Workspace designs are used by their name; link_file is for files outside it.`,
    );
  }
  for (const d of await listDesigns(config)) {
    if (d.linked && d.path === file) {
      const design = await readDesign(config, d.name);
      const versions = await listVersions(design.paths);
      return { ...design, saved: versions[versions.length - 1]!, status: "already_linked" };
    }
  }
  const slug = designSlug(input.name?.trim() || path.basename(file, path.extname(file)));
  const paths = designPaths(config, slug);
  return locked(paths.dir, async () => {
    const existing = await readJson<DesignMeta>(paths.meta);
    const linked = linkedFile(existing);
    const hasOwnFile = await isFile(paths.scad);
    if (hasOwnFile || (existing && !linked)) {
      throw new UserError(
        `A design named "${slug}" already exists in the workspace. Pass another \`name\` for the linked file.`,
      );
    }
    const code = await readFile(file, "utf8");
    checkCode(code);
    if (existing && linked) {
      if (await isFile(linked)) {
        throw new UserError(
          `The name "${slug}" is taken by a design linked to ${linked}. Pass another \`name\`.`,
        );
      }
      // The design's file is gone: connect the design to the new file.
      const versions = await listVersions(paths);
      const latest = versions[versions.length - 1];
      const meta: DesignMeta = {
        ...existing,
        ...(input.description ? { description: input.description } : {}),
        file,
        version: Math.max(existing.version, latest?.version ?? 0),
      };
      let saved = latest;
      if (!latest || latest.sha256 !== sha256(code)) {
        saved = await writeVersion(paths, meta.version + 1, code, {
          source: "link",
          note: `Linked again from ${file}`,
        });
        meta.version = saved.version;
        meta.updated_at = saved.created_at;
      }
      await writeMeta(paths, meta);
      return { paths: { ...paths, scad: file, linked: true }, meta, code, saved: saved!, status: "relinked" };
    }
    await mkdir(paths.dir, { recursive: true });
    const saved = await writeVersion(paths, 1, code, { source: "link", note: `Linked from ${file}` });
    const meta: DesignMeta = {
      name: slug,
      ...(input.description ? { description: input.description } : {}),
      created_at: saved.created_at,
      updated_at: saved.created_at,
      version: saved.version,
      file,
    };
    await writeMeta(paths, meta);
    return { paths: { ...paths, scad: file, linked: true }, meta, code, saved, status: "linked" };
  });
}
