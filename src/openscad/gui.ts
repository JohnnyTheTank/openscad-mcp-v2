/**
 * Shows a design in the OpenSCAD GUI. OpenSCAD has no remote control, so this relies on two
 * things: starting it with the file, and its setting "Design → Automatic Reload and Preview",
 * which makes the window follow every change to the file.
 *
 * Verified on macOS with OpenSCAD 2026.10.11:
 * - The setting is the boolean `design.autoReload` in the preferences domain org.openscad.OpenSCAD.
 *   Written before OpenSCAD starts, it is honoured; a running OpenSCAD ignores outside changes.
 * - Cold start: `open -a OpenSCAD.app --args file.scad`. Without `--args`, a cold start shows the
 *   welcome dialog and drops the file.
 * - Running instance: `open -a OpenSCAD.app file.scad` opens the file in a new window; doing it
 *   again opens a second window for the same file. Hence the record of what was opened.
 * - Files replaced by rename (how this server writes) are picked up by the automatic reload.
 * - OpenSCAD keeps the files it opened or saved last in `recentFileList` (newest first), and
 *   writes it the moment a file is opened (`defaults export` shows it at once). No permission is
 *   needed to read it, unlike window titles (Accessibility or Screen Recording).
 * - When the editor has unsaved changes and the file changes on disk, OpenSCAD asks whether to
 *   reload. "No" keeps the editor's text and does not ask again; saving it later overwrites the
 *   server's state, which stays in the history and is reported as an external edit.
 */
import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { OpenScadLocation } from "./locate.js";

export const MAC_PREFS_DOMAIN = "org.openscad.OpenSCAD";
export const MAC_AUTORELOAD_KEY = "design.autoReload";
export const AUTORELOAD_MENU = "Design → Automatic Reload and Preview";

export type AutoReload = "on" | "off" | "unknown";

export interface CommandResult {
  code: number | null;
  stdout: string;
}

/** The operating-system side, replaceable in tests. */
export interface GuiSystem {
  platform: NodeJS.Platform;
  home: string;
  /** Runs a command to completion (argument array, no shell). */
  run(command: string, args: string[]): Promise<CommandResult>;
  /** Starts a detached process and returns its pid. */
  spawnDetached(command: string, args: string[]): Promise<number | undefined>;
  isAlive(pid: number): boolean;
  readText(file: string): Promise<string | undefined>;
  writeText(file: string, text: string): Promise<void>;
}

export const realSystem: GuiSystem = {
  platform: process.platform,
  home: os.homedir(),
  run: (command, args) =>
    new Promise((resolve) => {
      execFile(command, args, { timeout: 15_000, windowsHide: true }, (err, stdout) => {
        const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
        resolve({ code, stdout: String(stdout ?? "") });
      });
    }),
  spawnDetached: (command, args) =>
    new Promise((resolve) => {
      try {
        const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: false });
        child.on("error", () => resolve(undefined));
        child.on("spawn", () => {
          child.unref();
          resolve(child.pid);
        });
      } catch {
        resolve(undefined);
      }
    }),
  isAlive: (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      // EPERM: the process exists but belongs to someone else.
      return (e as NodeJS.ErrnoException).code === "EPERM";
    }
  },
  readText: (file) => readFile(file, "utf8").catch(() => undefined),
  writeText: async (file, text) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
  },
};

/** Linux: Qt keeps the settings in an INI file. */
const linuxConf = (sys: GuiSystem) => path.join(sys.home, ".config", "OpenSCAD", "OpenSCAD.conf");

/** Reads `autoReload` from the `[design]` section of OpenSCAD.conf. */
export function iniAutoReload(text: string): AutoReload {
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = /^\[(.+)\]$/.exec(line);
    if (head) section = head[1]!;
    else if (section === "design") {
      const m = /^autoReload\s*=\s*(\S+)/.exec(line);
      if (m) return m[1] === "true" ? "on" : "off";
    }
  }
  return "off";
}

/** Sets `autoReload=true` in the `[design]` section, adding the section when it is missing. */
export function iniEnableAutoReload(text: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === "[design]");
  if (start < 0) return `${text.replace(/\s*$/, "")}${text.trim() ? "\n\n" : ""}[design]\nautoReload=true\n`;
  let end = lines.findIndex((l, i) => i > start && /^\[.+\]$/.test(l.trim()));
  if (end < 0) end = lines.length;
  const at = lines.findIndex((l, i) => i > start && i < end && /^autoReload\s*=/.test(l.trim()));
  if (at >= 0) lines[at] = "autoReload=true";
  else lines.splice(start + 1, 0, "autoReload=true");
  return lines.join("\n");
}

