/** render_views: PNG images of a design from several sides. */
import * as z from "zod/v4";
import { UserError } from "../errors.js";
import { VIEW_CAPTIONS, VIEW_NAMES, type ViewName } from "../openscad/args.js";
import {
  formatValidation,
  type RenderOutcome,
  readParameters,
  renderSection,
  renderViews,
  SECTION_VIEW,
  type Section,
} from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { assemblyValues, renderAssembly } from "./assembly.js";
import { designName, externalNote, validationData } from "./designs.js";
import { requireParts } from "./parts.js";
import { duration, type Image, paramsArg, READ, result, safe, type ToolEnv } from "./util.js";

const DEFAULT_VIEWS: ViewName[] = ["iso", "front", "top", "right"];

export function registerRenderTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "render_views",
    {
      title: "Render views",
      description:
        'OpenSCAD: renders PNG images of a design from the chosen sides (iso, iso_back, front, back, left, right, top, bottom; default iso, front, top, right) and returns them with the console output. Mode "render" (the default when OpenSCAD has the Manifold backend) shows the exact geometry that would be exported; its top and bottom views are shaded by height (lighter is closer to the viewer), so parts standing on a plate show. Mode "preview" is OpenSCAD\'s quick OpenCSG view with $preview = true; it can show holes or missing faces that are not in the model. `params` overrides parameters for this render only, without changing the file. `section` cuts the model open at a plane (always rendered geometry): it removes the part in front of (y < at), right of (x > at) or above (z > at) the plane, so the front, right or top view looks at the cut face; default views with a section: that view and iso. `assembly: true` renders every asm_ and ref_ value of the string parameter `part` of the design into its own mesh and shows them together in their own colours (ref_ values grey; the caption names the colours), also cut open with `section`, where the cut faces of each part get a lighter shade of its colour.',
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
        section: z
          .object({
            axis: z.enum(["x", "y", "z"]).describe("Normal of the cutting plane."),
            at: z.number().optional().describe("Position of the plane on that axis in mm. Default: 0."),
          })
          .optional()
          .describe(
            'Cut the model open, e.g. {axis: "y", at: 0} to see a fit, a thread or a wall in profile.',
          ),
        assembly: z
          .boolean()
          .optional()
          .describe("true: all asm_ parts and ref_ objects together, each in its own colour."),
      }),
      annotations: READ,
    },
    safe(async ({ name, views, mode, params, section, assembly }, ctx) => {
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const cut: Section | undefined = section ? { axis: section.axis, at: section.at ?? 0 } : undefined;
      if ((cut || assembly) && mode === "preview") {
        throw new UserError(
          `${assembly ? "An assembly is drawn from rendered meshes" : "A section is cut from the rendered geometry"}; leave \`mode\` out or use "render". To see placeholders or parts together, use \`assembly: true\` with asm_ and ref_ values of \`part\`.`,
        );
      }
      if (assembly && params && "part" in params) {
        throw new UserError("`assembly: true` sets `part` for every part itself; leave it out of `params`.");
      }
      const wanted = [...new Set(views ?? (cut ? [SECTION_VIEW[cut.axis], "iso" as const] : DEFAULT_VIEWS))];
      let legend: string | undefined;
      let rendered: RenderOutcome;
      if (assembly) {
        const groups = requireParts(
          await readParameters(bin, design, config, ctx.mcpReq.signal),
          "`assembly: true`",
        );
        const scene = await renderAssembly(bin, design, config, {
          values: assemblyValues(groups.all, undefined),
          views: wanted,
          section: cut,
          params,
          signal: ctx.mcpReq.signal,
        });
        legend = scene.legend;
        rendered = scene;
      } else {
        rendered = cut
          ? await renderSection(bin, design, config, {
              views: wanted,
              section: cut,
              params,
              signal: ctx.mcpReq.signal,
            })
          : await renderViews(bin, design, config, {
              views: wanted,
              mode: mode ?? (await env.imageMode(ctx.mcpReq.signal)),
              params,
              signal: ctx.mcpReq.signal,
            });
      }
      const images: Image[] = rendered.images.map((img) => ({
        data: img.data,
        mimeType: "image/png",
        caption: [VIEW_CAPTIONS[img.view], img.shading, legend ? `Colours: ${legend}.` : undefined]
          .filter(Boolean)
          .join(" "),
      }));
      const overrides = Object.keys(params ?? {});
      const lines = [
        `Design "${design.paths.slug}", version ${design.meta.version}: ${images.length} of ${wanted.length} view${wanted.length === 1 ? "" : "s"} rendered (${rendered.mode}, ${duration(rendered.report.durationMs)} each).`,
        legend
          ? `Assembly: every asm_ and ref_ value rendered on its own and shown together. Colours: ${legend}.`
          : undefined,
        cut
          ? `Cut open at ${cut.axis} = ${cut.at} mm: the part with ${cut.axis === "y" ? `y < ${cut.at}` : `${cut.axis} > ${cut.at}`} is removed; ${legend ? "the cut faces are a lighter shade of each part's colour" : "the cut faces are orange"}.`
          : undefined,
        rendered.note,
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
          ...(cut ? { section: cut } : {}),
          ...(legend ? { assembly: legend } : {}),
          views: rendered.images.map((i) => ({ view: i.view, file: i.file })),
          ...validationData(rendered.report),
        },
        images,
      );
    }),
  );
}
