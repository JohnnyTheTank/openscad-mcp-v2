/**
 * Checks on the code that OpenSCAD itself does not warn about (verified with 2026.10):
 * - a function or module of the design with the name of one in an `include`d library. `include`
 *   pastes the library into the design, so the design's definition replaces the library's own
 *   everywhere, also where the library calls it itself: a `function cumsum` broke BOSL2's
 *   `cuboid(rounding = …)` with nothing but warnings inside library files. (`use` keeps the
 *   library's own scope; unknown named arguments already get a warning from OpenSCAD.)
 * - BOSL2 gears without an explicit `profile_shift` in a design with more than one gear:
 *   `spur_gear` shifts by default ("auto") and `ring_gear` does not, so defaults may not mesh.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

export interface LintFinding {
  line: number;
  message: string;
}

/**
 * The code with comments and string contents blanked out by spaces: same length and line breaks,
 * so positions in it are positions in the code.
 */
export function stripCode(code: string): string {
  const out = code.split("");
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  while (i < code.length) {
    const c = code[i]!;
    const next = code[i + 1];
    if (c === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      const stop = end < 0 ? code.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      const stop = end < 0 ? code.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '"') {
      let k = i + 1;
      while (k < code.length && code[k] !== '"') k += code[k] === "\\" ? 2 : 1;
      blank(i + 1, Math.min(k, code.length));
      i = k + 1;
    } else {
      i++;
    }
  }
  return out.join("");
}

const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;

/** `include <…>` and `use <…>` statements; the file names are taken from the raw code. */
export function imports(code: string): { kind: "include" | "use"; file: string; line: number }[] {
  const out: { kind: "include" | "use"; file: string; line: number }[] = [];
  const stripped = stripCode(code);
  for (const m of code.matchAll(/\b(include|use)\s*<([^>\n]+)>/g)) {
    // Skip statements inside comments: the stripped code has no "<" there.
    if (stripped.slice(m.index, m.index + m[0].length) !== m[0]) continue;
    out.push({ kind: m[1] as "include" | "use", file: m[2]!.trim(), line: lineAt(code, m.index) });
  }
  return out;
}

/** Names of the functions and modules a file defines, with the line of each. */
export function definitions(code: string): { kind: "function" | "module"; name: string; line: number }[] {
  const stripped = stripCode(code);
  return [...stripped.matchAll(/\b(function|module)\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => ({
    kind: m[1] as "function" | "module",
    name: m[2]!,
    line: lineAt(stripped, m.index),
  }));
}

interface LibFile {
  mtimeMs: number;
  defs: Set<string>;
  includes: string[];
}

const cache = new Map<string, LibFile>();
/** Files read per lint: BOSL2's std.scad pulls in about 40. */
const MAX_FILES = 400;

/** Larger files are not library code (an include of a log or a mesh dump): skipped, not read. */
const MAX_LIB_BYTES = 2 * 1024 * 1024;

async function readLibFile(file: string): Promise<LibFile | undefined> {
  const st = await stat(file).catch(() => undefined);
  if (!st?.isFile() || st.size > MAX_LIB_BYTES) return undefined;
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit;
  const code = await readFile(file, "utf8").catch(() => undefined);
  if (code === undefined) return undefined;
  const entry: LibFile = {
    mtimeMs: st.mtimeMs,
    defs: new Set(definitions(code).map((d) => d.name)),
    // Only includes paste definitions into the including file.
    includes: imports(code)
      .filter((i) => i.kind === "include")
      .map((i) => i.file),
  };
  cache.set(file, entry);
  return entry;
}

/** OpenSCAD's lookup: next to the including file first, then the library folders. */
async function resolve(name: string, from: string, libraryPaths: string[]): Promise<string | undefined> {
  for (const dir of [from, ...libraryPaths]) {
    const full = path.resolve(dir, name);
    if (
      await stat(full).then(
        (s) => s.isFile(),
        () => false,
      )
    )
      return full;
  }
  return undefined;
}

/** Every definition that `include`s of the design bring in, with the file that defines it. */
async function includedDefinitions(
  code: string,
  dir: string,
  libraryPaths: string[],
): Promise<Map<string, { file: string; via: string }>> {
  const found = new Map<string, { file: string; via: string }>();
  const seen = new Set<string>();
  const queue: { file: string; via: string }[] = [];
  for (const inc of imports(code).filter((i) => i.kind === "include")) {
    const full = await resolve(inc.file, dir, libraryPaths);
    if (full) queue.push({ file: full, via: inc.file });
  }
  while (queue.length && seen.size < MAX_FILES) {
    const { file, via } = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const lib = await readLibFile(file);
    if (!lib) continue;
    for (const name of lib.defs) if (!found.has(name)) found.set(name, { file, via });
    for (const inc of lib.includes) {
      const full = await resolve(inc, path.dirname(file), libraryPaths);
      if (full && !seen.has(full)) queue.push({ file: full, via });
    }
  }
  return found;
}

/** "…/libraries/BOSL2/math.scad" → "BOSL2/math.scad" */
function shortName(file: string, libraryPaths: string[]): string {
  for (const dir of libraryPaths) {
    const rel = path.relative(dir, file);
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) return rel.split(path.sep).join("/");
  }
  return path.basename(file);
}

const GEAR_CALL = /\b(spur_gear|spur_gear2d|ring_gear|ring_gear2d|rack|rack2d)\s*\(/g;

/** The text between the parenthesis at `open` and its partner. */
function argumentsAt(code: string, open: number): string {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "(") depth++;
    else if (code[i] === ")" && --depth === 0) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}

export function gearFindings(code: string): LintFinding[] {
  const stripped = stripCode(code);
  if (!/\binclude\s*<BOSL2\/gears\.scad>/.test(code)) return [];
  const own = new Set(definitions(code).map((d) => d.name));
  const calls = [...stripped.matchAll(GEAR_CALL)].filter(
    // Not the design's own module of that name, and not its definition.
    (m) => !own.has(m[1]!) && !/\bmodule\s+$/.test(stripped.slice(Math.max(0, m.index - 10), m.index)),
  );
  if (calls.length < 2) return [];
  return calls
    .filter((m) => !/\bprofile_shift\s*=/.test(argumentsAt(stripped, m.index + m[0].length - 1)))
    .map((m) => ({
      line: lineAt(stripped, m.index),
      message: `${m[1]}() without \`profile_shift\`: BOSL2's spur_gear shifts gears with few teeth by default ("auto"), ring_gear and rack do not, so gears left at their defaults may not mesh. Pass \`profile_shift\` to every gear, from planetary_gears() or auto_profile_shift().`,
    }));
}

/** All findings for a design, sorted by line. Never throws: a lint that fails reports nothing. */
export async function lintDesign(code: string, dir: string, libraryPaths: string[]): Promise<LintFinding[]> {
  const out: LintFinding[] = [];
  try {
    const own = definitions(code);
    if (own.length && imports(code).some((i) => i.kind === "include")) {
      const included = await includedDefinitions(code, dir, libraryPaths);
      for (const d of own) {
        const lib = included.get(d.name);
        if (!lib) continue;
        const where = shortName(lib.file, libraryPaths);
        out.push({
          line: d.line,
          message: `${d.kind} ${d.name}() is also defined in ${where}${lib.via !== where ? ` (included through ${lib.via})` : ""}. An include pastes the library into the design, so this definition replaces the library's own everywhere, also where the library uses it itself. Rename it.`,
        });
      }
    }
    out.push(...gearFindings(code));
  } catch {
    return [];
  }
  return out.sort((a, b) => a.line - b.line);
}
