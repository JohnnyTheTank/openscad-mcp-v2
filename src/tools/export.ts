/** export_design: the print-ready file. This is where this server's job ends. */
import { createHash } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import { buildModel, formatValidation } from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { versionLabel } from "../workspace/paths.js";
import { printerArg } from "./analyze.js";
import { designName, externalNote, validationData } from "./designs.js";
import { describeGeometry, selectPrinters } from "./geometry.js";
import { duration, paramsArg, result, safe, type ToolEnv, WRITE_IDEMPOTENT } from "./util.js";

const kB = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} kB`;

export const HANDOFF = `Next step: this file is the model, not a print job. A slicer (Bambu Studio, OrcaSlicer, PrusaSlicer) turns it into one; a printer MCP server that slices can take the path as it is. Start a print only after the user asked for it in this conversation.`;

export function registerExportTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "export_design",
    {
      title: "Export a design",
      description:
        "OpenSCAD: renders the final geometry of a design and writes it to the design's exports folder as 3MF (default) or binary STL. Returns the absolute file path, the size and bounding box in mm, the fit per configured printer, the mesh and bed-contact checks and the print orientation stated in the code. The file name carries the version, so earlier exports stay. `params` exports a variant without changing the design. This server does not slice or print.",
      inputSchema: z.object({
        name: designName,
        format: z.enum(["3mf", "stl"]).optional().describe('Default "3mf".'),
        printer: printerArg,
        params: paramsArg,
      }),
      annotations: WRITE_IDEMPOTENT,
    },
    safe(async ({ name, format, printer, params }, ctx) => {
      const design = await readDesign(config, name);
      const printers = selectPrinters(config.printers, printer);
      const { bin } = await env.openscad();
      const fmt = format ?? "3mf";
      const overrides = Object.keys(params ?? {});
      // A variant gets its own file name, derived from its values.
      const variant = overrides.length
        ? `-${createHash("sha256").update(JSON.stringify(params)).digest("hex").slice(0, 6)}`
        : "";
      const out = path.join(
        design.paths.exports,
        `${design.paths.slug}-v${versionLabel(design.meta.version)}${variant}.${fmt}`,
      );
      const built = await buildModel(bin, design, config, {
        out,
        format: fmt,
        params,
        title: design.paths.slug,
        signal: ctx.mcpReq.signal,
      });
      const note = overrides.length
        ? `Exported with parameter overrides: ${overrides.join(", ")}.`
        : undefined;
      if (!built.file || !built.geometry) {
        return result(
          [
            `Not exported: "${design.paths.slug}" version ${design.meta.version} could not be built.`,
            externalNote(design.external),
            formatValidation(built.report),
            "Fix the errors with update_design and export again.",
          ]
            .filter(Boolean)
            .join("\n"),
          {
            name: design.paths.slug,
            version: design.meta.version,
            exported: false,
            ...validationData(built.report),
          },
        );
      }
      const geo = describeGeometry(built.geometry, printers, design.code);
      return result(
        [
          `Exported "${design.paths.slug}" version ${design.meta.version} as ${fmt.toUpperCase()} (${kB(built.bytes ?? 0)}, rendered in ${duration(built.report.durationMs)}):`,
          built.file,
          note,
          externalNote(design.external),
          ...geo.lines,
          formatValidation(built.report),
          HANDOFF,
        ]
          .filter(Boolean)
          .join("\n"),
        {
          name: design.paths.slug,
          version: design.meta.version,
          exported: true,
          path: built.file,
          format: fmt,
          bytes: built.bytes,
          ...(overrides.length ? { params } : {}),
          ...geo.data,
          ...validationData(built.report),
        },
      );
    }),
  );
}
