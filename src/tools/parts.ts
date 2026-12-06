/**
 * The values of a design's `part` parameter, sorted by what they draw:
 * - print parts (`box`, `lid`): one part on z = 0 in its print orientation;
 * - layouts (`all`, `print`, `layout`; `assembled`, `assembly`): several parts at once;
 * - `asm_<name>`: one part alone in its position of use, for check_assembly and assembly views;
 * - `ref_<name>`: the user's object (a desk top, a cable, a jar) where the part meets it, never exported.
 */
import { UserError } from "../errors.js";
import type { DesignParameter } from "../openscad/engine.js";

/** Layout values that are a print plate: every print part on the bed. */
export const PLATE_VALUES = ["all", "print", "layout"];
/** Layout values that show the parts put together: not printable as one file. */
const ASSEMBLED_VALUES = ["assembled", "assembly"];

export interface PartGroups {
  /** The value that draws the print plate, if the list has one. */
  plate?: string;
  print: string[];
  asm: string[];
  ref: string[];
  /** Every value of the list, in its order. */
  all: string[];
}

export const isAsm = (v: string) => /^asm_/i.test(v);
export const isRef = (v: string) => /^ref_/i.test(v);

/** The design's `part` values, grouped; undefined when it has no string `part` with a list. */
export function partGroups(parameters: DesignParameter[]): PartGroups | undefined {
  const part = parameters.find((p) => p.name === "part");
  if (part?.type !== "string") return undefined;
  const all = [
    ...new Set((part.options ?? []).map((o) => o.value).filter((v): v is string => typeof v === "string")),
  ];
  if (all.length === 0) return undefined;
  const lower = (v: string) => v.toLowerCase();
  return {
    plate: all.find((v) => PLATE_VALUES.includes(lower(v))),
    print: all.filter(
      (v) =>
        !PLATE_VALUES.includes(lower(v)) && !ASSEMBLED_VALUES.includes(lower(v)) && !isAsm(v) && !isRef(v),
    ),
    asm: all.filter(isAsm),
    ref: all.filter(isRef),
    all,
  };
}

export const ASM_CONVENTION =
  'The convention: a string parameter `part` with a Customizer list, e.g. `part = "all"; // [all, box, lid, asm_box, asm_lid, ref_desk]`. "all" draws the print plate, a plain value draws that part alone on z = 0 in its print orientation, `asm_<name>` draws that part alone in its position of use (where it sits when assembled), and `ref_<name>` draws the user\'s object the part meets (a desk top, a cable, a jar) at its real place and size. Keep each part in one module and place it with a transform per value, so every value draws the same geometry.';

/** The groups, or an error that says how to add a `part` parameter. */
export function requireParts(parameters: DesignParameter[], need: string): PartGroups {
  const groups = partGroups(parameters);
  if (!groups) {
    throw new UserError(
      `${need} needs a string parameter \`part\` with a Customizer list of values. ${ASM_CONVENTION} Add it with update_design.`,
    );
  }
  return groups;
}
