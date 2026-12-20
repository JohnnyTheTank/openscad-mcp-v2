/** analyze_design: the real size of the model, whether it fits the printer, and its overhangs. */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as z from "zod/v4";
import { UserError } from "../errors.js";
import { compareOrientations, type OrientationResult } from "../mesh/orient.js";
import { FIRST_LAYER_MM, findOverhangs, type OverhangReport, STEP_MM } from "../mesh/overhang.js";
import { withoutSheets } from "../mesh/topology.js";
import type { Params } from "../openscad/args.js";
import {
  type BuildOutcome,
  buildModel,
  type DesignRef,
  formatValidation,
  type Geometry,
  type Validation,
} from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { designName, externalNote, validationData } from "./designs.js";
import {
  briefGeometry,
  describeGeometry,
  mm,
  printOrientation,
  selectPrinters,
  sheetSummary,
} from "./geometry.js";
import { isAsm, isRef } from "./parts.js";
import { duration, inBatches, paramsArg, READ, result, safe, type ToolEnv } from "./util.js";

export const printerArg = z
  .string()
  .max(60)
  .optional()
  .describe(
    'Printer to check against: a configured or built-in profile id (e.g. "a1mini") or a build volume "WIDTHxDEPTHxHEIGHT" in mm. Default: every configured profile.',
  );

/**
 * Below this extent a result is a face where two parts touch. Only used when the mesh could not be
 * read; otherwise each body is judged by its volume (`SHEET_MM` in src/mesh/topology.ts).
 */
const FLAT_MM = 0.01;

/** `part` draws a part in its position of use or the user's object: not meant to sit on the bed. */
const inPlace = (params: Params | undefined) =>
  typeof params?.part === "string" && (isAsm(params.part) || isRef(params.part));

/** At most this many variants per call: each is a full render. */
export const MAX_VARIANTS = 4;
/** Variants rendered at the same time. */
const PARALLEL = 2;
/** Overhang regions listed one by one; the rest are summed up. */
const SHOWN_REGIONS = 8;

/** The axis along which the bounding box has no thickness, if any (fallback without a mesh). */
export function flatAxis(size: [number, number, number]): "x" | "y" | "z" | undefined {
  const i = size.findIndex((s) => s < FLAT_MM);
  return i < 0 ? undefined : (["x", "y", "z"] as const)[i];
}

/** The run failed only because nothing was left to export. */
export function isEmptyModel(report: Validation): boolean {
  return (
    report.errors.length > 0 &&
    report.errors.every((e) => /^Current top level object is empty/.test(e.message))
  );
}

const EMPTY_TEXT =
  "Empty: with these parameter overrides the model has no geometry. If the overrides switch on an overlap check (an intersection of two parts), the parts do not overlap.";
const TOUCH_NOTE =
  "If the overrides switch on an overlap check, the parts touch there (for example a lid resting on a rim) but do not overlap.";

export interface Contact {
  /** Every body of the result is a face without volume. */
  touchingOnly: boolean;
  lines: string[];
  data: Record<string, unknown>;
}

const place = (b: { min: number[]; max: number[] }) =>
  ["X", "Y", "Z"]
    .map((a, i) =>
      Math.abs(b.max[i]! - b.min[i]!) < 0.01
        ? `${a} ${mm(b.min[i]!)}`
        : `${a} ${mm(b.min[i]!)} … ${mm(b.max[i]!)}`,
    )
    .join(", ");

/**
 * What a result with parameter overrides says about touching and overlapping, judged per body by
 * its volume: a body thinner than a micrometre on average is a face where two parts meet. So two
 * contact faces at different heights or a tilted one are still "touching", and a real overlap
 * shows up with its volume even next to contact faces.
 */
