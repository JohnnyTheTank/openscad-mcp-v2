/** Changes the default values of customizer parameters in the source text. */
import { UserError } from "../errors.js";
import { type ParamValue, toScadLiteral } from "../openscad/args.js";

export interface ParameterChange {
  name: string;
  from: string;
  to: string;
}

/** Index of the `;` that ends the value starting at `from`, skipping strings and brackets. */
function valueEnd(code: string, from: number): number {
  let depth = 0;
  let inString = false;
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (c === ";" && depth <= 0) return i;
    else if (c === "/" && (code[i + 1] === "/" || code[i + 1] === "*")) return -1;
  }
  return -1;
}

/**
 * Replaces the value of top-level assignments `name = value;` that stand before the first module
 * or function: the place where OpenSCAD's Customizer looks for parameters. Everything else,
 * including the comment after the value, stays as it is.
 */
export function rewriteParameters(
  code: string,
  values: Record<string, ParamValue>,
): { code: string; changes: ParameterChange[] } {
  const firstDefinition = /^[ \t]*(module|function)\b/m.exec(code);
  const head = firstDefinition ? firstDefinition.index : code.length;
  const edits: { start: number; end: number; text: string }[] = [];
  const changes: ParameterChange[] = [];
  for (const [name, value] of Object.entries(values)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`^${escaped}[ \\t]*=[ \\t]*`, "gm");
    const found = [...code.slice(0, head).matchAll(re)];
    if (found.length !== 1) {
      throw new UserError(
        found.length === 0
          ? `No top-level assignment "${name} = …;" was found before the first module. Change it with update_design.`
          : `"${name}" is assigned ${found.length} times at the top of the file. Change it with update_design.`,
      );
    }
    const start = found[0]!.index + found[0]![0].length;
    const end = valueEnd(code, start);
    if (end < 0) {
      throw new UserError(`The value of "${name}" could not be located. Change it with update_design.`);
    }
    const to = toScadLiteral(value);
    const from = code.slice(start, end).trim();
    if (from !== to) {
      edits.push({ start, end, text: to });
      changes.push({ name, from, to });
    }
  }
  let out = code;
  for (const e of edits.sort((a, b) => b.start - a.start))
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { code: out, changes };
}

/**
 * The top-level assignments `name = value;` before the first module or function, as name → value
 * text: the parameters as they stand in the source. A name assigned twice keeps the last value,
 * as in OpenSCAD.
 */
export function topLevelAssignments(code: string): Map<string, string> {
  const firstDefinition = /^[ \t]*(module|function)\b/m.exec(code);
  const head = code.slice(0, firstDefinition ? firstDefinition.index : code.length);
  const out = new Map<string, string>();
  for (const m of head.matchAll(/^[ \t]*([A-Za-z_$][\w$]*)[ \t]*=[ \t]*/gm)) {
    const start = m.index + m[0].length;
    const end = valueEnd(head, start);
    if (end >= 0) out.set(m[1]!, head.slice(start, end).trim());
  }
  return out;
}
