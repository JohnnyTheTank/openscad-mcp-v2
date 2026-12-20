/** Learnings: record_learning, list_learnings, forget_learning. get_guidelines returns them. */
import * as z from "zod/v4";
import {
  activeLearnings,
  forgetLearning,
  LEARNING_CATEGORIES,
  learningsFile,
  MAX_LEARNINGS,
  MAX_REASON,
  MAX_TEXT,
  readLearnings,
  recordLearning,
  shown,
} from "../workspace/learnings.js";
import { READ, result, safe, type ToolEnv, WRITE, WRITE_IDEMPOTENT } from "./util.js";

/** list_learnings shows at most this many, the newest: forgotten ones pile up over time. */
const MAX_LISTED = 2 * MAX_LEARNINGS;

const learningId = z.number().int().positive().describe("Id of the learning, as list_learnings shows it.");

export function registerLearningTools(env: ToolEnv) {
  const { server, config } = env;

  server.registerTool(
    "record_learning",
    {
      title: "Record a learning",
      description: `OpenSCAD: saves a short lesson for later designs in the workspace (.openscad-mcp/learnings.json): a technique that failed or worked, a printing rule, or a preference of the user. get_guidelines returns every learning together with the guidelines. \`replaces\` swaps an existing learning for a refined one. At most ${MAX_LEARNINGS} learnings; an identical text is refused.`,
      inputSchema: z.object({
        category: z
          .enum(LEARNING_CATEGORIES)
          .describe(
            '"technique": how to model something in OpenSCAD; "printing": what prints well or badly; "preference": what the user wants in their parts.',
          ),
        text: z
          .string()
          .min(1)
          .max(MAX_TEXT)
          .describe(
            'The lesson as one general sentence that holds for later parts, e.g. "Round every outer edge, also the top and bottom of extrusions; screw holes stay sharp."',
          ),
        reason: z
          .string()
          .min(1)
          .max(MAX_REASON)
          .describe('What led to it, e.g. "User asked for all edges rounded on broom-holder".'),
        design: z.string().max(80).optional().describe("The design it came from."),
        replaces: learningId.optional().describe("Id of a learning this one refines; that one is forgotten."),
      }),
      annotations: WRITE,
    },
    safe(async ({ category, text, reason, design, replaces }) => {
      const { learning, replaced, active } = await recordLearning(config, {
        category,
        text,
        reason,
        design,
        replaces,
      });
      return result(
        [
          `Saved learning #${learning.id} (${learning.category}): ${learning.text}`,
          replaced ? `It replaces #${replaced.id}: ${replaced.text}` : undefined,
          `${active} active learning${active === 1 ? "" : "s"}; get_guidelines returns them.`,
        ]
          .filter(Boolean)
          .join("\n"),
        { learning, ...(replaced ? { replaced_id: replaced.id } : {}), active },
      );
    }),
  );

  server.registerTool(
    "list_learnings",
    {
      title: "List learnings",
      description:
        "OpenSCAD: lists the learnings of this workspace with id, category, text, reason, design and date. Forgotten and replaced ones only with `include_forgotten`.",
      inputSchema: z.object({
        category: z.enum(LEARNING_CATEGORIES).optional().describe("Only this category."),
        include_forgotten: z.boolean().optional().describe("Also list forgotten and replaced learnings."),
      }),
      annotations: READ,
    },
    safe(async ({ category, include_forgotten }) => {
      const all = include_forgotten ? await readLearnings(config) : await activeLearnings(config);
      const matching = all.filter((l) => !category || l.category === category);
      // learnings.json can be changed by hand: the same caps as in get_guidelines, on every field.
      const learnings = matching.slice(-MAX_LISTED).map((l) => ({
        ...l,
        text: shown(l.text, MAX_TEXT),
        reason: shown(l.reason, MAX_REASON),
        ...(l.design ? { design: shown(l.design, 80) } : {}),
        ...(l.forgotten_reason ? { forgotten_reason: shown(l.forgotten_reason, MAX_REASON) } : {}),
      }));
      const lines = learnings.map(
        (l) =>
          `- #${l.id} [${l.category}] ${l.text} — ${l.reason}${l.design ? ` (${l.design})` : ""}, ${l.created_at.slice(0, 10)}${l.forgotten_at ? ` — forgotten: ${l.forgotten_reason}` : ""}`,
      );
      return result(
        [
          learnings.length
            ? `${learnings.length} learning${learnings.length === 1 ? "" : "s"}${category ? ` in "${category}"` : ""}:`
            : `No ${include_forgotten ? "" : "active "}learnings${category ? ` in "${category}"` : ""}.`,
          ...lines,
          ...(matching.length > learnings.length
            ? [`${matching.length - learnings.length} older ones are not shown.`]
            : []),
        ].join("\n"),
        { learnings, file: learningsFile(config) },
      );
    }),
  );

  server.registerTool(
    "forget_learning",
    {
      title: "Forget a learning",
      description:
        "OpenSCAD: marks a learning as forgotten, so get_guidelines no longer returns it. It stays in the file with the reason; list_learnings with `include_forgotten` shows it. A learning that is already forgotten stays as it is.",
      inputSchema: z.object({
        id: learningId,
        reason: z.string().max(MAX_REASON).optional().describe("Why it no longer holds."),
      }),
      annotations: WRITE_IDEMPOTENT,
    },
    safe(async ({ id, reason }) => {
      const { learning, already } = await forgetLearning(config, id, reason);
      return result(
        already
          ? `Learning #${learning.id} was already forgotten (${learning.forgotten_reason ?? "no reason given"}). Nothing was changed.`
          : `Forgot learning #${learning.id}: ${learning.text}`,
        { learning, already_forgotten: already },
      );
    }),
  );
}
