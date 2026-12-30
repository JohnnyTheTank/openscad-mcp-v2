/**
 * check_parameters: the design rendered with each number parameter at the ends of its range, to find
 * values that break it (a failed assert, an empty or open model, walls too thin to print) and
 * parameters that change nothing.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as z from "zod/v4";
import { UserError } from "../errors.js";
import { sameVertices } from "../mesh/same.js";
import { type WallReport, wallThickness } from "../mesh/thickness.js";
import type { Params } from "../openscad/args.js";
import {
  type BuildOutcome,
  buildModel,
  type DesignParameter,
  formatValidation,
  readParameters,
} from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { isEmptyModel } from "./analyze.js";
import { designName, externalNote } from "./designs.js";
import { mm } from "./geometry.js";
import { duration, inBatches, paramsArg, READ, result, safe, type ToolEnv } from "./util.js";

/** At most this many parameters per call: two renders each. */
export const MAX_STRESS_PARAMS = 12;
/** Renders at the same time. */
const PARALLEL = 3;
/** Two 0.4 mm extrusion lines. */
const DEFAULT_MIN_WALL = 0.8;
/** A value is reported for thin walls when this much more of the surface is thin than as it is. */
const THIN_SHARE_STEP = 0.05;
/** Thinnest-wall samples per render. */
const WALL_SAMPLES = 400;

const isNumberParam = (p: DesignParameter) =>
  p.type === "number" && typeof p.initial === "number" && !p.name.startsWith("$") && p.name !== "part";

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The values a parameter is tried at: the ends of its Customizer range, the first and last entry of
 * a dropdown, or 10 % below and above the current value (at least 1 apart for whole numbers).
 */
export function stressValues(p: DesignParameter): {
  values: number[];
  source: "range" | "options" | "±10 %";
} {
  const x = p.initial as number;
  const differ = (vs: number[]) => [...new Set(vs)].filter((v) => v !== x && Number.isFinite(v));
  const numeric = (p.options ?? []).map((o) => o.value).filter((v): v is number => typeof v === "number");
  if (numeric.length >= 2) {
    return { values: differ([Math.min(...numeric), Math.max(...numeric)]), source: "options" };
  }
  if (p.min !== undefined && p.max !== undefined) return { values: differ([p.min, p.max]), source: "range" };
  if (Number.isInteger(x)) {
    return {
      values: differ(
        [Math.min(Math.round(x * 0.9), x - 1), Math.max(Math.round(x * 1.1), x + 1)].sort((a, b) => a - b),
      ),
      source: "±10 %",
    };
  }
  return { values: differ([round(x * 0.9), round(x * 1.1)].sort((a, b) => a - b)), source: "±10 %" };
}

/** The same model: volume, bounding box and triangle count first, then where its vertices are. */
function sameGeometry(a: BuildOutcome, b: BuildOutcome): boolean {
  const p = a.geometry;
  const q = b.geometry;
  if (!p?.check || !q?.check || !a.mesh || !b.mesh) return false;
  return (
    p.check.triangles === q.check.triangles &&
    Math.abs(p.check.volume - q.check.volume) <= 1e-6 * Math.max(1, Math.abs(p.check.volume)) &&
    p.min.every((v, i) => Math.abs(v - q.min[i]!) <= 1e-6) &&
    p.max.every((v, i) => Math.abs(v - q.max[i]!) <= 1e-6) &&
    sameVertices(a.mesh, b.mesh)
  );
}

interface Run {
  value?: number;
  built: BuildOutcome;
  walls?: WallReport;
  /** Builds the same geometry as the design as it is. */
  same: boolean;
}

/** What went wrong with one render, or undefined when it built a closed solid. */
function problem({ built }: Pick<Run, "built">): string | undefined {
  if (isEmptyModel(built.report)) return "the model is empty";
  if (!built.geometry || !built.file) {
    const first = built.report.errors[0];
    return first
      ? `${first.message}${first.line ? ` (line ${first.line})` : ""}`
      : "the model could not be built";
  }
  if (built.geometry.closed === false) {
    const c = built.geometry.check;
    return `the mesh is OPEN${c ? ` (${c.openEdges} open edges, ${c.flippedEdges} flipped)` : ""}`;
  }
  return undefined;
}

const wallText = (w: WallReport | undefined) => {
  if (!w?.thinnest) return undefined;
  const at = w.thinnest.at.map(mm).join(", ");
  return w.thinnest.thickness < w.limit
    ? `thinnest wall about ${mm(w.thinnest.thickness)} mm at (${at}), ${Math.max(1, Math.round(w.thinShare * 100))} % of the surface on walls under ${w.limit} mm`
    : `thinnest wall about ${mm(w.thinnest.thickness)} mm`;
};