export function contactOf(geometry: Geometry): Contact {
  const check = geometry.check;
  if (!check) {
    const axis = flatAxis(geometry.size);
    return axis
      ? {
          touchingOnly: true,
          lines: [
            `Touching only: the result is 0 mm thick in ${axis.toUpperCase()}, a face and not a volume. ${TOUCH_NOTE}`,
          ],
          data: { touching_only: true },
        }
      : { touchingOnly: false, lines: [], data: {} };
  }
  const sheets = sheetSummary(check);
  const solids = check.bodies.filter((b) => !b.sheet);
  const overlap = solids.reduce((s, b) => s + Math.abs(b.volume), 0);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (solids.length === 0) {
    return {
      touchingOnly: true,
      lines: [
        `Touching only: the result has no volume, ${sheets.count} face${sheets.count === 1 ? "" : "s"} where parts meet (${mm(sheets.contactArea)} mm² of contact) at ${sheets.places.join("; ")}. ${TOUCH_NOTE}`,
      ],
      data: { touching_only: true, overlap_volume_mm3: 0, contact_area_mm2: r2(sheets.contactArea) },
    };
  }
  const data: Record<string, unknown> = { overlap_volume_mm3: r2(overlap) };
  if (sheets.count === 0) return { touchingOnly: false, lines: [], data };
  const shown = solids.slice(0, 4);
  return {
    touchingOnly: false,
    lines: [
      `Volume and contact faces: ${solids.length} bod${solids.length === 1 ? "y" : "ies"} with volume, ${mm(overlap)} mm³ in total (${shown.map((b) => `${mm(Math.abs(b.volume))} mm³ at ${place(b)}`).join("; ")}${solids.length > shown.length ? "; …" : ""}), and ${sheets.count} face${sheets.count === 1 ? "" : "s"} without volume (${mm(sheets.contactArea)} mm² of contact). If the overrides switch on an overlap check, the parts overlap in the bodies with volume and only touch at the faces. The bounding box covers both.`,
    ],
    data: { ...data, touching_faces: sheets.count, contact_area_mm2: r2(sheets.contactArea) },
  };
}

/** "no supports", "without supports", "supports: none", "support-free" */
const NO_SUPPORTS =
  /\b(no|without|none)\b[^.;]{0,20}\bsupports?\b|\bsupports?\b[^.;]{0,10}\b(none|not needed)\b|support-?free/i;

/** The overhang regions in text form, largest first. */
export function formatOverhangs(report: OverhangReport, orientation: string | undefined): string[] {
  const head = `Overhangs (faces more than ${report.limitDeg}° from vertical that point down and are not on the bed)`;
  const steps = report.steps.count
    ? `Not counted: ${report.steps.count} small ledge${report.steps.count === 1 ? "" : "s"} (${mm(report.steps.area)} mm², up to z = ${mm(report.steps.maxZ)}), narrower than ${STEP_MM} mm or within ${FIRST_LAYER_MM} mm of the bed, such as the stairs of a chamfer built from stacked offsets: the line below or the bed carries them.`
    : undefined;
  if (report.regions.length === 0) return [`${head}: none.`, ...(steps ? [steps] : [])];
  const lines = [
    `${head}: ${report.regions.length} region${report.regions.length === 1 ? "" : "s"}, ${mm(report.totalArea)} mm² in total. Largest first; "narrowest" is the smaller of the X and Y extent, the span of a bridge or the width of a ledge:`,
  ];
  for (const r of report.regions.slice(0, SHOWN_REGIONS)) {
    const z = r.max[2] - r.min[2] < 0.01 ? `z = ${mm(r.min[2])}` : `z ${mm(r.min[2])} … ${mm(r.max[2])}`;
    lines.push(
      `- ${r.body !== undefined ? `body ${r.body + 1}: ` : ""}${mm(r.area)} mm², ${r.flat ? "flat (a ceiling)" : `sloped, up to ${Math.round(r.maxAngle)}° from vertical`}, ${z}, X ${mm(r.min[0])} … ${mm(r.max[0])}, Y ${mm(r.min[1])} … ${mm(r.max[1])}, narrowest ${mm(r.narrowest)} mm`,
    );
  }
  const rest = report.regions.slice(SHOWN_REGIONS);
  if (rest.length) {
    lines.push(
      `- … ${rest.length} more region${rest.length === 1 ? "" : "s"}, ${mm(rest.reduce((s, r) => s + r.area, 0))} mm² together`,
    );
  }
  if (steps) lines.push(steps);
  lines.push(
    "Whether a region needs supports depends on what holds it: a flat region between two walls is a bridge (guidelines: under 50 mm), the top of a small horizontal hole usually prints, a ledge that sticks out does not. Chamfer an overhang to 45° or turn the part to avoid supports.",
  );
  if (orientation && NO_SUPPORTS.test(orientation)) {
    lines.push("The print orientation in the code says no supports: check the regions above against it.");
  }
  return lines;
}

