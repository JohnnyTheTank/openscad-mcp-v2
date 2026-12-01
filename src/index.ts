/**
 * openscad-mcp-v2 — entry point.
 *
 *   openscad-mcp-v2            MCP server over stdio (this is what an MCP client starts)
 */
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { ConfigError, loadConfig } from "./config.js";
import { createServer } from "./server.js";

async function main() {
  const args = process.argv.slice(2);
  const config = loadConfig();
  if (args.includes("--version") || args.includes("-v")) {
    console.log(config.version);
    return;
  }
  if (args.includes("--help") || args.includes("-h")) {
    console.log(`openscad-mcp-v2 ${config.version}

Usage:
  openscad-mcp-v2            Run the MCP server over stdio

Environment:
  OPENSCAD_PATH              OpenSCAD executable (default: auto-detect)
  OPENSCAD_MCP_WORKSPACE     Folder for designs (default: ~/openscad-designs)
  OPENSCAD_MCP_PRINTERS      Printer profiles, e.g. "a1,a1mini" or "voron:350x350x340"

See https://github.com/JohnnyTheTank/openscad-mcp-v2`);
    return;
  }
  const handle = serveStdio(() => createServer({ config }));
  const shutdown = () => void handle.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // stdout carries protocol messages only.
  console.error(`[openscad-mcp-v2] ${config.version} ready on stdio (workspace: ${config.workspace})`);
}

main().catch((e) => {
  console.error(e instanceof ConfigError ? `[openscad-mcp-v2] ${e.message}` : e);
  process.exit(1);
});
