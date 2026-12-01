/** render_views: PNG images of a design from several sides. */
import * as z from "zod/v4";
import { VIEW_NAMES, type ViewName } from "../openscad/args.js";
import { formatValidation, renderViews } from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { designName, externalNote, validationData } from "./designs.js";
import { duration, type Image, paramsArg, READ, result, safe, type ToolEnv } from "./util.js";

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

const DEFAULT_VIEWS: ViewName[] = ["iso", "front", "top", "right"];

export function registerRenderTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "render_views",
    {
      title: "Render views",
      description:
        'OpenSCAD: renders PNG images of a design from the chosen sides (iso, iso_back, front, back, left, right, top, bottom; default iso, front, top, right) and returns them with the console output. Mode "render" (the default when OpenSCAD has the Manifold backend) shows the exact geometry that would be exported. Mode "preview" is OpenSCAD\'s quick OpenCSG view with $preview = true; it can show holes or missing faces that are not in the model. `params` overrides parameters for this render only, without changing the file.',
      inputSchema: z.object({
        name: designName,
        views: z
          .array(z.enum(VIEW_NAMES as [ViewName, ...ViewName[]]))
          .min(1)
          .max(8)
          .optional()
          .describe("Sides to render. Default: iso, front, top, right."),
        mode: z
          .enum(["render", "preview"])
          .optional()
          .describe('Default: "render" with the Manifold backend, otherwise "preview".'),
        params: paramsArg,
      }),
      annotations: READ,
    },
    safe(async ({ name, views, mode, params }, ctx) => {
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const wanted = [...new Set(views ?? DEFAULT_VIEWS)];
      const rendered = await renderViews(bin, design, config, {
        views: wanted,
        mode: mode ?? (await env.imageMode(ctx.mcpReq.signal)),
        params,
        signal: ctx.mcpReq.signal,
      });
      const images: Image[] = rendered.images.map((img) => ({
        data: img.data,
        mimeType: "image/png",
        caption: VIEW_CAPTIONS[img.view],
      }));
      const overrides = Object.keys(params ?? {});
      const lines = [
        `Design "${design.paths.slug}", version ${design.meta.version}: ${images.length} of ${wanted.length} view${wanted.length === 1 ? "" : "s"} rendered (${rendered.mode}, ${duration(rendered.report.durationMs)} each).`,
        overrides.length ? `Parameter overrides for this render only: ${overrides.join(", ")}.` : undefined,
        externalNote(design.external),
        formatValidation(rendered.report),
        images.length ? `Files: ${rendered.images.map((i) => i.file).join(", ")}` : undefined,
      ].filter(Boolean);
      return result(
        lines.join("\n"),
        {
          name: design.paths.slug,
          version: design.meta.version,
          mode: rendered.mode,
          views: rendered.images.map((i) => ({ view: i.view, file: i.file })),
          ...validationData(rendered.report),
        },
        images,
      );
    }),
  );
}