function overhangData(report: OverhangReport): Record<string, unknown> {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    limit_deg: report.limitDeg,
    total_area_mm2: r2(report.totalArea),
    regions: report.regions.slice(0, SHOWN_REGIONS).map((r) => ({
      area_mm2: r2(r.area),
      min: r.min.map(r2),
      max: r.max.map(r2),
      narrowest_mm: r2(r.narrowest),
      max_angle_deg: Math.round(r.maxAngle),
      flat: r.flat,
      ...(r.body !== undefined ? { body: r.body + 1 } : {}),
    })),
    region_count: report.regions.length,
    ...(report.steps.count ? { steps: { count: report.steps.count, area_mm2: r2(report.steps.area) } } : {}),
  };
}

/** Overhang area at least this much smaller (mm², and share) makes another orientation worth naming. */
const BETTER_MM2 = 1;
const BETTER_SHARE = 0.1;

/** The six orientations as a table, and the one to use when it beats the orientation as written. */
export function formatOrientations(results: OrientationResult[]): {
  lines: string[];
  data: Record<string, unknown>;
} {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const asWritten = results.find((r) => r.id === "as-written")!;
  const best = results[0]!;
  const gain = asWritten.overhangs.totalArea - best.overhangs.totalArea;
  const better =
    best.id !== asWritten.id && gain >= BETTER_MM2 && gain >= BETTER_SHARE * asWritten.overhangs.totalArea;
  const lines = [
    "Print orientations (the rendered mesh turned so each side lies on the bed; overhangs as above, without small ledges; bed contact is the area lying flat on the bed), least overhang first:",
    ...results.map(
      (r) =>
        `- ${r.label}${r.id === "as-written" ? "" : `, rotate([${r.rotate.join(", ")}])`}: overhangs ${mm(r.overhangs.totalArea)} mm² in ${r.overhangs.regions.length} region${r.overhangs.regions.length === 1 ? "" : "s"}, bed contact ${mm(r.bedArea)} mm², ${r.size.map(mm).join(" × ")} mm`,
    ),
    better
      ? `Least overhang: ${best.label}. To print it that way, wrap the model in rotate([${best.rotate.join(", ")}]) and move it back onto z = 0, or turn it in the slicer. Whether that suits the part depends on more than overhangs: layer lines run across the forces in some orientations, and visible faces print best facing up.`
      : "The orientation as written has the least overhang, or within 10 % of it.",
  ];
  return {
    lines,
    data: {
      orientations: results.map((r) => ({
        id: r.id,
        rotate: r.rotate,
        overhang_area_mm2: r2(r.overhangs.totalArea),
        overhang_regions: r.overhangs.regions.length,
        bed_contact_mm2: r2(r.bedArea),
        size: r.size.map(r2),
      })),
      best_orientation: better ? best.id : "as-written",
    },
  };
}

