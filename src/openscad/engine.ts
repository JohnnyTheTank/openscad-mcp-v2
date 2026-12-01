/** What the tools ask OpenSCAD to do with a design: validate it and render images of it. */
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { Config } from "../config.js";
import type { DesignPaths } from "../workspace/paths.js";
import { imageArgs, type Params, type RenderMode, type ViewName, validateArgs } from "./args.js";
import { type Diagnostic, withSourceExcerpts } from "./parse.js";
import { type RunReport, runOpenScad, toReport } from "./run.js";

export type ReportedDiagnostic = Diagnostic & { source?: string };

export interface Validation extends Omit<RunReport, "errors" | "warnings"> {
  errors: ReportedDiagnostic[];
  /** Warnings of the design itself. */
  warnings: ReportedDiagnostic[];
  /** Warnings raised inside library files; the design did not cause them and cannot fix them. */
  libraryWarnings: ReportedDiagnostic[];
}

export interface DesignRef {
  paths: DesignPaths;
  code: string;
}

/** OpenSCAD runs inside the design's folder, so it names the design by its bare file name. */
export const scadFileName = (paths: DesignPaths) => `${paths.slug}.scad`;

/** "…/libraries/NopSCADlib/vitamins/x.scad" → "NopSCADlib/vitamins/x.scad" */
function shortFile(file: string): string {
  const at = file.lastIndexOf("/libraries/");
  return at >= 0 ? file.slice(at + "/libraries/".length) : file;
}

/**
 * Adds source excerpts to the diagnostics that point into the design's own file and sets the
 * warnings from other files (libraries) apart.
 */
export function annotate(report: RunReport, design: DesignRef): Validation {
  const file = scadFileName(design.paths);
  const tidy = (list: Diagnostic[]) =>
    withSourceExcerpts(list, file, design.code).map((d) => (d.file ? { ...d, file: shortFile(d.file) } : d));
  const warnings = tidy(report.warnings);
  const own = (d: ReportedDiagnostic) => d.file === undefined || d.file === file;
  return {
    ...report,
    errors: tidy(report.errors),
    warnings: warnings.filter(own),
    libraryWarnings: warnings.filter((d) => !own(d)),
  };
}

/**
 * Evaluates the design without computing geometry (about 0.2 s): syntax errors, unknown variables
 * and modules, failed asserts, echo output. Geometry problems only show up in a render.
 */
export async function validate(
  bin: string,
  design: DesignRef,
  config: Pick<Config, "previewTimeoutMs">,
  opts: { signal?: AbortSignal; params?: Params } = {},
): Promise<Validation> {
  const run = await runOpenScad(bin, {
    args: validateArgs(scadFileName(design.paths), opts.params),
    cwd: design.paths.dir,
    timeoutMs: config.previewTimeoutMs,
    signal: opts.signal,
  });
  return annotate(toReport(run, config.previewTimeoutMs), design);
}

function formatDiagnostic(d: ReportedDiagnostic): string {
  const where = d.line !== undefined ? `${d.file ? `${d.file}:` : "line "}${d.line}: ` : "";
  const times = d.count && d.count > 1 ? ` (×${d.count})` : "";
  const lines = [`- ${where}${d.message}${times}`];
  if (d.source) lines.push(d.source.replace(/^/gm, "    "));
  for (const t of d.trace ?? []) lines.push(`    trace: ${t}`);
  return lines.join("\n");
}

