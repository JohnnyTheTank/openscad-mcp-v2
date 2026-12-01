/** Builds OpenSCAD command lines. Every value ends up as its own argv entry; nothing passes a shell. */

export type ParamValue = number | boolean | string | ParamValue[];
export type Params = Record<string, ParamValue>;

const NAME_RE = /^\$?[A-Za-z_][A-Za-z0-9_]*$/;

export class ParamError extends Error {
  override name = "ParamError";
}

/** An OpenSCAD literal for a typed value. Strings are quoted and escaped, so they stay data. */
export function toScadLiteral(value: ParamValue, depth = 0): string {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ParamError("Numbers must be finite.");
    return String(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") {
    if (value.length > 2000) throw new ParamError("String values may have at most 2000 characters.");
    const escaped = value
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\t/g, "\\t");
    return `"${escaped}"`;
  }
  if (Array.isArray(value)) {
    if (depth > 3) throw new ParamError("Lists may be nested at most 4 levels deep.");
    if (value.length > 500) throw new ParamError("Lists may have at most 500 entries.");
    return `[${value.map((v) => toScadLiteral(v, depth + 1)).join(", ")}]`;
  }
  throw new ParamError("Values must be numbers, booleans, strings or lists of those.");
}

/** `-D name=value` pairs for parameter overrides. */
export function defineArgs(params: Params | undefined): string[] {
  const out: string[] = [];
  for (const [name, value] of Object.entries(params ?? {})) {
    if (!NAME_RE.test(name)) {
      throw new ParamError(`"${name}" is not a valid OpenSCAD variable name.`);
    }
    out.push("-D", `${name}=${toScadLiteral(value)}`);
  }
  return out;
}

/** Checks the model and collects console output without computing geometry; output goes to stdout. */
export function validateArgs(file: string, params?: Params): string[] {
  return ["-o", "-", "--export-format", "echo", ...defineArgs(params), file];
}

/** Camera rotations [x, y, z] in degrees, as in OpenSCAD's View menu. FRONT looks along +Y. */
export const VIEWS = {
  iso: [55, 0, 25],
  front: [90, 0, 0],
  back: [90, 0, 180],
  // Checked against a block with a label on every side: rotation z = 90 looks at the +X side.
  left: [90, 0, 270],
  right: [90, 0, 90],
  top: [0, 0, 0],
  bottom: [180, 0, 0],
  iso_back: [55, 0, 205],
} as const satisfies Record<string, readonly [number, number, number]>;

export type ViewName = keyof typeof VIEWS;
export const VIEW_NAMES = Object.keys(VIEWS) as ViewName[];

/** What each view shows, so the model can map image directions to model axes. */
export const VIEW_CAPTIONS: Record<ViewName, string> = {
  iso: "iso: from the front right, above. +X runs to the lower right, +Y to the upper right, +Z up.",
  iso_back: "iso_back: from the back left, above. +X runs to the upper left, +Y to the lower left, +Z up.",
  front: "front: looking along +Y at the front (−Y) side. +X is right, +Z is up.",
  back: "back: looking along −Y at the back (+Y) side. +X is left, +Z is up.",
  left: "left: looking along +X at the left (−X) side. +Y is left, +Z is up.",
  right: "right: looking along −X at the right (+X) side. +Y is right, +Z is up.",
  top: "top: looking down. +X is right, +Y is up.",
  bottom: "bottom: looking up at the underside. +X is right, +Y is down.",
};

export type RenderMode = "preview" | "render";

export interface ImageOptions {
  file: string;
  out: string;
  view: ViewName;
  mode: RenderMode;
  size: [number, number];
  colorScheme: string;
  params?: Params;
}

export function imageArgs(o: ImageOptions): string[] {
  const [rx, ry, rz] = VIEWS[o.view];
  return [
    "-o",
    o.out,
    `--imgsize=${o.size[0]},${o.size[1]}`,
    // translate 0,0,0 + rotation + distance 0: --viewall and --autocenter then frame the model.
    `--camera=0,0,0,${rx},${ry},${rz},0`,
    "--autocenter",
    "--viewall",
    // Axis-aligned views are easier to measure without perspective.
    `--projection=${o.view.startsWith("iso") ? "p" : "o"}`,
    `--colorscheme=${o.colorScheme}`,
    "--view=axes,scales",
    // --render takes an optional value: written bare, it would swallow the next argument.
    ...(o.mode === "render" ? ["--render=true"] : []),
    ...defineArgs(o.params),
    o.file,
  ];
}

export type ExportFormat = "3mf" | "stl";

export interface ExportOptions {
  file: string;
  out: string;
  format: ExportFormat;
  summaryFile: string;
  title?: string;
  params?: Params;
}

/** A full render into one file plus the geometry summary (bounding box, facets) as JSON. */
export function exportArgs(o: ExportOptions): string[] {
  return [
    "-o",
    o.out,
    // --export-format applies to every -o of a call, so each call writes exactly one file.
    "--export-format",
    o.format === "stl" ? "binstl" : "3mf",
    "--summary",
    "all",
    "--summary-file",
    o.summaryFile,
    ...(o.format === "3mf" && o.title ? ["-O", `export-3mf/meta-data-title=${o.title}`] : []),
    ...defineArgs(o.params),
    o.file,
  ];
}

/** Exports the customizer parameters of a file as JSON to stdout. */
export function paramArgs(file: string): string[] {
  return ["-o", "-", "--export-format", "param", file];
}
