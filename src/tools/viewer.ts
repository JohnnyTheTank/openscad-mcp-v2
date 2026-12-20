/**
 * The interactive 3D viewer (MCP Apps, `@modelcontextprotocol/ext-apps`): show_model opens it, and
 * so do create_design, update_design, set_parameters and restore_version (`VIEWER_META`), so the
 * user sees every new model without asking. The app-only tool viewer_mesh feeds it the rendered
 * mesh, and parameter changes in it go through set_parameters like any other change. Those four
 * keep their images: the model checks its work with them, and results with images carry no
 * structuredContent (src/tools/util.ts), so the viewer takes the design name from the tool input.
 *
 * Clients announce MCP Apps with the `io.modelcontextprotocol/ui` extension; without it show_model
 * returns an image for the model. The host may still render the viewer: Claude Desktop's Code tab
 * does, on a connection that does not announce the extension (checked 2026-12-06). So viewer_mesh
 * is always callable; `visibility: ["app"]` keeps it away from the model in hosts with MCP Apps, and
 * the viewer takes the design name from the tool input when the result carries no structuredContent.
 */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  getUiCapability,
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import {
  type CallToolResult,
  CLIENT_CAPABILITIES_META_KEY,
  type ClientCapabilities,
  type ServerContext,
} from "@modelcontextprotocol/server";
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
import { duration, READ, result, safe, type ToolEnv, toolError, VIEWER_META, VIEWER_URI } from "./util.js";

export { VIEWER_URI };

/** A mesh larger than this is not sent to the viewer: the host would have to pass tens of MB. */
export const MAX_VIEWER_TRIANGLES = 1_500_000;

/**
 * Mesh results of the last few design states. With the viewer opening after every save, a
 * conversation holds many viewers, and a host that loads them again (scrolling back, reopening the
 * chat) asks for the same version from each: they share one render. The key holds the code, so a
 * file changed outside the server is rendered anew; `fresh` (the reload button) skips the cache,
 * for changes in an included file. Failed renders are not kept.
 */
