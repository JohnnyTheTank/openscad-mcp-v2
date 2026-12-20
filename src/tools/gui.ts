/** open_in_openscad: show a design in the OpenSCAD window on the user's screen. */
import path from "node:path";
import * as z from "zod/v4";
import { UserError } from "../errors.js";
import { AUTORELOAD_MENU, openInGui } from "../openscad/gui.js";
import { readDesign } from "../workspace/designs.js";
import { stateDir } from "../workspace/paths.js";
import { designName, externalNote } from "./designs.js";
import { result, safe, type ToolEnv, WRITE } from "./util.js";

export function registerGuiTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "open_in_openscad",
    {
      title: "Open in OpenSCAD",
      description: `OpenSCAD: opens a design in the OpenSCAD application on the user's screen, starting OpenSCAD when needed. With OpenSCAD's setting "${AUTORELOAD_MENU}" the window then follows every later change to the design; the result says whether that setting is on. A design this server already opened is not opened a second time: OpenSCAD is brought to the front instead.`,
      inputSchema: z.object({
        name: designName,
        reopen: z
          .boolean()
          .optional()
          .describe(
            "Open a window again although this server already opened the design (the user closed the window).",
          ),
      }),
      // Not idempotent: with `reopen: true` every call opens one more window.
      annotations: WRITE,
    },
    safe(async ({ name, reopen }) => {
      const design = await readDesign(config, name);
      const location = await env.openscad();
      const r = await openInGui({
        location,
        file: design.paths.scad,
        stateFile: path.join(stateDir(config), "gui.json"),
        managePrefs: config.manageGuiPrefs,
        reopen,
        system: env.guiSystem,
      });
      if (r.status === "failed") {
        throw new UserError(
          [
            `Could not open "${design.paths.slug}" in OpenSCAD: ${r.error}`,
            `Run check_setup to see which OpenSCAD the server uses (OPENSCAD_PATH sets it), or ask the user to open the file by hand: ${design.paths.scad}`,
            externalNote(design.external),
          ]
            .filter(Boolean)
            .join("\n"),
        );
      }
      const lines: (string | undefined)[] = [];
      if (r.status === "already_open") {
        lines.push(
          `"${design.paths.slug}" is already open in OpenSCAD; OpenSCAD was brought to the front. If the user closed that window, call again with reopen: true.`,
        );
      } else {
        lines.push(
          `Opened "${design.paths.slug}" in OpenSCAD${r.started_openscad ? " (OpenSCAD was started)" : ""}: ${design.paths.scad}`,
        );
      }
      if (r.enabled_auto_reload) {
        lines.push(
          `Switched on "${AUTORELOAD_MENU}" in OpenSCAD's settings: the window follows every change.`,
        );
      } else if (r.auto_reload === "on") {
        lines.push("Automatic reload is on: the window follows every change.");
      }
      lines.push(r.hint);
      lines.push(externalNote(design.external));
      return result(
        lines.filter(Boolean).join("\n"),
        { name: design.paths.slug, path: design.paths.scad, ...r },
        [],
      );
    }),
  );
}
