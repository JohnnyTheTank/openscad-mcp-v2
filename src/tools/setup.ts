/** check_setup and `openscad-mcp-v2 --check`: what is installed and configured. */
import * as z from "zod/v4";
import type { Config } from "../config.js";
import { AUTORELOAD_MENU, type GuiSystem, readAutoReload } from "../openscad/gui.js";
import { getInfo } from "../openscad/info.js";
import { INSTALL_HINT, locateOpenScad } from "../openscad/locate.js";
import { ensureWorkspace, listDesignNames } from "../workspace/designs.js";
import { READ, result, safe, type ToolEnv } from "./util.js";

export interface SetupReport {
  /** True when nothing is missing. */
  ok: boolean;
  text: string;
  data: Record<string, unknown>;
}

/** The report of check_setup. Reads only: it creates the workspace folder and changes no setting. */
export async function runSetupCheck(
  config: Config,
  guiSystem?: GuiSystem,
  signal?: AbortSignal,
): Promise<SetupReport> {
  const problems: string[] = [];
  const lines: string[] = [];
  const data: Record<string, unknown> = { server_version: config.version };

  let bin: string | undefined;
  try {
    const location = await locateOpenScad(config.openscadPath);
    if (location) {
      bin = location.bin;
      data.openscad = { path: location.bin, found_via: location.source, app_bundle: location.appBundle };
    } else problems.push(INSTALL_HINT);
  } catch (e) {
    problems.push((e as Error).message);
  }

  if (bin) {
    const info = await getInfo(bin, signal);
    data.openscad = {
      ...(data.openscad as object),
      version: info.version,
      backend: info.manifold ? `Manifold ${info.manifold}` : "CGAL",
    };
    data.library_paths = info.libraryPaths;
    data.user_library_path = info.userLibraryPath;
    data.libraries = info.libraries;
    lines.push(
      `OpenSCAD ${info.version ?? "(version unknown)"} at ${bin}${info.manifold ? `, Manifold ${info.manifold} backend` : ""}.`,
    );
    if (!info.version)
      problems.push(`"${bin}" did not answer --info like OpenSCAD does. Check OPENSCAD_PATH.`);
    lines.push(
      info.libraries.length
        ? `Libraries: ${info.libraries.map((l) => (l.usage ? `${l.name} (${l.usage})` : l.name)).join("; ")}.`
        : "Libraries: none found.",
    );
    if (info.userLibraryPath) lines.push(`Install more libraries into ${info.userLibraryPath}.`);
  }

  try {
    await ensureWorkspace(config);
    const names = await listDesignNames(config);
    data.workspace = { path: config.workspace, designs: names.length };
    lines.push(`Workspace: ${config.workspace} (${names.length} design${names.length === 1 ? "" : "s"}).`);
  } catch (e) {
    problems.push(
      `The workspace ${config.workspace} cannot be created or read (${(e as Error).message}). Set OPENSCAD_MCP_WORKSPACE to a writable folder.`,
    );
  }

  data.printers = config.printers.map((p) => ({ id: p.id, label: p.label, build_volume: p.size }));
  lines.push(
    `Printers: ${config.printers.map((p) => `${p.label} [${p.id}] ${p.size.join(" × ")} mm`).join("; ")}. The first one is the default.`,
  );
  lines.push(
    `Images: ${config.preview === "auto" ? "attached to create_design and update_design" : "only on render_views"}, ${config.imageSize.join(" × ")} px.`,
  );

  const autoReload = await readAutoReload(guiSystem);
  data.gui_auto_reload = autoReload;
  lines.push(
    autoReload === "on"
      ? "OpenSCAD window: automatic reload is on, an open design follows every change."
      : autoReload === "off"
        ? `OpenSCAD window: automatic reload is off. ${config.manageGuiPrefs ? "open_in_openscad switches it on when it starts OpenSCAD" : `Switch on "${AUTORELOAD_MENU}" in OpenSCAD`}.`
        : `OpenSCAD window: switch on "${AUTORELOAD_MENU}" in OpenSCAD so an open design follows changes.`,
  );

  data.ok = problems.length === 0;
  data.problems = problems;
  const head = problems.length
    ? `Setup has ${problems.length} problem(s):\n${problems.map((p) => `- ${p}`).join("\n")}`
    : "Setup is complete.";
  return { ok: problems.length === 0, text: [head, ...lines].join("\n"), data };
}

export function registerSetupTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "check_setup",
    {
      title: "Check the OpenSCAD setup",
      description:
        "OpenSCAD: reports the OpenSCAD executable and version, the library folders and installed libraries (BOSL2, NopSCADlib, MCAD, …), the design workspace and the configured printer profiles with their build volumes. Says what is missing when something is not set up.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    safe(async (_args: Record<string, never>, ctx) => {
      const report = await runSetupCheck(config, env.guiSystem, ctx.mcpReq.signal);
      return result(report.text, report.data);
    }),
  );
}