const MESH_CACHE_SIZE = 3;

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
  cachedHtml ??= readFile(new URL("./viewer.html", import.meta.url), "utf8").catch(async (e: unknown) => {
    // Only a server run from its sources has scripts/ two folders up; a built one (dist/, the
    // .mcpb) would resolve that path somewhere outside the package.
    if (!import.meta.url.endsWith(".ts")) {
      throw new Error(
        `The 3D viewer page is missing next to the server (viewer.html): ${(e as Error).message}. Reinstall the package or run npm run build.`,
      );
    }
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

function firstLine(r: CallToolResult): string {
  const block = r.content?.find((c) => c.type === "text");
  return block && "text" in block ? (block.text.split("\n")[0] ?? "") : "";
}

/**
 * The capabilities the client declared: per request in the `_meta` envelope (protocol revision
 * 2026-07-28), else those of `initialize` on a 2025-era connection. The SDK types the envelope
 * loosely, hence the cast.
 */
export function requestCapabilities(ctx: ServerContext | undefined): ClientCapabilities | undefined {
  const envelope = ctx?.mcpReq.envelope as Record<string, unknown> | undefined;
  return envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;
}

export function registerViewerTools(env: ToolEnv) {
  const { server, config } = env;
  const clientHasApps = (ctx?: ServerContext) =>
    supportsApps(requestCapabilities(ctx) ?? server.server.getClientCapabilities());
  // Logged once to stderr (the host's MCP server log): whether the client announced MCP Apps.
  let logged = false;
  const logApps = (apps: boolean) => {
    if (logged) return;
    logged = true;
    console.error(
      `[openscad-mcp-v2] client shows MCP Apps: ${apps ? "yes, show_model and every save open the 3D viewer" : "no, show_model returns an image (the host may still render the viewer)"}`,
    );
  };
  const meshCache = new Map<string, Promise<CallToolResult>>();

  registerAppTool(
    server,
    "show_model",
    {
      title: "Show the model in 3D",
      description:
        "OpenSCAD: shows the rendered model of a design in an interactive 3D viewer in the chat, in clients that render MCP Apps (Claude, VS Code, Goose and others): the user can turn and zoom it, and the Customizer parameters are sliders, checkboxes and lists there. A change in the viewer is saved with set_parameters as a new version, and the viewer renders the model again. create_design, update_design, set_parameters and restore_version open the same viewer with their result. In clients without MCP Apps the result is an image of the rendered model instead.",
      inputSchema: z.object({ name: designName }),
      annotations: READ,
      _meta: VIEWER_META,
    },
    safe(async ({ name }, ctx) => {
      const design = await readDesign(config, name);
      const { bin } = await env.openscad();
      const parameters = await readParameters(bin, design, config, ctx.mcpReq.signal);
      const head = `Design "${design.paths.slug}", version ${design.meta.version}`;
      const listing = parameters.length
        ? ["Parameters in the viewer:", ...parameters.map(formatParameter)]
        : ["The design has no parameters, so the viewer shows the model only."];
      const apps = clientHasApps(ctx);
      logApps(apps);
      if (apps) {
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

  /** Renders the current state of a design into a packed mesh for the viewer. */
  async function meshResult(design: Awaited<ReturnType<typeof readDesign>>): Promise<CallToolResult> {
    const { bin } = await env.openscad();
    // No caller's signal: the render is shared by every viewer that asks for this state, and one
    // viewer going away must not cancel it for the others. The render timeout still bounds it.
    const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-mcp-viewer-"));
    try {
      const [built, parameters] = await Promise.all([
        buildModel(bin, design, config, { out: path.join(tmp, "model.stl"), format: "stl" }),
        readParameters(bin, design, config),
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
    } catch (e) {
      return toolError(e);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  registerAppTool(
    server,
    "viewer_mesh",
    {
      title: "Mesh for the 3D viewer",
      description:
        "OpenSCAD: renders the current version of a design and returns its mesh packed for the 3D viewer (welded vertices, 16-bit coordinates in the bounding box, base64), with the parameters and the size. Called by the 3D viewer.",
      inputSchema: z.object({
        name: designName,
        fresh: z
          .boolean()
          .optional()
          .describe("Render again even when this version was just rendered (e.g. an included file changed)."),
      }),
      annotations: READ,
      _meta: { ui: { resourceUri: VIEWER_URI, visibility: ["app"] } },
    },
    async ({ name, fresh }) => {
      // Logged to stderr, which hosts keep in their MCP server log: the one place that shows
      // whether a viewer's request reached the server at all (a viewer stuck on "Loading…" in
      // Claude Desktop's Code tab never sent one, 2026-12-07).
      const started = performance.now();
      let label = `${name} v?`;
      let res: CallToolResult;
      try {
        const design = await readDesign(config, name);
        label = `${design.paths.slug} v${design.meta.version}`;
        const key = `${design.paths.scad}@${design.meta.version}#${createHash("sha1").update(design.code).digest("hex")}`;
        let pending = fresh ? undefined : meshCache.get(key);
        if (!pending) {
          pending = meshResult(design);
          meshCache.delete(key);
          meshCache.set(key, pending);
          while (meshCache.size > MESH_CACHE_SIZE) meshCache.delete(meshCache.keys().next().value!);
          void pending.then((r) => {
            if (r.isError && meshCache.get(key) === pending) meshCache.delete(key);
          });
        }
        res = await pending;
      } catch (e) {
        res = toolError(e);
      }
      const ms = Math.round(performance.now() - started);
      const outcome = res.isError
        ? `err (${firstLine(res).slice(0, 160)})`
        : `ok (${(res.structuredContent as { mesh?: { triangles?: number } } | undefined)?.mesh?.triangles ?? "?"} triangles)`;
      console.error(`[openscad-mcp-v2] viewer_mesh ${label}: ${outcome}, ${ms} ms`);
      return res;
    },
  );
  // A 2025-era connection says it at `initialize`, before any tool call; a 2026-07-28 one has no
  // initialize, and the first show_model call logs it from its request.
  const previous = server.server.oninitialized;
  server.server.oninitialized = () => {
    previous?.();
    logApps(clientHasApps());
  };

  registerAppResource(
    server,
    "3D viewer",
    VIEWER_URI,
    {
      title: "OpenSCAD 3D viewer",
      description:
        "Interactive 3D view of a design with its Customizer parameters (MCP Apps); opened by show_model and by the tools that create or change a model.",
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: RESOURCE_MIME_TYPE, text: await viewerHtml() }],
    }),
  );
}
