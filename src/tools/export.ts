/** export_design: the print-ready file. This is where this server's job ends. */
import { createHash } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import * as z from "zod/v4";
import type { Config } from "../config.js";
import { UserError } from "../errors.js";
import { MAX_MESH_BYTES, readMesh } from "../mesh/read.js";
import type { ExportFormat, Params } from "../openscad/args.js";
import {
  type BuildOutcome,
  buildModel,
  type DesignParameter,
  formatValidation,
  readParameters,
} from "../openscad/engine.js";
import { readDesign, scratchName } from "../workspace/designs.js";
import { designSlug, versionLabel } from "../workspace/paths.js";
import { isEmptyModel, printerArg } from "./analyze.js";
import { designName, externalNote, validationData } from "./designs.js";
import { describeGeometry, selectPrinters } from "./geometry.js";
import { isAsm, isRef, partGroups } from "./parts.js";
import { duration, paramsArg, result, safe, type ToolEnv, WRITE_IDEMPOTENT } from "./util.js";

const kB = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} kB`;

export const HANDOFF = `Next step: this file is the model, not a print job. A slicer (Bambu Studio, OrcaSlicer, PrusaSlicer) turns it into one; a printer MCP server that slices can take the path as it is. Start a print only after the user asked for it in this conversation.`;

const NO_PARTS =
  'For `parts` the design needs a string parameter `part` with a Customizer list of its parts, e.g. `part = "all"; // [all, box, lid, asm_box, asm_lid]`, where "all" is the print plate, every plain value draws that one part alone on z = 0 in its print orientation, and asm_<name> draws it in its position of use. Add it with update_design, or export without `parts`.';

/** At most this many parts per export: each is a full render, and a file can list any number of values. */
export const MAX_PARTS = 20;

/**
 * The values `parts` exports, in order: for `true` the print plate, every print part and every
 * asm_ part; for a list, the values it names. ref_ values draw the user's object and are never
 * exported.
 */
export function partValues(parameters: DesignParameter[], wanted: true | string[] = true): string[] {
  const groups = partGroups(parameters);
  if (!groups) throw new UserError(NO_PARTS);
  let values: string[];
  if (wanted === true) {
    values = [...(groups.plate ? [groups.plate] : []), ...groups.print, ...groups.asm];
    if (groups.print.length + groups.asm.length === 0) throw new UserError(NO_PARTS);
  } else {
    values = [...new Set(wanted)];
    for (const v of values) {
      if (!groups.all.includes(v)) {
        throw new UserError(
          `"${v}" is not a value of the \`part\` parameter. Its values: ${groups.all.join(", ")}.`,
        );
      }
      if (isRef(v)) {
        throw new UserError(
          `"${v}" draws the user's object (a ref_ value) and is never exported. Leave it out of \`parts\`.`,
        );
      }
    }
  }
  if (values.length > MAX_PARTS) {
    throw new UserError(
      `The \`part\` parameter lists ${values.length} parts; \`parts\` exports at most ${MAX_PARTS} at once. Name the ones to export in \`parts\`.`,
    );
  }
  return values;
}

/** True when two files hold the same model: the same triangles, or the same bytes when a mesh cannot be read. */
async function sameModel(existing: string, built: BuildOutcome & { file: string }, format: ExportFormat) {
  const size = await stat(existing).then(
    (s) => s.size,
    () => undefined,
  );
  if (size === undefined) return false;
  if (built.mesh && size <= MAX_MESH_BYTES) {
    const old = await readMesh(existing, format).catch(() => undefined);
    if (old) {
      const a = built.mesh.triangles;
      const b = old.triangles;
      return (
        built.mesh.count === old.count &&
        Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(
          Buffer.from(b.buffer, b.byteOffset, b.byteLength),
        )
      );
    }
  }
  const [a, b] = await Promise.all([readFile(built.file), readFile(existing)]);
  return a.equals(b);
}