/** The console outcome as text the model can act on. */
export function formatValidation(v: Validation, opts: { maxEcho?: number } = {}): string {
  const out: string[] = [];
  const counts = `${v.errors.length} error${v.errors.length === 1 ? "" : "s"}, ${v.warnings.length} warning${v.warnings.length === 1 ? "" : "s"}`;
  out.push(v.ok ? `OpenSCAD: OK (${counts}).` : `OpenSCAD: FAILED (${counts}).`);
  if (v.errors.length) out.push("Errors:", ...v.errors.map(formatDiagnostic));
  if (v.warnings.length) out.push("Warnings:", ...v.warnings.slice(0, 30).map(formatDiagnostic));
  if (v.warnings.length > 30) out.push(`- … ${v.warnings.length - 30} more warnings`);
  if (v.libraryWarnings.length) {
    const files = [...new Set(v.libraryWarnings.map((w) => w.file))].slice(0, 3).join(", ");
    out.push(
      `Not counted: ${v.libraryWarnings.length} warning${v.libraryWarnings.length === 1 ? "" : "s"} from inside library files (${files}). The design did not cause them.`,
    );
  }
  const maxEcho = opts.maxEcho ?? 40;
  if (v.echo.length) {
    out.push("Echo:", ...v.echo.slice(0, maxEcho).map((e) => `- ${e}`));
    if (v.echo.length > maxEcho) out.push(`- … ${v.echo.length - maxEcho} more echo lines`);
  }
  if (!v.ok && v.other.length) out.push("Other output:", ...v.other.slice(-10).map((o) => `- ${o}`));
  return out.join("\n");
}

export interface RenderedView {
  view: ViewName;
  /** Absolute path of the PNG in the design's renders/ folder. */
  file: string;
  /** Base64 PNG. */
  data: string;
}

export interface RenderOutcome {
  /** Console outcome (the same for every view, taken from the first one). */
  report: Validation;
  images: RenderedView[];
  mode: RenderMode;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/**
 * Renders PNGs of the design, one OpenSCAD process per view. "render" computes the real geometry
 * first ($preview = false) and shows exactly what will be exported. "preview" is OpenSCAD's quick
 * OpenCSG view ($preview = true): it needs no geometry computation, but it can draw holes and
 * missing faces that are not in the model (concave extrusions without `convexity`).
 * A view only counts when OpenSCAD reported no error: a failed assert() still writes an image.
 */
export async function renderViews(
  bin: string,
  design: DesignRef,
  config: Pick<Config, "previewTimeoutMs" | "renderTimeoutMs" | "imageSize" | "colorScheme">,
  opts: {
    views: ViewName[];
    mode: RenderMode;
    params?: Params;
    size?: [number, number];
    signal?: AbortSignal;
    /** Default: the render timeout for "render", the preview timeout for "preview". */
    timeoutMs?: number;
  },
): Promise<RenderOutcome> {
  await mkdir(design.paths.renders, { recursive: true });
  const timeoutMs =
    opts.timeoutMs ?? (opts.mode === "render" ? config.renderTimeoutMs : config.previewTimeoutMs);
  const runs = await Promise.all(
    opts.views.map(async (view) => {
      const file = path.join(design.paths.renders, `${view}${opts.mode === "preview" ? "-preview" : ""}.png`);
      await rm(file, { force: true });
      const run = await runOpenScad(bin, {
        args: imageArgs({
          file: scadFileName(design.paths),
          out: file,
          view,
          mode: opts.mode,
          size: opts.size ?? config.imageSize,
          colorScheme: config.colorScheme,
          params: opts.params,
        }),
        cwd: design.paths.dir,
        timeoutMs,
        signal: opts.signal,
      });
      const report = toReport(run, timeoutMs);
      const png = report.ok ? await readFile(file).catch(() => undefined) : undefined;
      const data = png?.subarray(0, 4).equals(PNG_MAGIC) ? png.toString("base64") : undefined;
      if (report.ok && !data) {
        report.ok = false;
        report.errors.push({ severity: "error", message: `OpenSCAD wrote no image for the ${view} view.` });
      }
      return { view, file, report, data };
    }),
  );
  const first = runs.find((r) => !r.report.ok) ?? runs[0]!;
  return {
    report: annotate(first.report, design),
    images: runs.flatMap((r) => (r.data ? [{ view: r.view, file: r.file, data: r.data }] : [])),
    mode: opts.mode,
  };
}
