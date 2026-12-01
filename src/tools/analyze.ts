/** analyze_design: the real size of the model and whether it fits the printer. */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as z from "zod/v4";
import { buildModel, formatValidation, type Validation } from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { designName, externalNote, validationData } from "./designs.js";
import { describeGeometry, selectPrinters } from "./geometry.js";
import { duration, paramsArg, READ, result, safe, type ToolEnv } from "./util.js";

export const printerArg = z
  .string()
  .max(60)
  .optional()
  .describe(
    'Printer to check against: a configured or built-in profile id (e.g. "a1mini") or a build volume "WIDTHxDEPTHxHEIGHT" in mm. Default: every configured profile.',
  );

/** The run failed only because nothing was left to export. */
export function isEmptyModel(report: Validation): boolean {
  return (
    report.errors.length > 0 &&
    report.errors.every((e) => /^Current top level object is empty/.test(e.message))
  );
}

export function registerAnalyzeTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "analyze_design",
    {
      title: "Analyze a design",
      description:
        "OpenSCAD: renders the final geometry of a design and reports its size and bounding box in mm, facet count, whether the mesh is a closed solid, whether the part sits on z = 0, and whether it fits the build volume of each configured printer (also turned 90° around Z). Writes no file. `params` analyzes a variant without changing the design; a variant without geometry (for example an intersection of two parts that do not touch) is reported as empty, not as an error.",
      inputSchema: z.object({ name: designName, printer: printerArg, params: paramsArg }),
      annotations: READ,
    },
    safe(async ({ name, printer, params }, ctx) => {
      const design = await readDesign(config, name);
      const printers = selectPrinters(config.printers, printer);
      const { bin } = await env.openscad();
      const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-mcp-analyze-"));
      try {
        const built = await buildModel(bin, design, config, {
          out: path.join(tmp, "model.3mf"),
          format: "3mf",
          params,
          signal: ctx.mcpReq.signal,
        });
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
              "Empty: with these parameter overrides the model has no geometry. If the overrides switch on an overlap check (an intersection of two parts), the parts do not overlap.",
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
        const geo = describeGeometry(built.geometry, printers, design.code);
        return result(
          [head, note, externalNote(design.external), ...geo.lines, formatValidation(built.report)]
            .filter(Boolean)
            .join("\n"),
          {
            name: design.paths.slug,
            version: design.meta.version,
            ...geo.data,
            ...validationData(built.report),
          },
        );
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }),
  );
}
