/** Server factory: one McpServer per stdio connection. */
import { McpServer } from "@modelcontextprotocol/server";
import type { Config } from "./config.js";
import { UserError } from "./errors.js";
import type { GuiSystem } from "./openscad/gui.js";
import { getInfo } from "./openscad/info.js";
import { INSTALL_HINT, locateOpenScad, type OpenScadLocation } from "./openscad/locate.js";
import { registerPrompts } from "./prompts.js";
import { registerResources } from "./resources.js";
import { registerAnalyzeTools } from "./tools/analyze.js";
import { registerDesignTools } from "./tools/designs.js";
import { registerGuiTools } from "./tools/gui.js";
import { registerGuidelineTools } from "./tools/guidelines.js";
import { registerRenderTools } from "./tools/render.js";
import { registerSetupTools } from "./tools/setup.js";
import type { ToolEnv } from "./tools/util.js";
import { registerVersionTools } from "./tools/versions.js";

export const SERVER_NAME = "openscad-mcp-v2";

export const INSTRUCTIONS = `OpenSCAD MCP: you write parametric OpenSCAD code for 3D-printable parts; this server stores, validates, renders, versions and exports it. The server calls no language model.

Workflow
1. Before the first design of a conversation, call get_guidelines (design rules, code structure, installed libraries).
2. create_design with complete code. The result carries OpenSCAD's errors and warnings and, when the code is valid, an image of the rendered model.
3. Look at the image; render_views shows other sides. Fix errors and visual problems with update_design, preferring \`edits\` so working code stays untouched.
4. open_in_openscad shows the model in the user's OpenSCAD window, which then follows every change.
5. Repeat until the part matches the request, then tell the user what you built and which assumptions you made. Every save is a version, so nothing is lost.

Code: every dimension is a named variable at the top with a comment above it (purpose, unit); derived values and modules below. Millimetres. Front is −Y, up is +Z, the part sits on z = 0 in its print orientation.
Images: a photo from the user is a reference to rebuild (main shapes, features, proportions, standard sizes). Images returned by this server show the current model and are for checking it.
Printing happens elsewhere and never without the user's explicit go-ahead in the conversation.`;

export interface ServerDeps {
  config: Config;
  /** Tests replace the calls that start OpenSCAD's window and touch its settings. */
  guiSystem?: GuiSystem;
}

export function createServer({ config, guiSystem }: ServerDeps): McpServer {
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
    guiSystem,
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
    imageMode: async (signal) => {
      const { bin } = await env.openscad();
      return (await getInfo(bin, signal)).manifold ? "render" : "preview";
    },
  };

  // Registration order is the tools/list order.
  registerSetupTools(env);
  registerGuidelineTools(env);
  registerDesignTools(env);
  registerRenderTools(env);
  registerGuiTools(env);
  registerVersionTools(env);
  registerAnalyzeTools(env);
  registerResources(env);
  registerPrompts(env);

  return server;
}