const sizeText = (b: BuildOutcome) => (b.geometry ? `${b.geometry.size.map(mm).join(" × ")} mm` : "");

export function registerStressTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "check_parameters",
    {
      title: "Check parameter ranges",
      description: `OpenSCAD: renders a design with each number parameter set to the ends of its Customizer range (the first and last entry of a dropdown; 10 % below and above the current value where no range is set; at least 1 apart for whole numbers), one parameter at a time with the others at their current values, plus once as it is. Reports for each value whether it fails (an ERROR line, such as a failed assert(), with its message and line), gives an empty model or an open mesh, and the thinnest wall, sampled with rays from 400 points on the surface into the material, when it is under \`min_wall\` (default ${DEFAULT_MIN_WALL} mm, two 0.4 mm lines); and the parameters whose values leave the rendered geometry identical (same volume, bounding box and facet count, and every vertex in the same place), which the model does not use with the current values of the others. Number parameters only, without \`part\` and $ variables; at most ${MAX_STRESS_PARAMS} per call, the first ones in the file unless \`names\` picks them. \`params\` sets values for every render, e.g. a \`part\` value. Each value is a full render. Writes no export or image.`,
      inputSchema: z.object({
        name: designName,
        names: z
          .array(z.string().min(1).max(60))
          .min(1)
          .max(MAX_STRESS_PARAMS)
          .optional()
          .describe(`The number parameters to try. Default: the first ${MAX_STRESS_PARAMS} in the file.`),
        params: paramsArg,
        min_wall: z
          .number()
          .positive()
          .max(10)
          .optional()
          .describe(`Walls thinner than this (mm) are reported. Default ${DEFAULT_MIN_WALL}.`),
      }),
      annotations: READ,
    },
    safe(async ({ name, names, params, min_wall }, ctx) => {
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const signal = ctx.mcpReq.signal;
      const limit = min_wall ?? DEFAULT_MIN_WALL;
      const all = await readParameters(bin, design, config, signal);
      const numbers = all.filter(isNumberParam);
      let chosen: DesignParameter[];
      if (names) {
        chosen = names.map((n) => {
          const p = all.find((q) => q.name === n);
          if (!p) {
            throw new UserError(
              `"${n}" is not a parameter of the design. Its number parameters: ${numbers.map((q) => q.name).join(", ") || "none"}.`,
            );
          }
          if (!isNumberParam(p)) {
            throw new UserError(`"${n}" is not a number parameter; check_parameters tries numbers only.`);
          }
          return p;
        });
      } else {
        chosen = numbers.slice(0, MAX_STRESS_PARAMS);
      }
      if (params) chosen = chosen.filter((p) => !(p.name in params));
      if (chosen.length === 0) {
        throw new UserError(
          "The design has no number parameter to try (Customizer values at the top of the file, before the first module). Add them, or name others in `names`.",
        );
      }
      const skipped = names ? [] : numbers.slice(MAX_STRESS_PARAMS).map((p) => p.name);

      const jobs: { param: DesignParameter; value: number }[] = [];
      const sources = new Map<string, string>();
      for (const p of chosen) {
        const { values, source } = stressValues(p);
        sources.set(p.name, source);
        for (const value of values) jobs.push({ param: p, value });
      }

      const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-mcp-stress-"));
      const started = Date.now();
      let runs: (Run & { param?: DesignParameter })[];
      const render = async (i: number, job?: { param: DesignParameter; value: number }) => {
        const merged: Params = { ...params, ...(job ? { [job.param.name]: job.value } : {}) };
        const built = await buildModel(bin, design, config, {
          out: path.join(tmp, String(i), "model.stl"),
          format: "stl",
          params: merged,
          signal,
        });
        const check = built.geometry?.check;
        const walls =
          built.mesh && check
            ? wallThickness(built.mesh, {
                samples: WALL_SAMPLES,
                limit,
                skip: (t) => check.bodies[check.bodyOf[t]!]?.sheet === true,
              })
            : undefined;
        return { ...job, built, walls };
      };
      try {
        // First the design as it is: every other render is compared with its mesh.
        const current = await render(0);
        const others = await inBatches(
          jobs.map((job, i) => ({ job, i: i + 1 })),
          PARALLEL,
          async ({ job, i }) => {
            const run = await render(i, job);
            const same = !problem(run) && sameGeometry(run.built, current.built);
            // The mesh is not needed after this: keep memory flat over many renders.
            return { ...run, built: { ...run.built, mesh: undefined }, same };
          },
        );
        runs = [{ ...current, same: true }, ...others];
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }

      const base = runs[0]!;
      const baseProblem = problem(base);
      const head = `Design "${design.paths.slug}", version ${design.meta.version}: ${chosen.length} number parameter${chosen.length === 1 ? "" : "s"} tried, ${runs.length} full renders in ${duration(Date.now() - started)}${
        params
          ? `, with ${Object.entries(params)
              .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
              .join(", ")} in every render`
          : ""
      }.`;
      const lines = [head];
      const note = externalNote(design.external);
      if (note) lines.push(note);
      if (baseProblem) {
        return result(
          [
            ...lines,
            `As it is, the design does not build: ${baseProblem}. Fix that first; the ranges are not judged.`,
            formatValidation(base.built.report),
          ].join("\n"),
          { name: design.paths.slug, version: design.meta.version, ok: false, baseline_problem: baseProblem },
        );
      }
      const baseWalls = wallText(base.walls);
      lines.push(`As it is: ${sizeText(base.built)}${baseWalls ? `, ${baseWalls}` : ""}.`);
      const baseWall = base.walls?.thinnest?.thickness;
      const baseShare = baseWall !== undefined && baseWall < limit ? base.walls!.thinShare : undefined;

      const problems: string[] = [];
      const fine: string[] = [];
      const data: Record<string, unknown>[] = [];
      for (const p of chosen) {
        const own = runs.filter((r) => r.param === p);
        const results = own.map((r) => {
          const fault = problem(r);
          // Thin where it is not thin as it is; where it is (tooth tips, a knife edge), only when a
          // clearly larger share of the surface gets thin: single samples vary from mesh to mesh.
          const w = r.walls?.thinnest?.thickness;
          const thin =
            !fault &&
            r.walls &&
            w !== undefined &&
            w < limit &&
            (baseShare === undefined || r.walls.thinShare >= baseShare + THIN_SHARE_STEP)
              ? r.walls
              : undefined;
          return { r, fault, thin, same: r.same };
        });
        const range = `${sources.get(p.name)}: ${own.map((r) => r.value).join(" and ")}; now ${p.initial}`;
        const dead = results.length > 0 && results.every((x) => x.same);
        if (dead) {
          problems.push(
            `- ${p.name} (${range}): no effect, the rendered geometry is identical at every value. The code does not use it, or only where other values switch it on (e.g. another \`part\` value).`,
          );
        }
        for (const x of results) {
          if (x.fault) problems.push(`- ${p.name} = ${x.r.value} (${range}): ${x.fault}.`);
          else if (x.thin) problems.push(`- ${p.name} = ${x.r.value} (${range}): ${wallText(x.thin)}.`);
        }
        if (!dead && results.every((x) => !x.fault && !x.thin)) {
          fine.push(
            `- ${p.name} (${range}): ${results.map((x) => `${x.r.value} → ${sizeText(x.r.built)}`).join(", ")}`,
          );
        }
        data.push({
          name: p.name,
          initial: p.initial,
          tried: sources.get(p.name),
          no_effect: dead,
          values: results.map((x) => ({
            value: x.r.value,
            ok: !x.fault,
            ...(x.fault ? { problem: x.fault } : {}),
            ...(x.r.built.geometry ? { size: x.r.built.geometry.size.map(round) } : {}),
            ...(x.r.walls?.thinnest ? { thinnest_wall_mm: round(x.r.walls.thinnest.thickness) } : {}),
            ...(x.thin ? { thin: true } : {}),
            same_as_current: x.same,
          })),
        });
      }
      lines.push(
        problems.length ? `Found (${problems.length}):` : "Found nothing: every value built a closed solid.",
        ...problems,
      );
      if (fine.length) lines.push("Without findings (value → size):", ...fine);
      if (skipped.length) {
        lines.push(
          `Not tried: ${skipped.join(", ")} (at most ${MAX_STRESS_PARAMS} per call; name them in \`names\`).`,
        );
      }
      return result(lines.join("\n"), {
        name: design.paths.slug,
        version: design.meta.version,
        min_wall_mm: limit,
        current: {
          size: base.built.geometry?.size.map(round),
          ...(base.walls?.thinnest ? { thinnest_wall_mm: round(base.walls.thinnest.thickness) } : {}),
        },
        parameters: data,
        findings: problems.length,
        ...(skipped.length ? { not_tried: skipped } : {}),
      });
    }),
  );
}