export async function readAutoReload(sys: GuiSystem = realSystem): Promise<AutoReload> {
  if (sys.platform === "darwin") {
    const r = await sys.run("defaults", ["read", MAC_PREFS_DOMAIN, MAC_AUTORELOAD_KEY]);
    // A missing key exits with 1: the setting was never switched on.
    if (r.code !== 0) return "off";
    return /^(1|true|yes)$/i.test(r.stdout.trim()) ? "on" : "off";
  }
  if (sys.platform === "linux") {
    const text = await sys.readText(linuxConf(sys));
    return text === undefined ? "off" : iniAutoReload(text);
  }
  return "unknown";
}

/** Switches the setting on. Only useful while OpenSCAD is not running. */
async function enableAutoReload(sys: GuiSystem): Promise<boolean> {
  if (sys.platform === "darwin") {
    const r = await sys.run("defaults", ["write", MAC_PREFS_DOMAIN, MAC_AUTORELOAD_KEY, "-bool", "true"]);
    return r.code === 0;
  }
  if (sys.platform === "linux") {
    const file = linuxConf(sys);
    try {
      await sys.writeText(file, iniEnableAutoReload((await sys.readText(file)) ?? ""));
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** Pids of running OpenSCAD GUI processes that belong to this installation. */
export async function runningPids(sys: GuiSystem, location: OpenScadLocation): Promise<number[]> {
  if (sys.platform === "win32") return [];
  const pattern = location.appBundle ? `${location.appBundle}/Contents/MacOS/` : location.bin;
  const r = await sys.run("pgrep", ["-f", pattern]);
  if (r.code !== 0) return [];
  const pids = r.stdout
    .split(/\s+/)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  if (pids.length === 0) return pids;
  // The server's own command-line renders run the same binary: they are not a window. They are
  // the ones with an output file (`-o`); without `ps` every match counts.
  const ps = await sys.run("ps", ["-o", "pid=,args=", "-p", pids.join(",")]);
  if (ps.code !== 0) return pids;
  const renders = new Set<number>();
  for (const line of ps.stdout.split("\n")) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m && /(^|\s)(-o|--export-format)(\s|=|$)/.test(m[2]!)) renders.add(Number(m[1]));
  }
  return pids.filter((p) => !renders.has(p));
}

interface GuiState {
  /** Absolute .scad path → the OpenSCAD process that shows it. */
  opened: Record<string, { pid: number; at: string }>;
}

export async function readState(sys: GuiSystem, file: string): Promise<GuiState> {
  try {
    const parsed = JSON.parse((await sys.readText(file)) ?? "") as GuiState;
    if (parsed && typeof parsed.opened === "object" && parsed.opened) return parsed;
  } catch {
    /* start fresh */
  }
  return { opened: {} };
}

export interface OpenResult {
  /** "opened": a window was opened. "already_open": this server opened it before and that OpenSCAD still runs. */
  status: "opened" | "already_open" | "failed";
  started_openscad: boolean;
  auto_reload: AutoReload;
  /** True when this call switched the automatic reload on. */
  enabled_auto_reload: boolean;
  /** What the user has to do, if anything. */
  hint?: string;
  error?: string;
}

export interface OpenOptions {
  location: OpenScadLocation;
  /** Absolute path of the .scad file. */
  file: string;
  /** Where the record of opened files is kept. */
  stateFile: string;
  /** May the automatic reload be switched on in OpenSCAD's settings? */
  managePrefs: boolean;
  /** Open a window even when the record says the file is already shown. */
  reopen?: boolean;
  system?: GuiSystem;
}

export const RELOAD_HINT = `Automatic reload is off in OpenSCAD, so the window will not follow changes. Switch on "${AUTORELOAD_MENU}" once in OpenSCAD's menu; OpenSCAD remembers it.`;

export async function openInGui(opts: OpenOptions): Promise<OpenResult> {
  const sys = opts.system ?? realSystem;
  const { location, file } = opts;
  const state = await readState(sys, opts.stateFile);
  const pids = await runningPids(sys, location);
  // Forget windows of processes that are gone.
  for (const [f, entry] of Object.entries(state.opened)) {
    const alive = sys.platform === "darwin" ? pids.includes(entry.pid) : sys.isAlive(entry.pid);
    if (!alive) delete state.opened[f];
  }
  const save = () =>
    sys.writeText(opts.stateFile, `${JSON.stringify(state, null, 2)}\n`).catch(() => undefined);

  const mac = sys.platform === "darwin" && location.appBundle;
  // On macOS every window lives in one process; elsewhere each file gets a process of its own.
  const appRunning = mac ? pids.length > 0 : false;

  let autoReload = await readAutoReload(sys);
  let enabled = false;
  // A running OpenSCAD on macOS keeps its own copy of the settings and would ignore the change.
  if (autoReload === "off" && opts.managePrefs && !(mac && appRunning)) {
    enabled = await enableAutoReload(sys);
    if (enabled) autoReload = "on";
  }
  const hint =
    autoReload === "off"
      ? RELOAD_HINT
      : autoReload === "unknown"
        ? `Make sure "${AUTORELOAD_MENU}" is switched on in OpenSCAD, so the window follows changes.`
        : undefined;
  const base = { auto_reload: autoReload, enabled_auto_reload: enabled, ...(hint ? { hint } : {}) };

  if (state.opened[file] && !opts.reopen) {
    // Bring OpenSCAD to the front; a second window for the same file would only confuse.
    if (mac) await sys.run("open", ["-a", location.appBundle!]);
    await save();
    return { status: "already_open", started_openscad: false, ...base };
  }

  if (mac) {
    const args = appRunning ? ["-a", location.appBundle!, file] : ["-a", location.appBundle!, "--args", file];
    const r = await sys.run("open", args);
    if (r.code !== 0) {
      return {
        status: "failed",
        started_openscad: false,
        ...base,
        error: `"open" exited with ${r.code}.`,
      };
    }
    let pid = appRunning ? pids[0] : undefined;
    // A cold start needs a moment until the process shows up.
    for (let i = 0; pid === undefined && i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      pid = (await runningPids(sys, location))[0];
    }
    if (pid !== undefined) state.opened[file] = { pid, at: new Date().toISOString() };
    await save();
    return { status: "opened", started_openscad: !appRunning, ...base };
  }

  // Windows: openscad.com is the console wrapper; the GUI is the .exe next to it.
  const gui = sys.platform === "win32" ? location.bin.replace(/\.com$/i, ".exe") : location.bin;
  const pid = await sys.spawnDetached(gui, [file]);
  if (pid === undefined) {
    return { status: "failed", started_openscad: false, ...base, error: `Could not start ${gui}.` };
  }
  state.opened[file] = { pid, at: new Date().toISOString() };
  await save();
  return { status: "opened", started_openscad: true, ...base };
}

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const xmlDecode = (t: string) =>
  t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#"
      ? String.fromCodePoint(
          e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)),
        )
      : (XML_ENTITIES[e] ?? m),
  );

