/** Shared helpers for tool handlers: environment, results, errors. */
import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Config } from "../config.js";
import { UserError } from "../errors.js";
import { ParamError, type RenderMode } from "../openscad/args.js";
import type { GuiSystem } from "../openscad/gui.js";
import type { OpenScadLocation } from "../openscad/locate.js";

export interface ToolEnv {
  server: McpServer;
  config: Config;
  /** The OpenSCAD executable; rejects with a UserError that says how to install it. */
  openscad: () => Promise<OpenScadLocation>;
  /**
   * How images are rendered unless a call says otherwise: "render" (exact geometry) when the
   * installed OpenSCAD has the fast Manifold backend, "preview" on older builds where a full
   * render can take minutes.
   */
  imageMode: (signal?: AbortSignal) => Promise<RenderMode>;
  /** The operating-system side of the OpenSCAD window; replaced in tests. */
  guiSystem?: GuiSystem;
}

/**
 * Annotation presets. Every tool works on local files only, so `openWorldHint` is false.
 *
 * READ tools change nothing the user made, but they keep the workspace's bookkeeping: reading a
 * design (`readDesign`) appends an `external-edit` version when the .scad file differs from the
 * latest version, and `render_views` rewrites its PNGs in the design's `renders/` folder. Both stay
 * inside the workspace and lose nothing.
 */
export const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
/** Adds files or versions; nothing existing is lost. */
export const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
/** Writes files, and calling it again with the same input leaves the same state. */
export const WRITE_IDEMPOTENT = { ...WRITE, idempotentHint: true } as const;

/** The page of the interactive 3D viewer (MCP Apps), served by src/tools/viewer.ts. */
export const VIEWER_URI = "ui://openscad-mcp-v2/viewer.html";

/**
 * `_meta` of a tool whose result the host shows in the 3D viewer: show_model and the tools that
 * create or change a model. The link is fixed per tool, so error results get the viewer too; it
 * shows their text. Hosts without MCP Apps ignore it.
 */
export const VIEWER_META = { ui: { resourceUri: VIEWER_URI } };

export type Image = { data: string; mimeType: string; caption?: string };

export function text(t: string, extra: Partial<CallToolResult> = {}): CallToolResult {
  return { content: [{ type: "text", text: t }], ...extra };
}

/**
 * A tool result: readable text for the model, the same facts as `structuredContent`, and images.
 *
 * Some clients hand the model only `structuredContent` when a result has it and drop the content
 * blocks. The text is therefore mirrored into `structuredContent.message`, and results that carry
 * images come without `structuredContent`, so the images always arrive.
 */
export function result(message: string, data: Record<string, unknown>, images: Image[] = []): CallToolResult {
  if (images.length === 0) {
    return { content: [{ type: "text", text: message }], structuredContent: { ...data, message } };
  }
  const content: CallToolResult["content"] = [{ type: "text", text: message }];
  for (const img of images) {
    if (img.caption) content.push({ type: "text", text: img.caption });
    content.push({ type: "image", data: img.data, mimeType: img.mimeType });
  }
  return { content };
}

export function toolError(e: unknown): CallToolResult {
  if (e instanceof UserError || e instanceof ParamError) return text(e.message, { isError: true });
  if ((e as Error)?.name === "AbortError") return text("The request was cancelled.", { isError: true });
  console.error("[openscad-mcp-v2] tool failed:", e);
  return text(`Unexpected error: ${(e as Error)?.message ?? String(e)}`, { isError: true });
}

/** Wraps a handler so every failure becomes a model-readable `isError` result. */
export function safe<A>(fn: (args: A, ctx: ServerContext) => Promise<CallToolResult>) {
  return async (args: A, ctx: ServerContext): Promise<CallToolResult> => {
    try {
      return await fn(args, ctx);
    } catch (e) {
      return toolError(e);
    }
  };
}

/** "1.2 s" / "340 ms" */
export function duration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

const scalar = z.union([z.number(), z.boolean(), z.string().max(2000)]);
const paramValue = z.union([scalar, z.array(z.union([scalar, z.array(scalar).max(500)])).max(500)]);

/**
 * Typed parameter overrides: they reach OpenSCAD as literals, never as expressions. String and
 * list lengths mirror `toScadLiteral` in src/openscad/args.ts, so an oversized value is refused by
 * the schema before any work starts; the number of overrides is capped here, since each becomes
 * a `-D` argument of every OpenSCAD run of the call.
 */
export const MAX_PARAMS = 200;
export const paramsArg = z
  .record(z.string(), paramValue)
  .refine((r) => Object.keys(r).length <= MAX_PARAMS, {
    message: `At most ${MAX_PARAMS} parameter overrides per call.`,
  })
  .optional()
  .describe(
    'Parameter overrides as name → value, e.g. {"pole_diameter": 32, "label": "A"}. Values are numbers, booleans, strings or lists of those.',
  );

/** Runs `fn` over `items` with at most `limit` running at once; results keep the input order. */
export async function inBatches<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