/**
 * buildModel that never replaces a different model. Without a file at `out` it writes there. With
 * one, it builds next to it and keeps the existing file when the mesh is the same (3MF files carry
 * a creation time and UUIDs, so their bytes differ on every export); a different mesh is refused,
 * so an export never loses an earlier one. The name can repeat with the same `file_name` and other
 * overrides, or after an included file changed.
 */
export async function buildExport(
  bin: string,
  design: Parameters<typeof buildModel>[1],
  config: Pick<Config, "renderTimeoutMs">,
  opts: { out: string; format: ExportFormat; params?: Params; title?: string; signal?: AbortSignal },
): Promise<BuildOutcome> {
  const exists = await stat(opts.out).then(
    () => true,
    () => false,
  );
  if (!exists) return buildModel(bin, design, config, opts);
  const built = await buildModel(bin, design, config, {
    ...opts,
    out: scratchName(opts.out, `check.${opts.format}`),
  });
  if (!built.file) return built;
  try {
    if (!(await sameModel(opts.out, { ...built, file: built.file }, opts.format))) {
      throw new UserError(
        `${opts.out} already exists with a different model, and an export never replaces one. Pass another \`file_name\` for this variant, or save the change as a new version first.`,
      );
    }
    return { ...built, file: opts.out, bytes: (await stat(opts.out)).size };
  } finally {
    await rm(built.file, { force: true });
  }
}

const POSITION_OF_USE =
  "Position of use: an asm_ value draws the part where it sits when assembled, not in its print orientation, so it is not checked against the bed. Print the part from its plain value or the plate.";

