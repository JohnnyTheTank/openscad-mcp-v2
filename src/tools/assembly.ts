/**
 * check_assembly: whether the parts of a design fit together and fit the user's object. Every
 * `asm_*` and `ref_*` value of the `part` parameter is rendered into its own STL, and every pair
 * is intersected from those meshes (fast with Manifold: an import is no CSG), so the design needs
 * no hand-written overlap check.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as z from "zod/v4";
import type { Config } from "../config.js";
import { UserError } from "../errors.js";
import { boxGap, contactPatches, type Nearest, nearest } from "../mesh/distance.js";
import type { Mesh } from "../mesh/stl.js";
import type { Params, ViewName } from "../openscad/args.js";
import {
  type BuildOutcome,
  buildModel,
  type DesignRef,
  formatValidation,
  type Geometry,
  meshOfScad,
  type RenderOutcome,
  readParameters,
  renderScadViews,
  type Section,
  sceneScad,
  sectionFit,
  type Validation,
} from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { isEmptyModel, MAX_VARIANTS } from "./analyze.js";
import { designName, externalNote, validationData } from "./designs.js";
import { briefGeometry, mm, placeText, sheetSummary } from "./geometry.js";
import { ASM_CONVENTION, isAsm, isRef, requireParts } from "./parts.js";
import { duration, inBatches, paramsArg, READ, result, safe, type ToolEnv } from "./util.js";

/** At most this many asm_ and ref_ values per call: each is a full render, and pairs grow fast. */
export const MAX_ASSEMBLY_PARTS = 12;
/** Gaps up to this size are measured; beyond it a pair is just "apart". */
export const MAX_GAP_MM = 5;
/** Closer than this, two meshes touch. */
const TOUCH_MM = 1e-3;
/** Renders and intersections running at the same time. */
const PARALLEL = 3;

/** A part of the assembly rendered into an STL in the scene folder. */
export interface BuiltPart {
  value: string;
  /** File name inside the scene folder. */
  file: string;
  built: BuildOutcome;
}

/** Renders every value into `dir`, `p<index>.stl`, with `part` set to that value. */
export async function buildParts(
  bin: string,
  design: DesignRef,
  config: Pick<Config, "renderTimeoutMs">,
  opts: { dir: string; values: string[]; params?: Params; signal?: AbortSignal },
): Promise<BuiltPart[]> {
  await mkdir(opts.dir, { recursive: true });
  return inBatches(
    opts.values.map((value, i) => ({ value, file: `p${i}.stl` })),
    PARALLEL,
    async ({ value, file }) => ({
      value,
      file,
      built: await buildModel(bin, design, config, {
        out: path.join(opts.dir, file),
        format: "stl",
        params: { ...opts.params, part: value },
        signal: opts.signal,
      }),
    }),
  );
}

/** The values to check: the ones asked for, or every asm_ and ref_ value. */
export function assemblyValues(all: string[], wanted: string[] | undefined): string[] {
  const values = wanted ? [...new Set(wanted)] : all.filter((v) => isAsm(v) || isRef(v));
  for (const v of values) {
    if (!all.includes(v)) {
      throw new UserError(`"${v}" is not a value of the \`part\` parameter. Its values: ${all.join(", ")}.`);
    }
    if (!isAsm(v) && !isRef(v)) {
      throw new UserError(
        `"${v}" is not an asm_ or ref_ value. An assembly is checked from values that draw a part in its position of use (asm_<name>) or the user's object (ref_<name>). ${ASM_CONVENTION}`,
      );
    }
  }
  if (!values.some(isAsm)) {
    throw new UserError(
      `The \`part\` parameter has no asm_ value${wanted ? " among the chosen parts" : ""}, so there is no assembly to check. ${ASM_CONVENTION} Add the values with update_design.`,
    );
  }
  if (values.length > MAX_ASSEMBLY_PARTS) {
    throw new UserError(
      `${values.length} asm_ and ref_ values; one call checks at most ${MAX_ASSEMBLY_PARTS}. Pick the ones that meet with \`parts\`.`,
    );
  }
  return values;
}

