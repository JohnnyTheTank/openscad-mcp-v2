/** Changes the default values of customizer parameters in the source text. */
import { UserError } from "../errors.js";
import { type ParamValue, toScadLiteral } from "../openscad/args.js";
import { stripCode } from "../openscad/lint.js";

export interface ParameterChange {
  name: string;
  from: string;
  to: string;
}

/** A slider range in the comment after a value, widened or refined so the new value lies on it. */
export interface RangeChange {
  name: string;
  from: string;
  to: string;
}

const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
/** The Customizer's slider: `// [min:max]` or `// [min:step:max]` right after the value. */
const SLIDER = new RegExp(
  String.raw`^([ \t]*\/\/[ \t]*)\[[ \t]*(${NUM})[ \t]*:[ \t]*(${NUM})[ \t]*(?::[ \t]*(${NUM})[ \t]*)?\]`,
);

/** Decimals of a number, at most 6: a value like 1/3 must not ask for a step of 1e-16, which is 0. */
const decimals = (v: number) => Math.min(6, (String(v).split(".")[1] ?? "").length);
const clean = (v: number) => Number(v.toFixed(10));
const onStep = (offset: number, step: number) => {
  const k = offset / step;
  return Math.abs(k - Math.round(k)) < 1e-6;
};

/**
 * The slider text that lets the Customizer select `value`: the range widened to include it, and a
 * finer step (0.1, 0.01 …, from the decimals of the value and the range) when it falls between two
 * steps. Undefined when the slider already reaches the value. A two-number range has a step of 1.
 */
export function fitSlider(
  min: number,
  step: number | undefined,
  max: number,
  value: number,
): string | undefined {
  // A reversed or zero-step slider is the author's own business; leave it alone.
  if (min > max || (step !== undefined && !(step > 0))) return undefined;
  const lo = Math.min(min, value);
  const hi = Math.max(max, value);
  const s = step ?? 1;
  const fits = (st: number) => onStep(value - lo, st) && onStep(min - lo, st);
  if (lo === min && hi === max && fits(s)) return undefined;
  if (fits(s)) return step === undefined ? `[${lo}:${hi}]` : `[${lo}:${step}:${hi}]`;
  const finer = clean(10 ** -Math.max(decimals(value), decimals(min), decimals(s), 1));
  return `[${lo}:${finer}:${hi}]`;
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
 * Where the parameters end: the first module or function definition, comments and strings not
 * counted (a header comment may well say "module: …").
 */
function parameterHead(stripped: string): number {
  const firstDefinition = /^[ \t]*(module|function)\b/m.exec(stripped);
  return firstDefinition ? firstDefinition.index : stripped.length;
}

/**
 * Replaces the value of top-level assignments `name = value;` that stand before the first module
 * or function: the place where OpenSCAD's Customizer looks for parameters. A number whose slider
 * comment (`// [min:step:max]`) does not reach it gets that range fitted (`fitSlider`); everything
 * else stays as it is.
 */
export function rewriteParameters(
  code: string,
  values: Record<string, ParamValue>,
): { code: string; changes: ParameterChange[]; ranges: RangeChange[] } {
  // Matched in the code without comments and strings (same positions): an assignment inside a
  // comment is not one, as for OpenSCAD.
  const stripped = stripCode(code);
  const head = parameterHead(stripped);
  const edits: { start: number; end: number; text: string }[] = [];
  const changes: ParameterChange[] = [];
  const ranges: RangeChange[] = [];
  for (const [name, value] of Object.entries(values)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`^[ \\t]*${escaped}[ \\t]*=[ \\t]*`, "gm");
    const found = [...stripped.slice(0, head).matchAll(re)];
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
    // A number off its slider: widen the range or refine the step, so the Customizer can show it.
    const slider = typeof value === "number" ? SLIDER.exec(code.slice(end + 1)) : null;
    if (slider && typeof value === "number") {
      const [whole, lead, a, b, c] = slider;
      const [min, step, max] =
        c === undefined ? [Number(a), undefined, Number(b)] : [Number(a), Number(b), Number(c)];
      const fitted = fitSlider(min, step, max, value);
      if (fitted) {
        const at = end + 1 + lead!.length;
        edits.push({ start: at, end: end + 1 + whole.length, text: fitted });
        ranges.push({ name, from: whole.slice(lead!.length), to: fitted });
      }
    }
  }
  let out = code;
  for (const e of edits.sort((a, b) => b.start - a.start))
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { code: out, changes, ranges };
}

/**
 * The top-level assignments `name = value;` before the first module or function, as name → value
 * text: the parameters as they stand in the source. A name assigned twice keeps the last value,
 * as in OpenSCAD.
 */
export function topLevelAssignments(code: string): Map<string, string> {
  const stripped = stripCode(code);
  const limit = parameterHead(stripped);
  const head = code.slice(0, limit);
  const out = new Map<string, string>();
  for (const m of stripped.slice(0, limit).matchAll(/^[ \t]*([A-Za-z_$][\w$]*)[ \t]*=[ \t]*/gm)) {
    const start = m.index + m[0].length;
    const end = valueEnd(head, start);
    if (end >= 0) out.set(m[1]!, head.slice(start, end).trim());
  }
  return out;
}
