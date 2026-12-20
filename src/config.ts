/** Runtime configuration from environment variables. */
import { readFileSync } from "node:fs";
import os from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PRINTER, type PrinterProfile, parsePrinters } from "./printers.js";

export type PreviewPolicy = "auto" | "never";

export interface Config {
  version: string;
  /** Folder that holds one sub-folder per design. */
  workspace: string;
  /** OPENSCAD_PATH as given (absolute path or a command name); undefined = auto-detect. */
  openscadPath?: string;
  /** Active printer profiles; the first one is the default for fit checks. */
  printers: PrinterProfile[];
  /** Timeout of validation and preview renders in ms. */
  previewTimeoutMs: number;
  /**
   * Timeout of one full render in ms: render_views (also sections), analyze_design,
   * measure_design, check_assembly, check_parameters, export_design, show_model and viewer_mesh.
   */
  renderTimeoutMs: number;
  /** Width and height of rendered PNGs. */
  imageSize: [number, number];
  /**
   * "auto": create_design, update_design, set_parameters, restore_version and link_file attach an
   * image; "never": only render_views renders, or a call with `preview: true`.
   */
  preview: PreviewPolicy;
  colorScheme: string;
  /** May open_in_openscad switch on "Automatic Reload and Preview" in OpenSCAD's settings? */
  manageGuiPrefs: boolean;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

const warn = (message: string) => console.error(`[openscad-mcp-v2] ${message}`);

export function expandHome(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) return resolve(os.homedir(), p.slice(2));
  return p;
}

function positiveInt(name: string, raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const n = Number(raw);
  if (Number.isInteger(n) && n > 0) return n;
  warn(`${name}=${JSON.stringify(raw)} is not a positive whole number; using ${fallback}.`);
  return fallback;
}

function imageSize(raw: string | undefined): [number, number] {
  const fallback: [number, number] = [800, 600];
  if (!raw?.trim()) return fallback;
  const m = /^(\d{2,4})\s*[x,]\s*(\d{2,4})$/i.exec(raw.trim());
  const w = Number(m?.[1]);
  const h = Number(m?.[2]);
  if (m && w >= 64 && w <= 4096 && h >= 64 && h <= 4096) return [w, h];
  warn(`OPENSCAD_MCP_IMAGE_SIZE=${JSON.stringify(raw)} is not WIDTHxHEIGHT (64-4096); using 800x600.`);
  return fallback;
}

function packageRoot(): string {
  // Works from src/ (tsx, vitest) and dist/ (bundled).
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    try {
      readFileSync(resolve(dir, "package.json"));
      return dir;
    } catch {
      dir = resolve(dir, "..");
    }
  }
  return process.cwd();
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  let version = "0.0.0";
  try {
    version = JSON.parse(readFileSync(resolve(packageRoot(), "package.json"), "utf8")).version;
  } catch {
    /* keep the fallback */
  }
  let printers: PrinterProfile[];
  try {
    printers = parsePrinters(env.OPENSCAD_MCP_PRINTERS);
  } catch (e) {
    throw new ConfigError(`OPENSCAD_MCP_PRINTERS: ${(e as Error).message}`);
  }
  const preview = (env.OPENSCAD_MCP_PREVIEW ?? "auto").trim().toLowerCase();
  if (preview && preview !== "auto" && preview !== "never") {
    warn(
      `OPENSCAD_MCP_PREVIEW=${JSON.stringify(env.OPENSCAD_MCP_PREVIEW)} is neither "auto" nor "never"; using "auto".`,
    );
  }
  return {
    version,
    workspace: resolve(expandHome(env.OPENSCAD_MCP_WORKSPACE?.trim() || "~/openscad-designs")),
    openscadPath: env.OPENSCAD_PATH?.trim() ? expandHome(env.OPENSCAD_PATH.trim()) : undefined,
    printers: printers.length ? printers : [DEFAULT_PRINTER],
    previewTimeoutMs: positiveInt(
      "OPENSCAD_MCP_PREVIEW_TIMEOUT_MS",
      env.OPENSCAD_MCP_PREVIEW_TIMEOUT_MS,
      60_000,
    ),
    renderTimeoutMs: positiveInt(
      "OPENSCAD_MCP_RENDER_TIMEOUT_MS",
      env.OPENSCAD_MCP_RENDER_TIMEOUT_MS,
      300_000,
    ),
    imageSize: imageSize(env.OPENSCAD_MCP_IMAGE_SIZE),
    preview: preview === "never" ? "never" : "auto",
    colorScheme: env.OPENSCAD_MCP_COLORSCHEME?.trim() || "Tomorrow",
    manageGuiPrefs: !["false", "0", "no"].includes(
      (env.OPENSCAD_MCP_MANAGE_GUI_PREFS ?? "").trim().toLowerCase(),
    ),
  };
}
