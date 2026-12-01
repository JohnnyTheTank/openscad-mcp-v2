/**
 * Benchmark driver through Claude Code in headless mode (`claude -p`), billed to the user's
 * Claude subscription instead of API credit. Claude Code starts this server as a real stdio MCP
 * server (from the checkout's sources) and is limited to its tools:
 *
 * - `--tools ""` removes the built-in tools (Bash, file editing …), `--strict-mcp-config` loads
 *   only our server, `--setting-sources ""` ignores user and project settings (hooks, permissions),
 *   the working directory is an empty temp folder (no CLAUDE.md, no project memory).
 * - `open_in_openscad` and `export_design` are disallowed, so they do not appear at all.
 * - One process per run; follow-ups go in over stdin (`--input-format stream-json`), each user
 *   turn ends with a `result` message. `--no-session-persistence` leaves no session behind.
 *
 * Verified with Claude Code 2.1.332: `--safe-mode` would also switch our MCP server off;
 * `modelUsage` and `total_cost_usd` in a result are totals for the process so far.
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Config } from "../src/config.js";
import { listDesigns } from "../src/workspace/designs.js";
import { type AgentOptions, type AgentRun, BenchAbort, EXCLUDED_TOOLS, type Usage } from "./agent.js";
import type { Task } from "./tasks.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = "openscad";
const PREFIX = `mcp__${SERVER}__`;

/** The Claude Code executable. */
export const CLAUDE_BIN = process.env.CLAUDE_BIN || "claude";

export function mcpConfig(config: Config): string {
  return JSON.stringify({
    mcpServers: {
      [SERVER]: {
        command: path.join(ROOT, "node_modules", ".bin", "tsx"),
        args: [path.join(ROOT, "src", "index.ts")],
        env: {
          OPENSCAD_MCP_WORKSPACE: config.workspace,
          OPENSCAD_MCP_PRINTERS: config.printers.map((p) => p.id).join(","),
          ...(config.openscadPath ? { OPENSCAD_PATH: config.openscadPath } : {}),
        },
      },
    },
  });
}

/** Arguments shared by the agent and the judge: headless, isolated, nothing persisted. */
export function baseArgs(model: string): string[] {
  return [
    "-p",
    "--model",
    model,
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--permission-prompts",
    "none",
  ];
}

export function agentArgs(config: Config, opts: AgentOptions): string[] {
  return [
    ...baseArgs(opts.model),
    "--effort",
    opts.effort,
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--tools",
    "",
    "--mcp-config",
    mcpConfig(config),
    "--allowedTools",
    `${PREFIX}*`,
    "--disallowedTools",
    [...EXCLUDED_TOOLS].map((t) => PREFIX + t).join(","),
    "--max-budget-usd",
    String(opts.maxCostUsd),
  ];
}

type Block = {
  type: string;
  name?: string;
  input?: Record<string, unknown>;
  text?: string;
  is_error?: boolean;
  content?: unknown;
};
type ModelUsage = Record<
  string,
  {
    inputTokens?: number;
    outputTokens?: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
    costUSD?: number;
  }
>;

/** Text of a tool_result's content, which is a string or a list of blocks. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (b as Block).text ?? "").join("\n");
  return "";
}

export function usageFrom(modelUsage: ModelUsage | undefined): { usage: Usage; costUsd: number } {
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let costUsd = 0;
  for (const m of Object.values(modelUsage ?? {})) {
    usage.input += m.inputTokens ?? 0;
    usage.output += m.outputTokens ?? 0;
    usage.cacheRead += m.cacheReadInputTokens ?? 0;
    usage.cacheWrite += m.cacheCreationInputTokens ?? 0;
    costUsd += m.costUSD ?? 0;
  }
  return { usage, costUsd };
}

/**
 * Applies one stream-json message to the run. Returns "result" at the end of a user turn.
 * Exported for tests: the parsing is the part that breaks when Claude Code changes its output.
 */
export function applyMessage(run: AgentRun, msg: Record<string, unknown>): "result" | undefined {
  const turn = run.turns.at(-1);
  if (msg.type === "system" && msg.subtype === "init") {
    const servers = (msg.mcp_servers ?? []) as { name: string; status: string }[];
    const ours = servers.find((s) => s.name === SERVER);
    if (ours?.status !== "connected") {
      throw new BenchAbort(
        `The MCP server did not start in Claude Code (status: ${ours?.status ?? "missing"}).`,
      );
    }
    return undefined;
  }
  if (msg.type === "assistant" && turn) {
    const content = ((msg.message as { content?: Block[] })?.content ?? []) as Block[];
    for (const b of content) {
      if (b.type === "text" && b.text) turn.reply = b.text;
      if (b.type !== "tool_use" || !b.name) continue;
      const name = b.name.startsWith(PREFIX) ? b.name.slice(PREFIX.length) : b.name;
      turn.tools.push(name);
      run.toolCalls[name] = (run.toolCalls[name] ?? 0) + 1;
      if (name === "update_design") {
        if (b.input?.edits) run.updateEdits++;
        else run.updateFull++;
      }
    }
    return undefined;
  }
  if (msg.type === "user") {
    const content = (msg.message as { content?: unknown })?.content;
    if (!Array.isArray(content)) return undefined;
    for (const b of content as Block[]) {
      if (b.type !== "tool_result") continue;
      if (b.is_error) run.toolErrors++;
      if (/OpenSCAD: FAILED/.test(resultText(b.content))) run.openscadFailures++;
    }
    return undefined;
  }
  if (msg.type === "result") {
    if (turn) turn.steps = Number(msg.num_turns ?? 0);
    const { usage, costUsd } = usageFrom(msg.modelUsage as ModelUsage | undefined);
    run.usage = usage;
    run.costUsd = costUsd || Number(msg.total_cost_usd ?? 0);
    if (msg.is_error || msg.subtype !== "success") {
      const status = Number(msg.api_error_status ?? 0);
      const text = String(msg.result ?? msg.subtype ?? "");
      if (
        [400, 401, 402, 403, 404].includes(status) ||
        /not logged in|login|credit balance|hit your .*limit|usage limit/i.test(text)
      ) {
        throw new BenchAbort(`Claude Code: ${text || `API error ${status}`}`);
      }
      run.problems.push(
        `turn ${run.turns.length - 1}: ${msg.subtype}${text ? ` (${text.slice(0, 200)})` : ""}`,
      );
    }
    return "result";
  }
  return undefined;
}

