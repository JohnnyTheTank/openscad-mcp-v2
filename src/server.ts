/** Server factory: one McpServer per stdio connection. */
import { McpServer } from "@modelcontextprotocol/server";
import type { Config } from "./config.js";
import { UserError } from "./errors.js";
import { INSTALL_HINT, locateOpenScad, type OpenScadLocation } from "./openscad/locate.js";
import { registerDesignTools } from "./tools/designs.js";
import { registerSetupTools } from "./tools/setup.js";
import type { ToolEnv } from "./tools/util.js";

export const SERVER_NAME = "openscad-mcp-v2";

export const INSTRUCTIONS = `OpenSCAD MCP: you write parametric OpenSCAD code for 3D-printable parts; this server stores, validates, renders, versions and exports it. The server calls no language model.

Workflow
1. create_design with complete code. The result carries OpenSCAD's errors and warnings and, when the code is valid, a preview image.
2. Look at the preview. Fix errors and visual problems with update_design; prefer \`edits\` so working code stays untouched.
3. Repeat until the part matches the request. Every save is a version, so nothing is lost.

Code: every dimension is a named variable at the top with unit and comment; derived values and modules below. Millimetres. Front is −Y, up is +Z, the part sits on z = 0 in its print orientation.
Images: a photo from the user is a reference to rebuild (main shapes, features, proportions, standard sizes). Images returned by this server show the current model and are for checking it.
Printing happens elsewhere and never without the user's explicit go-ahead in the conversation.`;

export interface ServerDeps {
  config: Config;
}

export function createServer({ config }: ServerDeps): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: "OpenSCAD",
      version: config.version,
      description:
        "Parametric CAD with OpenSCAD: validate, render, version and export designs for 3D printing",
      websiteUrl: "https://github.com/JohnnyTheTank/openscad-mcp-v2",
    },
    { instructions: INSTRUCTIONS },
  );

  let located: Promise<OpenScadLocation> | undefined;
  const env: ToolEnv = {
    server,
    config,
    openscad: () => {
      located ??= locateOpenScad(config.openscadPath).then(
        (found) => {
          if (!found) throw new UserError(INSTALL_HINT);
          return found;
        },
        (e) => {
          throw new UserError((e as Error).message);
        },
      );
      // A missing installation is looked up again next time: it may have been installed meanwhile.
      located.catch(() => {
        located = undefined;
      });
      return located;
    },
  };

  // Registration order is the tools/list order.
  registerSetupTools(env);
  registerDesignTools(env);

  return server;
}