/** Colours of asm_ parts in order, with the lighter shade their cut faces get. */
export const PART_COLORS = [
  { name: "blue", color: "#3b7dd8", cut: "#a9c8f2" },
  { name: "orange", color: "#e0862b", cut: "#f5cc9f" },
  { name: "green", color: "#3fa34d", cut: "#ade0b3" },
  { name: "red", color: "#c94c4c", cut: "#eeb0b0" },
  { name: "purple", color: "#8e5cc2", cut: "#d4bdea" },
  { name: "yellow", color: "#d4b82a", cut: "#f1e6a6" },
  { name: "teal", color: "#2aa6a6", cut: "#a6e0e0" },
  { name: "brown", color: "#a8653a", cut: "#dcbaa2" },
];
/** The user's objects are grey, so the parts stand out against them. */
export const REF_COLOR = { name: "grey", color: "#9e9e9e", cut: "#d9d9d9" };

/** The colour of each value: asm_ parts through the palette, ref_ objects grey. */
export function sceneColors(values: string[]): { value: string; name: string; color: string; cut: string }[] {
  let n = 0;
  return values.map((value) => ({
    value,
    ...(isRef(value) ? REF_COLOR : PART_COLORS[n++ % PART_COLORS.length]!),
  }));
}

/**
 * Images of the assembly: every asm_ and ref_ value rendered into its own mesh, then all of them
 * imported in their own colours into one scene, optionally cut open (each part's cut faces in a
 * lighter shade of its colour).
 */
