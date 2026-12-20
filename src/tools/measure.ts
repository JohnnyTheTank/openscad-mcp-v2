/** measure_design: distances in the rendered model, read along lines and at points. */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as z from "zod/v4";
import { UserError } from "../errors.js";
import { type Axis, lineSegments, pointState, type Segment, type Vec3 } from "../mesh/probe.js";
import { MAX_MESH_BYTES } from "../mesh/read.js";
import { buildModel, formatValidation } from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { isEmptyModel } from "./analyze.js";
import { designName, externalNote, validationData } from "./designs.js";
import { mm } from "./geometry.js";
import { duration, paramsArg, READ, result, safe, type ToolEnv } from "./util.js";

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const label = z.string().max(60).optional().describe('What is measured, e.g. "gap lid to rim".');

/** More segments than this on one line are summarised; the model rarely needs them all. */
const MAX_SEGMENTS = 40;

/** A larger STL is not read into memory: a model that big is not a printable part. */
export const MAX_STL_BYTES = MAX_MESH_BYTES;

const where = (p: Vec3) => `(${p.map(mm).join(", ")})`;

export function formatSegments(segments: Segment[]): string {
  if (segments.length === 0) return "misses the model";
  const shown = segments
    .slice(0, MAX_SEGMENTS)
    .map((s) => `${s.kind} ${mm(s.to - s.from)} (${mm(s.from)} … ${mm(s.to)})`);
  const more = segments.length - MAX_SEGMENTS;
  return shown.join(", ") + (more > 0 ? `, … ${more} more segments` : "");
}

export function registerMeasureTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "measure_design",
    {
      title: "Measure a design",
      description:
        "OpenSCAD: renders the final geometry of a design and measures it. Each line runs parallel to the X, Y or Z axis through a given point and returns the stretches of material (solid) and air (empty) it crosses, with their lengths and start and end coordinates in mm, from the first surface to the last: wall thickness, gaps between parts, hole and slot widths. Each point is reported as solid, empty or on a surface. Curved surfaces are measured on the rendered facets ($fn). `params` measures a variant (for example an assembled pose) without changing the design. Writes no export or image.",
      inputSchema: z.object({
        name: designName,
        lines: z
          .array(
            z.object({
              through: vec3.describe("A point on the line [x, y, z] in mm."),
              axis: z.enum(["x", "y", "z"]).describe("Direction of the line."),
              label,
            }),
          )
          .max(10)
          .optional()
          .describe("Up to 10 lines."),
        points: z
          .array(z.object({ at: vec3.describe("[x, y, z] in mm."), label }))
          .max(20)
          .optional()
          .describe("Up to 20 points."),
        params: paramsArg,
      }),
      annotations: READ,
    },
    safe(async ({ name, lines, points, params }, ctx) => {
      if (!lines?.length && !points?.length) {
        throw new UserError(
          'Give at least one line or point, e.g. lines: [{through: [0, 0, 5], axis: "x", label: "wall"}].',
        );
      }
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-mcp-measure-"));
      try {
        const built = await buildModel(bin, design, config, {
          out: path.join(tmp, "model.stl"),
          format: "stl",
          params,
          signal: ctx.mcpReq.signal,
        });
        const overrides = Object.keys(params ?? {});
        const head = [
          `Design "${design.paths.slug}", version ${design.meta.version} (full render, ${duration(built.report.durationMs)}).`,
          overrides.length ? `Measured with parameter overrides: ${overrides.join(", ")}.` : undefined,
          externalNote(design.external),
        ];
        const base = { name: design.paths.slug, version: design.meta.version };
        if (overrides.length && isEmptyModel(built.report)) {
          const clean = { ...built.report, ok: true, errors: [] };
          return result(
            [
              ...head,
              "Empty: with these parameter overrides the model has no geometry.",
              formatValidation(clean),
            ]
              .filter(Boolean)
              .join("\n"),
            { ...base, empty: true, ...validationData(clean) },
          );
        }
        if (!built.file || !built.geometry) {
          return result(
            [...head, formatValidation(built.report), "No geometry to measure."].filter(Boolean).join("\n"),
            { ...base, ...validationData(built.report) },
          );
        }
        if (!built.mesh && built.geometry.readError) {
          throw new UserError(
            `The rendered model could not be read: ${built.geometry.readError}. Render it again; if it keeps failing, report it with the design.`,
          );
        }
        if (!built.mesh) {
          throw new UserError(
            `The rendered model has ${Math.round((built.bytes ?? 0) / 1024 / 1024)} MB, more than measure_design reads (${MAX_STL_BYTES / 1024 / 1024} MB). Lower $fn or measure a simpler variant with \`params\`.`,
          );
        }
        const mesh = built.mesh;
        const g = built.geometry;
        const out: string[] = [
          ...(head.filter(Boolean) as string[]),
          `Model extent: X ${mm(g.min[0])} … ${mm(g.max[0])}, Y ${mm(g.min[1])} … ${mm(g.max[1])}, Z ${mm(g.min[2])} … ${mm(g.max[2])} mm.`,
        ];
        const measuredLines = (lines ?? []).map((l) => {
          const segments = lineSegments(mesh, l.through as Vec3, l.axis as Axis);
          return { ...l, segments };
        });
        if (measuredLines.length) {
          out.push(
            "Lines (stretches in order of rising coordinate on the line's axis; solid = material, empty = air, a gap or a hole; lengths and coordinates in mm):",
          );
          for (const l of measuredLines) {
            const name = l.label ? `"${l.label}" ` : "";
            out.push(
              `- ${name}along ${l.axis.toUpperCase()} through ${where(l.through as Vec3)}: ${formatSegments(l.segments)}`,
            );
          }
        }
        const measuredPoints = (points ?? []).map((p) => ({ ...p, state: pointState(mesh, p.at as Vec3) }));
        if (measuredPoints.length) {
          out.push("Points:");
          for (const p of measuredPoints) {
            const name = p.label ? `"${p.label}" ` : "";
            out.push(`- ${name}${where(p.at as Vec3)}: ${p.state === "surface" ? "on a surface" : p.state}`);
          }
        }
        out.push(formatValidation(built.report));
        const round = (n: number) => Math.round(n * 1000) / 1000;
        return result(out.join("\n"), {
          ...base,
          bounding_box: { min: g.min, max: g.max },
          lines: measuredLines.map((l) => ({
            ...(l.label ? { label: l.label } : {}),
            axis: l.axis,
            through: l.through,
            segments: l.segments.map((s) => ({
              kind: s.kind,
              from: round(s.from),
              to: round(s.to),
              length: round(s.to - s.from),
            })),
          })),
          points: measuredPoints.map((p) => ({
            ...(p.label ? { label: p.label } : {}),
            at: p.at,
            state: p.state,
          })),
          ...validationData(built.report),
        });
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }),
  );
}
