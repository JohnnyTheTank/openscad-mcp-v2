/**
 * The interactive 3D viewer (MCP Apps, `@modelcontextprotocol/ext-apps`): show_model opens it, the
 * app-only tool viewer_mesh feeds it the rendered mesh, and parameter changes in it go through
 * set_parameters like any other change.
 *
 * Clients announce MCP Apps with the `io.modelcontextprotocol/ui` extension; without it show_model
 * returns an image for the model. The host may still render the viewer: Claude Desktop's Code tab
 * does, on a connection that does not announce the extension (checked 2026-12-06). So viewer_mesh
 * is always callable; `visibility: ["app"]` keeps it away from the model in hosts with MCP Apps, and
 * the viewer takes the design name from the tool input when the result carries no structuredContent.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  getUiCapability,
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import type { ClientCapabilities } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { UserError } from "../errors.js";
import { compactMesh } from "../mesh/compact.js";
import { VIEW_CAPTIONS } from "../openscad/args.js";
import {
  buildModel,
  formatParameter,
  formatValidation,
  readParameters,
  renderViews,
} from "../openscad/engine.js";
import { readDesign } from "../workspace/designs.js";
import { designName, externalNote } from "./designs.js";
import { mm } from "./geometry.js";
import { duration, READ, result, safe, type ToolEnv } from "./util.js";

export const VIEWER_URI = "ui://openscad-mcp-v2/viewer.html";

/** A mesh larger than this is not sent to the viewer: the host would have to pass tens of MB. */
export const MAX_VIEWER_TRIANGLES = 1_500_000;

export function supportsApps(caps: ClientCapabilities | undefined): boolean {
  return getUiCapability(caps)?.mimeTypes?.includes(RESOURCE_MIME_TYPE) ?? false;
}

let cachedHtml: Promise<string> | undefined;

/**
 * The viewer page: one HTML file with three.js and the MCP Apps bridge inlined, because hosts
 * block scripts from CDNs. Built next to dist/index.js (`npm run build`, `npm run bundle`); run
 * from the sources (tsx, vitest) it is built on first use with esbuild, a devDependency.
 */
export function viewerHtml(): Promise<string> {
  cachedHtml ??= readFile(new URL("./viewer.html", import.meta.url), "utf8").catch(async () => {
    const script = new URL("../../scripts/build-viewer.ts", import.meta.url);
    try {
      const mod = (await import(script.href)) as { buildViewerHtml: () => Promise<string> };
      return await mod.buildViewerHtml();
    } catch (e) {
      throw new Error(
        `The 3D viewer page is missing next to the server (viewer.html) and could not be built: ${(e as Error).message}`,
      );
    }
  });
  cachedHtml.catch(() => {
    cachedHtml = undefined;
  });
  return cachedHtml;
}

