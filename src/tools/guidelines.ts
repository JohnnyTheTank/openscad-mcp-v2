/** get_guidelines: the guideline resources as a tool, for clients that do not give resources to the model. */
import * as z from "zod/v4";
import { guidelineText, guidelineUri, TOPICS, type Topic } from "../guidelines/index.js";
import { activeLearnings } from "../workspace/learnings.js";
import { READ, safe, type ToolEnv, text } from "./util.js";

export function registerGuidelineTools(env: ToolEnv) {
  env.server.registerTool(
    "get_guidelines",
    {
      title: "Get design guidelines",
      description:
        'OpenSCAD: returns the design guidelines of this server. Topic "3d-printing" (default, together with "libraries" and, when there are any, "learnings"): workflow, code structure, orientation, FDM printing rules, standard screw sizes and what to check in the images. "openscad-reference": language reference with tested helper modules. "libraries": the libraries installed on this machine with usage examples. "learnings": lessons recorded with record_learning in this workspace.',
      inputSchema: z.object({
        topic: z
          .enum(TOPICS)
          .optional()
          .describe('Default: "3d-printing" plus "libraries" plus "learnings" when there are any.'),
      }),
      annotations: READ,
    },
    safe(async ({ topic }, ctx) => {
      // Learnings come along when there are any, and also when their file cannot be read: the
      // topic then says so instead of dropping them silently.
      const learned =
        !topic &&
        (await activeLearnings(env.config).then(
          (l) => l.length > 0,
          () => true,
        ));
      const topics: Topic[] = topic
        ? [topic]
        : ["3d-printing", "libraries", ...(learned ? (["learnings"] as const) : [])];
      const parts = await Promise.all(topics.map((t) => guidelineText(env, t, ctx.mcpReq.signal)));
      const others = TOPICS.filter((t) => !topics.includes(t));
      const footer = others.length
        ? `\n\n---\nMore: get_guidelines with topic ${others.map((t) => `"${t}"`).join(" or ")} (also as resources: ${others.map(guidelineUri).join(", ")}).`
        : "";
      // Plain text: the guidelines are for reading, not structured data.
      return text(parts.join("\n\n---\n\n") + footer);
    }),
  );
}
