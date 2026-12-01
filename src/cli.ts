/** Command-line flags of `openscad-mcp-v2`. Without a flag the entry point serves MCP over stdio. */
import type { Config } from "./config.js";
import type { GuiSystem } from "./openscad/gui.js";
import { runSetupCheck } from "./tools/setup.js";

export const HELP = (version: string) => `openscad-mcp-v2 ${version}

Usage:
  openscad-mcp-v2            Run the MCP server over stdio (this is what an MCP client starts)
  openscad-mcp-v2 --check    Print the setup report (same as the tool check_setup) and exit;
                             exit code 1 when something is missing
  openscad-mcp-v2 --version  Print the version

Environment:
  OPENSCAD_PATH              OpenSCAD executable (default: auto-detect)
  OPENSCAD_MCP_WORKSPACE     Folder for designs (default: ~/openscad-designs)
  OPENSCAD_MCP_PRINTERS      Printer profiles, e.g. "a1,a1mini" or "voron:350x350x340"

See https://github.com/JohnnyTheTank/openscad-mcp-v2`;

export interface CliDeps {
  config: Config;
  /** The operating-system side for the OpenSCAD settings; replaced in tests. */
  guiSystem?: GuiSystem;
  out?: (text: string) => void;
}

/**
 * Handles a command-line flag and returns the exit code, or undefined when no flag was given and
 * the caller should start the server.
 */
export async function runCli(args: string[], { config, guiSystem, out = console.log }: CliDeps) {
  if (args.includes("--version") || args.includes("-v")) {
    out(config.version);
    return 0;
  }
  if (args.includes("--help") || args.includes("-h")) {
    out(HELP(config.version));
    return 0;
  }
  if (args.includes("--check")) {
    const report = await runSetupCheck(config, guiSystem);
    out(report.text);
    return report.ok ? 0 : 1;
  }
  return undefined;
}