export function registerViewerTools(env: ToolEnv) {
  const { server, config } = env;
  const clientHasApps = () => supportsApps(server.server.getClientCapabilities());

  registerAppTool(
    server,
    "show_model",
    {
      title: "Show the model in 3D",
      description:
        "OpenSCAD: shows the rendered model of a design in an interactive 3D viewer in the chat, in clients that render MCP Apps (Claude, VS Code, Goose and others): the user can turn and zoom it, and the Customizer parameters are sliders, checkboxes and lists there. A change in the viewer is saved with set_parameters as a new version, and the viewer renders the model again. In clients without MCP Apps the result is an image of the rendered model instead.",
      inputSchema: z.object({ name: designName }),
      annotations: READ,
      _meta: { ui: { resourceUri: VIEWER_URI } },
    },
    safe(async ({ name }, ctx) => {
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const parameters = await readParameters(bin, design, config, ctx.mcpReq.signal);
      const head = `Design "${design.paths.slug}", version ${design.meta.version}`;
      const listing = parameters.length
        ? ["Parameters in the viewer:", ...parameters.map(formatParameter)]
        : ["The design has no parameters, so the viewer shows the model only."];
      if (clientHasApps()) {
        return result(
          [
            `${head} is shown in the interactive 3D viewer. The user can turn it and change its parameters there; every change is saved as a new version (origin set-parameters), so list_versions or get_design shows what the user picked.`,
            externalNote(design.external),
            ...listing,
          ]
            .filter(Boolean)
            .join("\n"),
          { name: design.paths.slug, version: design.meta.version, viewer: VIEWER_URI, parameters },
        );
      }
      const mode = await env.imageMode(ctx.mcpReq.signal);
      const rendered = await renderViews(bin, design, config, {
        views: ["iso"],
        mode,
        signal: ctx.mcpReq.signal,
      });
      const img = rendered.images[0];
      return result(
        [
          `${head}: this client does not show MCP Apps, so here is an image of the model (${rendered.mode}, ${duration(rendered.report.durationMs)}) instead of the 3D viewer.`,
          externalNote(design.external),
          formatValidation(rendered.report),
          ...listing,
        ]
          .filter(Boolean)
          .join("\n"),
        { name: design.paths.slug, version: design.meta.version },
        img ? [{ data: img.data, mimeType: "image/png", caption: VIEW_CAPTIONS[img.view] }] : [],
      );
    }),
  );

  registerAppTool(
    server,
    "viewer_mesh",
    {
      title: "Mesh for the 3D viewer",
      description:
        "OpenSCAD: renders the current version of a design and returns its mesh packed for the 3D viewer (welded vertices, 16-bit coordinates in the bounding box, base64), with the parameters and the size. Called by the viewer of show_model.",
      inputSchema: z.object({ name: designName }),
      annotations: READ,
      _meta: { ui: { resourceUri: VIEWER_URI, visibility: ["app"] } },
    },
    safe(async ({ name }, ctx) => {
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const signal = ctx.mcpReq.signal;
      const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-mcp-viewer-"));
      try {
        const [built, parameters] = await Promise.all([
          buildModel(bin, design, config, { out: path.join(tmp, "model.stl"), format: "stl", signal }),
          readParameters(bin, design, config, signal),
        ]);
        if (!built.report.ok || !built.geometry) {
          throw new UserError(
            `Design "${design.paths.slug}", version ${design.meta.version} could not be rendered.\n${formatValidation(built.report)}`,
          );
        }
        if (!built.mesh) {
          throw new UserError("The rendered mesh is too large to read.");
        }
        if (built.mesh.count > MAX_VIEWER_TRIANGLES) {
          throw new UserError(
            `The model has ${built.mesh.count} triangles, more than the viewer takes (${MAX_VIEWER_TRIANGLES}). Lower $fn or $fa/$fs for the preview.`,
          );
        }
        const g = built.geometry;
        return result(
          `Mesh of "${design.paths.slug}", version ${design.meta.version}: ${built.mesh.count} triangles, ${mm(g.size[0])} × ${mm(g.size[1])} × ${mm(g.size[2])} mm (rendered in ${duration(built.report.durationMs)}).`,
          {
            name: design.paths.slug,
            version: design.meta.version,
            size_mm: g.size,
            bounding_box: { min: g.min, max: g.max },
            parameters,
            warnings: built.report.warnings.map((w) => w.message),
            mesh: compactMesh(built.mesh),
          },
        );
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }),
  );
  const previous = server.server.oninitialized;
  server.server.oninitialized = () => {
    previous?.();
    const apps = clientHasApps();
    console.error(
      `[openscad-mcp-v2] client shows MCP Apps: ${apps ? "yes, show_model opens the 3D viewer" : "no, show_model returns an image"}`,
    );
  };

  registerAppResource(
    server,
    "3D viewer",
    VIEWER_URI,
    {
      title: "OpenSCAD 3D viewer",
      description:
        "Interactive 3D view of a design with its Customizer parameters (MCP Apps); opened by show_model.",
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: RESOURCE_MIME_TYPE, text: await viewerHtml() }],
    }),
  );
}
