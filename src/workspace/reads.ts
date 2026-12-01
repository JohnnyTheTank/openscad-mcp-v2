/**
 * Files a design reads from outside its own folder. OpenSCAD lets code `include`/`use` any file it
 * can parse and `import`/`surface` any mesh, drawing or image on the machine, and what it reads can
 * reach the model through echo output and images. Nothing here blocks that (libraries and
 * multi-file projects need it); the result names such files, so the user can see them.
 *
 * A static look at the code: paths built at run time (`str(…)`) are not found.
 */
import os from "node:os";
import path from "node:path";
import { isInside } from "./paths.js";

const MAX_LISTED = 10;

/** The code without comments; string contents are kept, because import() paths are strings. */
function stripComments(code: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (inString) {
      out += c;
      if (c === "\\" && i + 1 < code.length) out += code[++i];
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && code[i + 1] === "/") {
      while (i < code.length && code[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      i = end < 0 ? code.length : end + 1;
      out += " ";
    } else out += c;
  }
  return out;
}

/** The paths named in include<>, use<>, import("…") and surface("…"), as written. */
export function namedFiles(code: string): string[] {
  const text = stripComments(code);
  const found: string[] = [];
  for (const m of text.matchAll(/\b(?:include|use)\s*<([^>\n]+)>/g)) found.push(m[1]!.trim());
  for (const m of text.matchAll(/\b(?:import|surface)\s*\(\s*(?:file\s*=\s*)?"([^"\n]+)"/g))
    found.push(m[1]!.trim());
  return [...new Set(found)];
}

/**
 * The named files that lie outside the design's folder: absolute and home paths always, relative
 * paths that climb out of the folder only for workspace designs (a linked file's project often
 * keeps shared files one folder up, and the user wrote that file).
 */
export function outsideReads(code: string, scadDir: string, linked: boolean): string[] {
  const out: string[] = [];
  for (const named of namedFiles(code)) {
    const home = named === "~" || named.startsWith("~/");
    const absolute = path.isAbsolute(named) || /^[A-Za-z]:[\\/]/.test(named);
    if (home || absolute) {
      out.push(home ? path.join(os.homedir(), named.slice(1)) : named);
    } else if (!linked && !isInside(scadDir, path.resolve(scadDir, named))) {
      out.push(named);
    }
  }
  return out.slice(0, MAX_LISTED);
}

/** One line for a result, or undefined when the design reads nothing from outside its folder. */
export function outsideReadsNote(files: string[]): string | undefined {
  if (files.length === 0) return undefined;
  return `Note: the code reads files outside the design's folder: ${files.join(", ")}. OpenSCAD lets code read any file it can parse or import, and what it reads can show up in echo output and images. Keep such paths only when the user wants them.`;
}
