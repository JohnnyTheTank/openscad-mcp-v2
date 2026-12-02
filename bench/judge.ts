/**
 * Optional image judge: renders the final design from six sides through the server's own
 * render_views, plus the task's extra views (an assembled pose, a cut), and lets a model rate
 * each rubric item 1–5. Only the images and the task text go to the judge, not the code, so it
 * rates what would be printed.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { Config } from "../src/config.js";
import { connectServer } from "./agent.js";
import { claudeStructured } from "./claude-cli.js";
import type { JudgeView, Task } from "./tasks.js";

export const JUDGE_VIEWS = ["iso", "iso_back", "front", "top", "right", "bottom"] as const;

export interface JudgeItem {
  criterion: string;
  score: number;
  reason: string;
}

export interface JudgeResult {
  items: JudgeItem[];
  /** Mean score scaled to 0–1 (1 → 0, 5 → 1). */
  score: number;
  notes: string;
}

const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          criterion: { type: "string" },
          score: { type: "integer" },
          reason: { type: "string" },
        },
        required: ["criterion", "score", "reason"],
        additionalProperties: false,
      },
    },
    notes: { type: "string" },
  },
  required: ["items", "notes"],
  additionalProperties: false,
};

export function judgeScore(items: JudgeItem[]): number {
  if (items.length === 0) return 0;
  const mean = items.reduce((s, i) => s + Math.min(5, Math.max(1, i.score)), 0) / items.length;
  return (mean - 1) / 4;
}

export interface JudgeImage {
  /** What the image shows, as the judge is told. */
  caption: string;
  /** Base64 PNG. */
  data: string;
}

const PRINT = "print layout as exported";

/** The images of a call to render_views, in the order asked for. */
function images(content: unknown): string[] {
  return ((content ?? []) as { type: string; data?: string }[])
    .filter((b) => b.type === "image" && b.data)
    .map((b) => b.data!);
}

/**
 * The six views of the final design, then the task's extra views, rendered by the server itself.
 * An extra view that fails to render is left out; the print layout alone still gets judged.
 */
export async function renderJudgeViews(
  config: Config,
  design: string,
  extra: JudgeView[] = [],
): Promise<JudgeImage[]> {
  const mcp = await connectServer(config);
  try {
    const out: JudgeImage[] = [];
    const main = await mcp.client.callTool({
      name: "render_views",
      arguments: { name: design, views: [...JUDGE_VIEWS] },
    });
    images(main.content).forEach((data, i) => {
      out.push({ caption: `${PRINT}, ${JUDGE_VIEWS[i]}`, data });
    });
    for (const v of extra) {
      const r = await mcp.client.callTool({
        name: "render_views",
        arguments: {
          name: design,
          views: v.views,
          params: v.params,
          ...(v.section ? { section: v.section } : {}),
        },
      });
      if (r.isError) continue;
      const got = images(r.content);
      if (got.length !== v.views.length) continue;
      got.forEach((data, i) => {
        out.push({ caption: `${v.caption}, ${v.views[i]}`, data });
      });
    }
    return out;
  } finally {
    await mcp.close();
  }
}

export function judgeRequest(task: Task, images: string, captions: string[]): string {
  const extra = captions.some((c) => !c.startsWith(PRINT));
  return [
    `You rate a 3D-printable part designed from the requests below. ${images} show the final model, in this order:`,
    ...captions.map((c, i) => `${i + 1}. ${c}`),
    `Front is −Y, up is +Z; in the print layout the parts lie on the bed in their print orientation.${extra ? " The images after the print layout show the same design with parameters set as named (for example assembled, or cut open with the cut faces in orange): they are not printed, but they show how the parts go together. Use them to judge features that only work when assembled." : ""}`,
    "",
    "Requests, in order:",
    ...[task.prompt, ...task.followups].map((p, i) => `${i + 1}. ${p}`),
    "",
    "Rate each criterion 1–5 from what the images show (1 = missing or wrong, 3 = present with clear flaws, 5 = clearly present and well made). Judge only what is visible; when a feature cannot be seen from any side, say so and give at most 2.",
    "Criteria:",
    ...task.rubric.map((r) => `- ${r}`),
  ].join("\n");
}

const noImages = (): JudgeResult => ({ items: [], score: 0, notes: "No images could be rendered." });

/** Judge through the Claude API (images inline). */
export async function judgeDesign(
  anthropic: Anthropic,
  config: Config,
  task: Task,
  design: string,
  model: string,
): Promise<JudgeResult> {
  const views = await renderJudgeViews(config, design, task.judgeViews);
  if (views.length === 0) return noImages();
  const images: Anthropic.ImageBlockParam[] = views.map((v) => ({
    type: "image",
    source: { type: "base64", media_type: "image/png", data: v.data },
  }));
  const res = await anthropic.messages.create({
    model,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    messages: [
      {
        role: "user",
        content: [
          ...images,
          {
            type: "text",
            text: judgeRequest(
              task,
              "The images",
              views.map((v) => v.caption),
            ),
          },
        ],
      },
    ],
  });
  if (res.stop_reason !== "end_turn")
    return { items: [], score: 0, notes: `Judge stopped: ${res.stop_reason}` };
  const text = res.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const parsed = JSON.parse(text) as { items: JudgeItem[]; notes: string };
  return { items: parsed.items, notes: parsed.notes, score: judgeScore(parsed.items) };
}

/** Judge through `claude -p`: the views are written to files that the judge reads with Read. */
export async function judgeDesignCli(
  config: Config,
  task: Task,
  design: string,
  model: string,
): Promise<JudgeResult> {
  const views = await renderJudgeViews(config, design, task.judgeViews);
  if (views.length === 0) return noImages();
  const dir = await mkdtemp(path.join(os.tmpdir(), "openscad-judge-"));
  try {
    const files = await Promise.all(
      views.map(async (v, i) => {
        const slug = v.caption
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        const file = path.join(dir, `${String(i + 1).padStart(2, "0")}-${slug}.png`);
        await writeFile(file, Buffer.from(v.data, "base64"));
        return file;
      }),
    );
    const prompt = `${judgeRequest(
      task,
      `The ${files.length} PNG files listed here (read every one with the Read tool before rating)`,
      views.map((v) => v.caption),
    )}\n\nFiles, in the same order:\n${files.map((f) => `- ${f}`).join("\n")}`;
    const r = await claudeStructured({ model, prompt, schema: SCHEMA, cwd: dir, tools: ["Read"] });
    if (!r.output) return { items: [], score: 0, notes: `Judge failed: ${r.error}` };
    const parsed = r.output as { items: JudgeItem[]; notes: string };
    return { items: parsed.items, notes: parsed.notes, score: judgeScore(parsed.items) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
