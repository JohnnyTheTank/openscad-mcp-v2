/** Prompts: starting points a user can pick in the client. */
import * as z from "zod/v4";
import type { ToolEnv } from "./tools/util.js";

const lines = (parts: (string | false | undefined)[]) =>
  parts.filter((l): l is string => typeof l === "string").join("\n");

export function registerPrompts({ server }: ToolEnv) {
  server.registerPrompt(
    "new_design",
    {
      title: "Design a new part",
      description:
        "Turn a description (and optionally a reference photo) into a parametric, printable OpenSCAD model.",
      argsSchema: z.object({
        description: z
          .string()
          .min(3)
          .describe(
            'What you need, with the sizes you know, e.g. "wall holder for a 28 mm broom handle, two M4 countersunk screws".',
          ),
        name: z.string().optional().describe("Name for the design. Default: derived from the description."),
      }),
    },
    ({ description, name }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: lines([
              `Design this part for 3D printing: ${description}`,
              name && `Name the design "${name}".`,
              "",
              "Steps:",
              "1. Call get_guidelines and follow it (parameters at the top, front = −Y, part on z = 0, FDM rules).",
              "2. If I attached an image, treat it as the reference to rebuild: main shapes, features, proportions, standard sizes. Ask me only for sizes that matter and that you cannot assume.",
              "3. create_design with complete code. Fix every error and warning it reports.",
              "4. Look at the preview and at render_views from the sides that matter. Compare with my description and correct the model with update_design (targeted edits) until it matches.",
              "5. open_in_openscad so I can see it, then tell me the main dimensions, the assumptions you made and the print orientation.",
              "6. Wait for my feedback. Export only when I ask for it.",
            ]),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "refine_design",
    {
      title: "Change an existing design",
      description: "Apply feedback to a design with targeted edits, keeping what already works.",
      argsSchema: z.object({
        name: z.string().min(1).describe("Name of the design (see list_designs)."),
        feedback: z.string().min(3).describe("What should change."),
      }),
    },
    ({ name, feedback }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: lines([
              `Change the design "${name}": ${feedback}`,
              "",
              "Steps:",
              "1. get_design to read the current code (it may contain changes I typed in OpenSCAD).",
              "2. If I attached an image, it shows the current model: find what I point at.",
              "3. Change only what the feedback needs: update_design with `edits`; a size change that is already a parameter goes through set_parameters. Keep the working code and its structure.",
              "4. Check the result in the preview (render_views for the affected side) and fix what is off.",
              "5. Tell me what changed. If I do not like it, restore_version brings the previous version back.",
            ]),
          },
        },
      ],
    }),
  );
}