export async function renderAssembly(
  bin: string,
  design: DesignRef,
  config: Pick<Config, "renderTimeoutMs" | "imageSize" | "colorScheme">,
  opts: { values: string[]; views: ViewName[]; section?: Section; params?: Params; signal?: AbortSignal },
): Promise<RenderOutcome & { legend: string }> {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-mcp-scene-"));
  try {
    const built = await buildParts(bin, design, config, {
      dir: tmp,
      values: opts.values,
      params: opts.params,
      signal: opts.signal,
    });
    const colors = sceneColors(opts.values);
    const ready = built.filter((p) => p.built.file && p.built.geometry);
    const problems = built
      .filter((p) => !ready.includes(p))
      .flatMap((p) =>
        isEmptyModel(p.built.report)
          ? [
              {
                severity: "error" as const,
                message: `${p.value} draws nothing: draw that part when \`part\` is "${p.value}".`,
              },
            ]
          : p.built.report.errors.map((e) => ({ ...e, message: `${p.value}: ${e.message}` })),
      );
    const first = (ready[0] ?? built[0])!.built.report;
    const report: Validation = problems.length ? { ...first, ok: false, errors: problems } : first;
    const legend = ready.map((p) => `${p.value} ${colors[built.indexOf(p)]!.name}`).join(", ");
    if (ready.length === 0) return { report, images: [], mode: "render", legend };
    let note: string | undefined;
    if (opts.section) {
      const min = [0, 1, 2].map((i) => Math.min(...ready.map((p) => p.built.geometry!.min[i]!)));
      const max = [0, 1, 2].map((i) => Math.max(...ready.map((p) => p.built.geometry!.max[i]!)));
      const fit = sectionFit(opts.section, {
        min: min as [number, number, number],
        max: max as [number, number, number],
      });
      const { axis, at } = opts.section;
      const i = { x: 0, y: 1, z: 2 }[axis];
      const extent = `the assembly spans ${axis} = ${mm(min[i]!)} … ${mm(max[i]!)} mm`;
      if (fit === "misses") {
        return {
          report: {
            ...report,
            ok: false,
            errors: [
              ...report.errors,
              {
                severity: "error",
                message: `The cutting plane ${axis} = ${at} mm leaves nothing of the assembly (${extent}). Choose a position inside that range.`,
              },
            ],
          },
          images: [],
          mode: "render",
          legend,
        };
      }
      if (fit === "no-cut")
        note = `The plane ${axis} = ${at} mm does not cut the assembly (${extent}): nothing was removed.`;
    }
    await writeFile(
      path.join(tmp, "scene.scad"),
      sceneScad(
        ready.map((p) => {
          const c = colors[built.indexOf(p)]!;
          return { file: p.file, color: c.color, cutColor: c.cut };
        }),
        opts.section,
      ),
    );
    await mkdir(design.paths.renders, { recursive: true });
    const prefix = opts.section ? `assembly-section-${opts.section.axis}` : "assembly";
    const runs = await renderScadViews(bin, config, {
      cwd: tmp,
      file: "scene.scad",
      views: opts.views,
      out: (view) => path.join(design.paths.renders, `${prefix}-${view}.png`),
      signal: opts.signal,
    });
    const failed = runs.find((r) => !r.report.ok);
    return {
      report: failed ? { ...report, ok: false, errors: [...report.errors, ...failed.report.errors] } : report,
      images: runs.flatMap((r) => (r.data ? [{ view: r.view, file: r.file, data: r.data }] : [])),
      mode: "render",
      legend,
      ...(note ? { note } : {}),
    };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export type PairKind = "overlap" | "touching" | "apart";

export interface PairResult {
  a: string;
  b: string;
  kind?: PairKind;
  /** Volume shared by the two meshes, mm³, with the largest regions. */
  overlap?: { volume: number; regions: { volume: number; min: number[]; max: number[] }[] };
  /** Where they meet without volume, with the contact area in mm² when OpenSCAD kept the faces. */
  contact?: { area?: number; places: string[] };
  /** Nearest points of two meshes that do not touch, when closer than MAX_GAP_MM. */
  gap?: Nearest;
  error?: string;
}

const box = (g: Geometry) => ({ min: g.min, max: g.max });

/** Gap between two meshes whose boxes come close, or undefined when farther than MAX_GAP_MM. */
function gapOf(a: Mesh | undefined, b: Mesh | undefined): Nearest | undefined {
  return a && b ? nearest(a, b, MAX_GAP_MM) : undefined;
}

/**
 * One pair: apart when the bounding boxes do not meet or the intersection is empty, otherwise the
 * intersection's bodies decide (a body without volume is a contact face, as in analyze_design).
 */
export async function checkPair(
  bin: string,
  config: Pick<Config, "renderTimeoutMs">,
  dir: string,
  a: BuiltPart,
  b: BuiltPart,
  index: number,
  signal?: AbortSignal,
): Promise<PairResult> {
  const out: PairResult = { a: a.value, b: b.value };
  const ga = a.built.geometry!;
  const gb = b.built.geometry!;
  const apart = (): PairResult => {
    const gap = boxGap(box(ga), box(gb)) <= MAX_GAP_MM ? gapOf(a.built.mesh, b.built.mesh) : undefined;
    // Faces that meet only in part, edges and points leave an empty intersection (Manifold drops
    // a coplanar contact unless both faces coincide; verified with OpenSCAD 2026.10).
    if (gap && gap.distance < TOUCH_MM) {
      const patches = contactPatches(a.built.mesh!, b.built.mesh!, TOUCH_MM);
      return {
        ...out,
        kind: "touching",
        contact: patches.length
          ? { area: patches.reduce((sum, p) => sum + p.area, 0), places: patches.slice(0, 4).map(placeText) }
          : { places: [placeText({ min: gap.a, max: gap.a })] },
      };
    }
    return { ...out, kind: "apart", ...(gap ? { gap } : {}) };
  };
  if (boxGap(box(ga), box(gb)) > TOUCH_MM) return apart();
  const file = `pair${index}.scad`;
  await writeFile(
    path.join(dir, file),
    `intersection() {\n  import("${a.file}", convexity = 10);\n  import("${b.file}", convexity = 10);\n}\n`,
  );
  const scene = await meshOfScad(bin, config, {
    cwd: dir,
    file,
    out: path.join(dir, `pair${index}.stl`),
    signal,
  });
  if (scene.empty) return apart();
  const check = scene.geometry?.check;
  if (!scene.report.ok || !check) {
    const why = scene.report.errors.map((e) => e.message).join(" ") || "the intersection could not be read";
    return { ...out, error: `OpenSCAD could not intersect the two meshes: ${why}` };
  }
  const solids = check.bodies.filter((body) => !body.sheet);
  const sheets = sheetSummary(check);
  if (sheets.count) out.contact = { area: sheets.contactArea, places: sheets.places };
  if (solids.length === 0) return { ...out, kind: "touching" };
  return {
    ...out,
    kind: "overlap",
    overlap: {
      volume: solids.reduce((s, body) => s + Math.abs(body.volume), 0),
      regions: solids
        .slice(0, 3)
        .map((body) => ({ volume: Math.abs(body.volume), min: body.min, max: body.max })),
    },
  };
}

/** The pairs worth checking: every two asm_ parts, and every asm_ part with every ref_ object. */
export function assemblyPairs<T extends { value: string }>(parts: T[]): [T, T][] {
  const pairs: [T, T][] = [];
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const [p, q] = [parts[i]!, parts[j]!];
      if (isRef(p.value) && isRef(q.value)) continue;
      // The part first, the user's object second.
      pairs.push(isRef(p.value) ? [q, p] : [p, q]);
    }
  }
  return pairs;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const at = (p: number[]) => `X ${mm(p[0]!)}, Y ${mm(p[1]!)}, Z ${mm(p[2]!)}`;

/** One line per pair, worded as fit when the second is the user's object. */
export function pairLine(r: PairResult): string {
  const ref = isRef(r.b);
  const head = `${r.a} × ${r.b}: `;
  if (r.error) return `${head}not checked. ${r.error}`;
  const contact = r.contact
    ? r.contact.area
      ? `${mm(r.contact.area)} mm² of contact at ${r.contact.places.join("; ")}`
      : `in contact along an edge or at a point, at ${r.contact.places.join("; ")}`
    : "";
  if (r.kind === "overlap" && r.overlap) {
    const where = r.overlap.regions.map((g) => `${mm(g.volume)} mm³ at ${placeText(g)}`).join("; ");
    return `${head}OVERLAP, ${mm(r.overlap.volume)} mm³ (${where})${r.contact ? `, plus ${contact}` : ""}: ${ref ? `the part runs into ${r.b}: it does not fit there, unless that is a deliberate press fit or grip.` : "the parts run into each other, unless that is a deliberate press fit."}`;
  }
  if (r.kind === "touching") {
    return `${head}touching, ${contact}, no volume shared: ${ref ? `the part rests against ${r.b} without clearance.` : "no clearance between them."}`;
  }
  if (r.gap) {
    return `${head}${ref ? "clear of it" : "apart"}, nearest ${mm(r.gap.distance)} mm (from ${at(r.gap.a)} to ${at(r.gap.b)}, at facet resolution).`;
  }
  return `${head}${ref ? "clear of it" : "apart"}, more than ${MAX_GAP_MM} mm.`;
}

export function pairData(r: PairResult): Record<string, unknown> {
  return {
    a: r.a,
    b: r.b,
    ...(r.kind ? { result: r.kind } : {}),
    ...(r.overlap
      ? {
          overlap_volume_mm3: r2(r.overlap.volume),
          overlap_regions: r.overlap.regions.map((g) => ({
            volume_mm3: r2(g.volume),
            min: g.min.map(r2),
            max: g.max.map(r2),
          })),
        }
      : {}),
    ...(r.contact
      ? { contact_at: r.contact.places, ...(r.contact.area ? { contact_area_mm2: r2(r.contact.area) } : {}) }
      : {}),
    ...(r.gap
      ? { gap_mm: r3(r.gap.distance), gap_from: r.gap.a.map(r3), gap_to: r.gap.b.map(r3) }
      : r.kind === "apart"
        ? { gap_mm: null }
        : {}),
    ...(r.error ? { error: r.error } : {}),
  };
}

export function registerAssemblyTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "check_assembly",
    {
      title: "Check an assembly",
      description: `OpenSCAD: checks how the parts of a design meet in their position of use. Renders every asm_<name> and ref_<name> value of the design's string parameter \`part\` (asm_: one part where it sits when assembled; ref_: the user's object the part meets, such as a desk top, a cable or a jar) into its own mesh, at most ${MAX_ASSEMBLY_PARTS}, and checks every pair of asm_ parts and every asm_ part against every ref_ object: overlap (shared volume in mm³ and where), touching (faces without volume, contact area in mm²) or apart (the nearest gap in mm, measured up to ${MAX_GAP_MM} mm, at facet resolution). Also reports size and the mesh checks per part. \`parts\` picks values; \`params\` applies to every part; \`variants\` checks up to ${MAX_VARIANTS} poses in one call (e.g. a hinge open and closed). Writes no export or image.`,
      inputSchema: z.object({
        name: designName,
        parts: z
          .array(z.string().min(1).max(60))
          .min(1)
          .max(MAX_ASSEMBLY_PARTS)
          .optional()
          .describe("asm_ and ref_ values to check. Default: all of them."),
        params: paramsArg,
        variants: z
          .array(
            z.object({
              label: z.string().min(1).max(60).describe('What the pose shows, e.g. "lid open".'),
              params: paramsArg.unwrap().describe("Parameter overrides of this pose, on top of `params`."),
            }),
          )
          .min(1)
          .max(MAX_VARIANTS)
          .optional()
          .describe(
            'Poses, e.g. [{label: "closed", params: {angle: 0}}, {label: "open", params: {angle: 110}}].',
          ),
      }),
      annotations: READ,
    },
    safe(async ({ name, parts, params, variants }, ctx) => {
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const signal = ctx.mcpReq.signal;
      if (params && "part" in params) {
        throw new UserError("check_assembly sets `part` for every part itself; leave it out of `params`.");
      }
      if (variants?.some((v) => "part" in v.params)) {
        throw new UserError("check_assembly sets `part` itself; leave it out of the variants' `params`.");
      }
      const groups = requireParts(await readParameters(bin, design, config, signal), "check_assembly");
      const values = assemblyValues(groups.all, parts);
      const poses = variants ?? [{ label: "", params: {} }];
      const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-mcp-assembly-"));
      try {
        const lines = [
          `Assembly of "${design.paths.slug}", version ${design.meta.version}: ${values.length} values (${values.join(", ")}), ${poses.length === 1 ? "" : `${poses.length} poses, `}each value a full render.`,
        ];
        const note = externalNote(design.external);
        if (note) lines.push(note);
        const posesData: Record<string, unknown>[] = [];
        for (const [n, pose] of poses.entries()) {
          const merged = { ...params, ...pose.params };
          const dir = path.join(tmp, String(n));
          const started = Date.now();
          const built = await buildParts(bin, design, config, { dir, values, params: merged, signal });
          const overrides = Object.entries(merged)
            .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
            .join(", ");
          if (pose.label || overrides) {
            lines.push(`Pose${pose.label ? ` "${pose.label}"` : ""} (${overrides || "no overrides"}):`);
          }
          const partData: Record<string, unknown>[] = [];
          const ready: BuiltPart[] = [];
          for (const p of built) {
            const g = p.built.geometry;
            if (p.built.file && g) {
              const brief = briefGeometry(g, { skipBed: true });
              lines.push(`- ${p.value}: ${brief.line}`);
              partData.push({ part: p.value, built: true, ...brief.data });
              ready.push(p);
            } else if (isEmptyModel(p.built.report)) {
              lines.push(
                `- ${p.value}: draws nothing. Draw that part when \`part\` is "${p.value}", or remove the value from the parameter's list.`,
              );
              partData.push({ part: p.value, built: false, empty: true });
            } else {
              lines.push(`- ${p.value}: not built.`, formatValidation(p.built.report));
              partData.push({ part: p.value, built: false, ...validationData(p.built.report) });
            }
          }
          const pairs = assemblyPairs(ready);
          const results = await inBatches(
            pairs.map((pair, i) => ({ pair, i })),
            PARALLEL,
            ({ pair: [a, b], i }) => checkPair(bin, config, dir, a, b, i, signal),
          );
          const overlaps = results.filter((r) => r.kind === "overlap").length;
          const failed = built.length - ready.length + results.filter((r) => r.error).length;
          lines.push(
            pairs.length
              ? `Pairs (${pairs.length}; ${overlaps ? `${overlaps} OVERLAP${overlaps === 1 ? "" : "S"}` : "no overlap"}):`
              : "Pairs: none to check (it takes two asm_ parts, or an asm_ part and a ref_ object).",
            ...results.map((r) => `- ${pairLine(r)}`),
            `(${duration(Date.now() - started)})`,
          );
          posesData.push({
            ...(pose.label ? { label: pose.label } : {}),
            params: merged,
            parts: partData,
            pairs: results.map(pairData),
            overlaps,
            ok: overlaps === 0 && failed === 0,
          });
        }
        return result(lines.join("\n"), {
          name: design.paths.slug,
          version: design.meta.version,
          values,
          ...(variants ? { poses: posesData } : posesData[0]!),
          ok: posesData.every((p) => p.ok === true),
        });
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }),
  );
}