/** The `recentFileList` array of a preferences domain exported as XML (`defaults export … -`). */
export function plistRecentFiles(xml: string): string[] {
  const m = /<key>recentFileList<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(xml);
  if (!m) return [];
  return [...m[1]!.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((s) => xmlDecode(s[1]!));
}

/**
 * Splits a list value of a Qt INI file: `a, b` or `"a, with comma", b`. Qt escapes characters
 * outside Latin-1 as \xNNNN and writes `@Invalid()` for an empty list.
 */
export function qtIniList(value: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  let started = false;
  const v = value.trim();
  if (!v || v === "@Invalid()") return [];
  for (let i = 0; i < v.length; i++) {
    const c = v[i]!;
    if (c === "\\" && i + 1 < v.length) {
      const n = v[i + 1]!;
      const hex = n === "x" ? /^[0-9a-fA-F]{1,4}/.exec(v.slice(i + 2)) : null;
      if (hex) {
        cur += String.fromCodePoint(Number.parseInt(hex[0], 16));
        i += 1 + hex[0].length;
      } else {
        cur += n === "n" ? "\n" : n === "t" ? "\t" : n;
        i++;
      }
      started = true;
    } else if (c === '"') {
      quoted = !quoted;
      started = true;
    } else if (c === "," && !quoted) {
      out.push(cur.trim());
      cur = "";
      started = false;
    } else {
      if (started || c !== " ") cur += c;
      if (c !== " ") started = true;
    }
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

/** Reads `recentFileList` from the `[General]` section of OpenSCAD.conf. */
export function iniRecentFiles(text: string): string[] {
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = /^\[(.+)\]$/.exec(line);
    if (head) section = head[1]!;
    else if (section === "General") {
      const m = /^recentFileList\s*=(.*)$/.exec(line);
      if (m) return qtIniList(m[1]!);
    }
  }
  return [];
}

/**
 * The files OpenSCAD opened or saved last, newest first, as OpenSCAD recorded them (they may no
 * longer exist). `undefined` where the list cannot be read (Windows keeps it in the registry).
 */
export async function readRecentFiles(sys: GuiSystem = realSystem): Promise<string[] | undefined> {
  if (sys.platform === "darwin") {
    const r = await sys.run("defaults", ["export", MAC_PREFS_DOMAIN, "-"]);
    return r.code === 0 ? plistRecentFiles(r.stdout) : [];
  }
  if (sys.platform === "linux") {
    const text = await sys.readText(linuxConf(sys));
    return text === undefined ? [] : iniRecentFiles(text);
  }
  return undefined;
}

/**
 * Records that a file is shown by a running OpenSCAD the server did not start it for (the user
 * opened it), so open_in_openscad brings that window forward instead of opening a second one.
 */
export async function markOpened(
  sys: GuiSystem,
  stateFile: string,
  file: string,
  pid: number,
): Promise<void> {
  const state = await readState(sys, stateFile);
  state.opened[file] = { pid, at: new Date().toISOString() };
  await sys.writeText(stateFile, `${JSON.stringify(state, null, 2)}\n`).catch(() => undefined);
}