export function emptyRun(): AgentRun {
  return {
    turns: [],
    toolCalls: {},
    toolErrors: 0,
    openscadFailures: 0,
    updateEdits: 0,
    updateFull: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    wallMs: 0,
    problems: [],
    designCount: 0,
  };
}

/** Wall-clock limit of one run; a stuck render or a hanging process must not block the benchmark. */
const RUN_TIMEOUT_MS = 60 * 60 * 1000;

export async function runClaudeCli(config: Config, task: Task, opts: AgentOptions): Promise<AgentRun> {
  const started = Date.now();
  const run = emptyRun();
  const log = opts.log ?? (() => {});
  // Claude Code runs in an empty folder next to the workspace, so no CLAUDE.md is found.
  const cwd = path.join(path.dirname(config.workspace), "claude-cwd");
  await mkdir(cwd, { recursive: true });
  await mkdir(config.workspace, { recursive: true });

  const child = spawn(CLAUDE_BIN, agentArgs(config, opts), { cwd, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr = (stderr + d).slice(-4000);
  });
  const exited = new Promise<number | null>((resolve) => child.on("close", resolve));
  const spawnError = new Promise<never>((_, reject) =>
    child.on("error", (e) => reject(new BenchAbort(`Could not start ${CLAUDE_BIN}: ${e.message}`))),
  );
  spawnError.catch(() => {}); // only awaited in the race below
  const timer = setTimeout(() => {
    run.problems.push(`wall-clock limit ${RUN_TIMEOUT_MS / 60000} min`);
    child.kill();
  }, RUN_TIMEOUT_MS);

  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (text: string) =>
    child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`);

  try {
    for (const prompt of [task.prompt, ...task.followups]) {
      run.turns.push({ prompt, tools: [], steps: 0, reply: "" });
      log(`> ${prompt.slice(0, 80)}`);
      send(prompt);
      let done = false;
      while (!done) {
        const next = await Promise.race([lines.next(), spawnError]);
        if (next.done) break;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(next.value);
        } catch {
          continue;
        }
        const before = run.turns.at(-1)!.tools.length;
        done = applyMessage(run, msg) === "result";
        for (const t of run.turns.at(-1)!.tools.slice(before)) log(`  ${t}`);
        if (run.turns.at(-1)!.tools.length > opts.maxSteps) {
          run.problems.push(`turn ${run.turns.length - 1}: more than ${opts.maxSteps} tool calls`);
          child.kill();
          break;
        }
      }
      if (!done) {
        if (!run.problems.length)
          run.problems.push(`claude ended early: ${stderr.trim().slice(-300) || "no output"}`);
        break;
      }
      if (run.problems.some((p) => /error_max_budget/.test(p))) break;
    }
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    if (child.exitCode === null) child.kill();
    run.wallMs = Date.now() - started;
  }
  const designs = await listDesigns(config);
  run.designCount = designs.length;
  run.design = designs[0]?.name;
  return run;
}

/** One headless prompt with structured output; for the judge. */
export async function claudeStructured(opts: {
  model: string;
  prompt: string;
  schema: object;
  cwd: string;
  tools: string[];
}): Promise<{ output?: unknown; costUsd: number; error?: string }> {
  const args = [
    ...baseArgs(opts.model),
    "--output-format",
    "json",
    "--tools",
    opts.tools.join(","),
    "--allowedTools",
    opts.tools.join(","),
    "--json-schema",
    JSON.stringify(opts.schema),
    opts.prompt,
  ];
  const child = spawn(CLAUDE_BIN, args, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  await new Promise((resolve, reject) => {
    child.on("close", resolve);
    child.on("error", reject);
  });
  try {
    const msg = JSON.parse(out) as Record<string, unknown>;
    const costUsd = Number(msg.total_cost_usd ?? 0);
    if (msg.is_error || !msg.structured_output) {
      return { costUsd, error: String(msg.result ?? msg.subtype ?? "no structured output") };
    }
    return { output: msg.structured_output, costUsd };
  } catch {
    return { costUsd: 0, error: err.trim().slice(-300) || "no output" };
  }
}