export function registerExportTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "export_design",
    {
      title: "Export a design",
      description:
        "OpenSCAD: renders the final geometry of a design and writes it to the design's exports folder as 3MF (default) or binary STL. Returns the absolute file path, the size and bounding box in mm, the volume, the fit per configured printer, the checks on the written mesh (closed solid, holes, inside-out faces, edges shared by 4 or more faces), bed contact and the print orientation stated in the code. The file name carries the version, so earlier exports stay, and the value of `part` when that is set; other overrides add a short hash, or `file_name`. An existing file of the same name is kept when the new model has the same mesh and is never replaced by a different one: the call fails then. `params` exports a variant without changing the design. `parts` writes one file per value of the design's string parameter `part` instead, each with its own size, fit and checks: `true` exports the print plate (all, print or layout), every part value and every asm_ value (a part in its position of use, not checked against the bed); a list exports the values it names. ref_ values (the user's object) and assembled/assembly are never exported. This server does not slice or print.",
      inputSchema: z.object({
        name: designName,
        format: z.enum(["3mf", "stl"]).optional().describe('Default "3mf".'),
        printer: printerArg,
        params: paramsArg,
        parts: z
          .union([z.literal(true), z.array(z.string().min(1).max(60)).min(1).max(MAX_PARTS)])
          .optional()
          .describe(
            'true: one file for the plate, each part and each asm_ part; or a list of `part` values, e.g. ["box", "lid"].',
          ),
        file_name: z
          .string()
          .min(1)
          .max(60)
          .optional()
          .describe('Suffix for the file name instead of the hash of the overrides, e.g. "tall".'),
      }),
      annotations: WRITE_IDEMPOTENT,
    },
    safe(async ({ name, format, printer, params, parts, file_name }, ctx) => {
      const design = await readDesign(config, name);
      const printers = selectPrinters(config.printers, printer);
      const { bin } = await env.openscad();
      const fmt = format ?? "3mf";
      const overrides = Object.keys(params ?? {});
      const { part: _part, ...rest } = params ?? {};
      // A variant gets its own file name: the part it draws, and a hash of the other values or the suffix asked for.
      const variant = file_name
        ? `-${designSlug(file_name)}`
        : Object.keys(rest).length
          ? `-${createHash("sha256").update(JSON.stringify(rest)).digest("hex").slice(0, 6)}`
          : "";
      const fileName = (value: string | undefined) =>
        path.join(
          design.paths.exports,
          `${design.paths.slug}-v${versionLabel(design.meta.version)}${variant}${value ? `-${designSlug(value) || "part"}` : ""}.${fmt}`,
        );
      const note = overrides.length
        ? `Exported with parameter overrides: ${overrides.join(", ")}.`
        : undefined;

      if (parts) {
        if (params && "part" in params) {
          throw new UserError("`parts` sets `part` for every part itself; leave `part` out of `params`.");
        }
        const values = partValues(await readParameters(bin, design, config, ctx.mcpReq.signal), parts);
        const builds = await Promise.all(
          values.map(async (value) => ({
            value,
            built: await buildExport(bin, design, config, {
              out: fileName(value),
              format: fmt,
              params: { ...params, part: value },
              title: `${design.paths.slug} ${value}`,
              signal: ctx.mcpReq.signal,
            }),
          })),
        );
        const lines: string[] = [];
        const data: Record<string, unknown>[] = [];
        for (const { value, built } of builds) {
          if (built.file && built.geometry) {
            const asm = isAsm(value);
            const geo = describeGeometry(built.geometry, printers, design.code, { skipBed: asm });
            lines.push(
              `Part "${value}": ${built.file} (${kB(built.bytes ?? 0)}, rendered in ${duration(built.report.durationMs)})`,
              ...(asm ? [`  ${POSITION_OF_USE}`] : []),
              ...geo.lines.map((l) => `  ${l}`),
            );
            if (!built.report.ok || built.report.warnings.length)
              lines.push(`  ${formatValidation(built.report)}`);
            data.push({
              part: value,
              exported: true,
              path: built.file,
              bytes: built.bytes,
              ...(asm ? { position_of_use: true } : {}),
              ...geo.data,
            });
          } else {
            const empty = isEmptyModel(built.report);
            lines.push(
              empty
                ? `Part "${value}": not exported, the model is empty with part = "${value}". Draw that part when \`part\` has this value, or remove the value from the parameter's list.`
                : `Part "${value}": not exported.\n  ${formatValidation(built.report)}`,
            );
            data.push({
              part: value,
              exported: false,
              ...(empty ? { empty: true } : {}),
              ...validationData(built.report),
            });
          }
        }
        const done = data.filter((d) => d.exported).length;
        return result(
          [
            `Exported ${done} of ${values.length} parts of "${design.paths.slug}" version ${design.meta.version} as ${fmt.toUpperCase()}, one file per part:`,
            note,
            externalNote(design.external),
            ...lines,
            done < values.length
              ? "Fix the parts that failed with update_design and export again."
              : undefined,
            HANDOFF,
          ]
            .filter(Boolean)
            .join("\n"),
          {
            name: design.paths.slug,
            version: design.meta.version,
            format: fmt,
            exported: done === values.length,
            ...(overrides.length ? { params } : {}),
            parts: data,
          },
        );
      }

      const part = typeof params?.part === "string" ? params.part : undefined;
      if (part && isRef(part)) {
        throw new UserError(
          `part = "${part}" draws the user's object (a ref_ value), which is never exported.`,
        );
      }
      const asm = part !== undefined && isAsm(part);
      const out = fileName(part);
      const built = await buildExport(bin, design, config, {
        out,
        format: fmt,
        params,
        title: design.paths.slug,
        signal: ctx.mcpReq.signal,
      });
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
      const geo = describeGeometry(built.geometry, printers, design.code, { skipBed: asm });
      return result(
        [
          `Exported "${design.paths.slug}" version ${design.meta.version} as ${fmt.toUpperCase()} (${kB(built.bytes ?? 0)}, rendered in ${duration(built.report.durationMs)}):`,
          built.file,
          note,
          asm ? POSITION_OF_USE : undefined,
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