export function registerAnalyzeTools(env: ToolEnv) {
  const { server, config } = env;

  /** One full render into a binary STL in `dir`. */
  const build = async (
    bin: string,
    design: DesignRef,
    dir: string,
    params: Params | undefined,
    signal: AbortSignal,
  ) => buildModel(bin, design, config, { out: path.join(dir, "model.stl"), format: "stl", params, signal });

  server.registerTool(
    "analyze_design",
    {
      title: "Analyze a design",
      description:
        "OpenSCAD: renders the final geometry of a design and reports its size and bounding box in mm, volume in mm³, facet count, the checks on the rendered mesh (closed solid; holes, faces turned inside out, edges shared by 4 or more faces where solids touch along an edge only; separate bodies), whether the part sits on z = 0 (not checked when `part` is an asm_ or ref_ value, drawn in its position of use), whether it fits the build volume of each configured printer (also turned 90° around Z), and its overhangs: regions of faces more than 45° from vertical that point down and are not on the bed, with area, position, narrowest width and body; ledges narrower than 0.2 mm or within 0.3 mm of the bed (stairs of a stepped chamfer) are counted apart. Writes no export or image. `params` analyzes a variant without changing the design; a variant without geometry (for example an intersection of two parts that do not touch) is reported as empty, not as an error; one whose bodies have no volume (parts that only touch, at any height or angle) as touching, with the contact area; bodies with volume as overlap, with their volume. `variants` analyzes up to 4 variants in one call (each a full render, `params` applies to all of them), with size, mesh checks, volume, bed contact, empty and touching per variant, without printer fit and overhangs. `orientations: true` adds the six orientations with each side of the model on the bed, turned in memory from the same render: overhang area and regions, area lying flat on the bed and size in each, least overhang first, with the rotate() that gives it.",
      inputSchema: z.object({
        name: designName,
        printer: printerArg,
        params: paramsArg,
        variants: z
          .array(
            z.object({
              label: z.string().min(1).max(60).describe('What the variant shows, e.g. "lid closed".'),
              params: paramsArg.unwrap().describe("Parameter overrides of this variant, on top of `params`."),
            }),
          )
          .min(1)
          .max(MAX_VARIANTS)
          .optional()
          .describe(
            'Several variants in one call, e.g. overlap checks in different poses: [{label: "closed", params: {show_overlap: true, angle: 0}}, {label: "past the stop", params: {show_overlap: true, angle: 195}}].',
          ),
        orientations: z
          .boolean()
          .optional()
          .describe("Compare the six orientations with each side on the bed. Not with `variants`."),
      }),
      annotations: READ,
    },
    safe(async ({ name, printer, params, variants, orientations }, ctx) => {
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const signal = ctx.mcpReq.signal;
      const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-mcp-analyze-"));
      try {
        if (variants) {
          if (printer !== undefined) {
            throw new UserError("`printer` applies to a single analysis; leave it out with `variants`.");
          }
          if (orientations) {
            throw new UserError("`orientations` applies to a single analysis; leave it out with `variants`.");
          }
          const runs = await inBatches(
            variants.map((v, i) => ({ ...v, i })),
            PARALLEL,
            async (v) => {
              const dir = path.join(tmp, String(v.i));
              await rm(dir, { recursive: true, force: true });
              const merged = { ...params, ...v.params };
              return { label: v.label, params: merged, built: await build(bin, design, dir, merged, signal) };
            },
          );
          return variantResult(design, runs);
        }

        const printers = selectPrinters(config.printers, printer);
        const built = await build(bin, design, tmp, params, signal);
        const head = `Design "${design.paths.slug}", version ${design.meta.version} (full render, ${duration(built.report.durationMs)}).`;
        const overrides = Object.keys(params ?? {});
        const note = overrides.length
          ? `Analyzed with parameter overrides: ${overrides.join(", ")}.`
          : undefined;
        if (overrides.length && isEmptyModel(built.report)) {
          return result(
            [
              head,
              note,
              externalNote(design.external),
              EMPTY_TEXT,
              formatValidation({ ...built.report, ok: true, errors: [] }),
            ]
              .filter(Boolean)
              .join("\n"),
            {
              name: design.paths.slug,
              version: design.meta.version,
              empty: true,
              ...validationData({ ...built.report, ok: true, errors: [] }),
            },
          );
        }
        if (!built.file || !built.geometry) {
          return result(
            [
              head,
              note,
              externalNote(design.external),
              formatValidation(built.report),
              "No geometry to analyze.",
            ]
              .filter(Boolean)
              .join("\n"),
            { name: design.paths.slug, version: design.meta.version, ...validationData(built.report) },
          );
        }
        // With overrides the result may be an overlap check: faces without volume are contacts.
        const contact = overrides.length ? contactOf(built.geometry) : undefined;
        const geo = describeGeometry(built.geometry, printers, design.code, {
          skipBed: contact?.touchingOnly || inPlace(params),
          sheetsAreContacts: overrides.length > 0,
        });
        // A face has no overhangs worth listing, and a huge mesh was not read into memory.
        let overhangLines: string[] = [];
        let overhangs: Record<string, unknown> | undefined;
        let turned: { lines: string[]; data: Record<string, unknown> } | undefined;
        const check = built.geometry.check;
        if (!contact?.touchingOnly && built.mesh && check) {
          const solids = check.bodies.filter((b) => !b.sheet).length;
          const report = findOverhangs(built.mesh, 45, {
            ...(solids > 1 || check.bodies.length > solids ? { bodyOf: check.bodyOf } : {}),
            skipBody: (i) => check.bodies[i]!.sheet,
          });
          if (solids < 2) for (const r of report.regions) delete r.body;
          overhangLines = formatOverhangs(report, printOrientation(design.code));
          overhangs = overhangData(report);
          // Contact sheets are no material: in some orientations they would count as overhangs.
          if (orientations)
            turned = formatOrientations(compareOrientations(withoutSheets(built.mesh, check)));
        }
        if (orientations && !turned) {
          overhangLines.push(
            contact?.touchingOnly
              ? "Print orientations: not compared, the result has no volume."
              : "Print orientations: not compared, the mesh was too large to read.",
          );
        }
        return result(
          [
            head,
            note,
            externalNote(design.external),
            ...(contact?.lines ?? []),
            ...geo.lines,
            ...overhangLines,
            ...(turned?.lines ?? []),
            formatValidation(built.report),
          ]
            .filter(Boolean)
            .join("\n"),
          {
            name: design.paths.slug,
            version: design.meta.version,
            ...geo.data,
            ...(overhangs ? { overhangs } : {}),
            ...(turned?.data ?? {}),
            ...(contact?.data ?? {}),
            ...validationData(built.report),
          },
        );
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }),
  );
}

/** One section per variant: empty, touching, a size, or the errors of a failed run. */
function variantResult(
  design: Awaited<ReturnType<typeof readDesign>>,
  runs: { label: string; params: Params; built: BuildOutcome }[],
) {
  const lines = [
    `Design "${design.paths.slug}", version ${design.meta.version}: ${runs.length} variant${runs.length === 1 ? "" : "s"}, each a full render.`,
  ];
  const note = externalNote(design.external);
  if (note) lines.push(note);
  const data: Record<string, unknown>[] = [];
  for (const { label, params, built } of runs) {
    const overrides = Object.entries(params)
      .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
      .join(", ");
    lines.push(`Variant "${label}" (${overrides || "no overrides"}; ${duration(built.report.durationMs)}):`);
    const entry: Record<string, unknown> = { label, params };
    if (isEmptyModel(built.report)) {
      const clean = { ...built.report, ok: true, errors: [] };
      lines.push(`- ${EMPTY_TEXT}`, formatValidation(clean));
      Object.assign(entry, { empty: true, ...validationData(clean) });
    } else if (!built.geometry || !built.file) {
      lines.push(formatValidation(built.report), "- No geometry to analyze.");
      Object.assign(entry, validationData(built.report));
    } else {
      const contact = contactOf(built.geometry);
      const brief = briefGeometry(built.geometry, {
        touching: contact.touchingOnly,
        skipBed: inPlace(params),
      });
      lines.push(...contact.lines.map((l) => `- ${l}`), `- ${brief.line}`, formatValidation(built.report));
      Object.assign(entry, brief.data, contact.data, validationData(built.report));
    }
    data.push(entry);
  }
  return result(lines.join("\n"), {
    name: design.paths.slug,
    version: design.meta.version,
    variants: data,
    ok: data.every((d) => d.ok === true),
  });
}
