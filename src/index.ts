/**
 * openscad-mcp-v2 — entry point.
 *
 *   openscad-mcp-v2            MCP server over stdio (this is what an MCP client starts)
 *   openscad-mcp-v2 --check    setup report, exit code 1 when something is missing (src/cli.ts)
 *   openscad-mcp-v2 --install-bosl2 [--yes]   clone BOSL2 into OpenSCAD's library folder
 */
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { runCli } from "./cli.js";
import { ConfigError, loadConfig } from "./config.js";
import { createServer } from "./server.js";

async function main() {
  const config = loadConfig();
  const code = await runCli(process.argv.slice(2), { config });
  if (code !== undefined) {
    process.exitCode = code;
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
