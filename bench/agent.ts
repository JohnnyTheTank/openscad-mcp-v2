/**
 * The benchmark's MCP client: Claude solves one task through this server's tools, the way a real
 * MCP client would (server INSTRUCTIONS as system prompt, the tool list as tools, tool results
 * with their images). The server runs in-process with a fresh workspace per run.
 *
 * A manual tool-use loop rather than the SDK's tool runner: we need every turn's tools, errors
 * and token usage for the metrics. Refusals end the run as a failure; no fallback model, so a
 * result always belongs to the model that was asked.
 */
import Anthropic from "@anthropic-ai/sdk";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { Config } from "../src/config.js";
import type { GuiSystem } from "../src/openscad/gui.js";
import { createServer, INSTRUCTIONS } from "../src/server.js";
import { listDesigns } from "../src/workspace/designs.js";
import type { Task } from "./tasks.js";

/** An error that makes every further run pointless (no credit, bad key, invalid request). */
export class BenchAbort extends Error {
  override name = "BenchAbort";
}

/** Tools a benchmark run must not use: they open windows or write files outside the workspace. */
export const EXCLUDED_TOOLS = new Set(["open_in_openscad", "export_design"]);

/** USD per million tokens. Cache writes cost 1.25 × input. */
export const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export function costUsd(model: string, u: Usage): number | undefined {
  const p = PRICES[model];
  if (!p) return undefined;
  return (
    (u.input * p.input + u.cacheWrite * p.input * 1.25 + u.cacheRead * p.cacheRead + u.output * p.output) /
    1e6
  );
}

type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown> };
type McpBlock = { type: string; text?: string; data?: string; mimeType?: string };

export function toAnthropicTools(tools: McpTool[]): Anthropic.Tool[] {
  return tools
    .filter((t) => !EXCLUDED_TOOLS.has(t.name))
    .map((t) => ({
      name: t.name,
      description: t.description ?? "",
      input_schema: { ...t.inputSchema, type: "object" } as Anthropic.Tool.InputSchema,
    }));
}

/** MCP content blocks → tool_result content. Unknown block types are passed on as JSON text. */
export function toToolResultContent(
  content: McpBlock[],
): Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> {
  const out: Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam> = [];
  for (const b of content) {
    if (b.type === "text" && b.text) out.push({ type: "text", text: b.text });
    else if (b.type === "image" && b.data) {
      const media = (b.mimeType ?? "image/png") as Anthropic.Base64ImageSource["media_type"];
      out.push({ type: "image", source: { type: "base64", media_type: media, data: b.data } });
    } else out.push({ type: "text", text: JSON.stringify(b) });
  }
  if (out.length === 0) out.push({ type: "text", text: "(empty result)" });
  return out;
}

/** A GUI side that starts nothing; the GUI tool is excluded anyway. */
const noGui: GuiSystem = {
  platform: "linux",
  home: "/nonexistent",
  run: async () => ({ code: 1, stdout: "" }),
  spawnDetached: async () => 0,
  isAlive: () => false,
  readText: async () => undefined,
  writeText: async () => {},
};

export interface AgentOptions {
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  /** Model requests per user turn before the turn is cut off. */
  maxSteps: number;
  /** The run stops once its cost passes this. */
  maxCostUsd: number;
  log?: (line: string) => void;
}

export interface TurnTrace {
  prompt: string;
  tools: string[];
  steps: number;
  /** Final text of the assistant in this turn. */
  reply: string;
}

export interface AgentRun {
  turns: TurnTrace[];
  toolCalls: Record<string, number>;
  /** Tool results with isError (wrong arguments, unknown design …). */
  toolErrors: number;
  /** Saves and validations that reported OpenSCAD errors. */
  openscadFailures: number;
  updateEdits: number;
  updateFull: number;
  usage: Usage;
  costUsd?: number;
  wallMs: number;
  /** Why the run ended early: refusal, max_tokens, step or cost limit, API error. */
  problems: string[];
  /** The design the run ended with: the most recently changed one. */
  design?: string;
  designCount: number;
}

export async function connectServer(config: Config) {
  const server = createServer({ config, guiSystem: noGui });
  const client = new Client({ name: "openscad-bench", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return {
    client,
    async close() {
      await client.close();
      await server.close();
    },
  };
}

export async function runAgent(
  anthropic: Anthropic,
  config: Config,
  task: Task,
  opts: AgentOptions,
): Promise<AgentRun> {
  const started = Date.now();
  const mcp = await connectServer(config);
  const run: AgentRun = {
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
  const log = opts.log ?? (() => {});
  try {
    const tools = toAnthropicTools((await mcp.client.listTools()).tools as McpTool[]);
    const messages: Anthropic.MessageParam[] = [];
    let stop = false;
    for (const prompt of [task.prompt, ...task.followups]) {
      if (stop) break;
      const turn: TurnTrace = { prompt, tools: [], steps: 0, reply: "" };
      run.turns.push(turn);
      messages.push({ role: "user", content: prompt });
      log(`> ${prompt.slice(0, 80)}`);
      for (;;) {
        if (turn.steps >= opts.maxSteps) {
          run.problems.push(`turn ${run.turns.length - 1}: step limit ${opts.maxSteps}`);
          // Close the turn so the next follow-up still forms a valid conversation.
          messages.push({ role: "assistant", content: "(stopped: step limit)" });
          break;
        }
        turn.steps++;
        let res: Anthropic.Message;
        try {
          res = await anthropic.messages
            .stream({
              model: opts.model,
              max_tokens: 64000,
              system: INSTRUCTIONS,
              tools,
              messages,
              thinking: { type: "adaptive" },
              output_config: { effort: opts.effort },
              cache_control: { type: "ephemeral" },
            })
            .finalMessage();
        } catch (e) {
          // Only rate limits, server errors and lost connections are worth going on after. No
          // credit, a bad or missing key or an invalid request fail every run alike: abort the
          // benchmark instead of recording a score of 0 that would spoil the comparison.
          const transient =
            e instanceof Anthropic.RateLimitError ||
            e instanceof Anthropic.InternalServerError ||
            e instanceof Anthropic.APIConnectionError;
          if (!transient) throw new BenchAbort(`Anthropic API: ${(e as Error).message}`);
          // Rate limits and server errors that outlast the SDK's retries end only this run.
          run.problems.push(`API error: ${(e as Error).message}`);
          stop = true;
          break;
        }
        const u = res.usage;
        run.usage.input += u.input_tokens;
        run.usage.output += u.output_tokens;
        run.usage.cacheRead += u.cache_read_input_tokens ?? 0;
        run.usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
        messages.push({ role: "assistant", content: res.content });

        const text = res.content
          .filter((b): b is Anthropic.TextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n");
        if (text) turn.reply = text;

        if (res.stop_reason !== "tool_use") {
          if (res.stop_reason !== "end_turn") {
            run.problems.push(`turn ${run.turns.length - 1}: stop_reason ${res.stop_reason}`);
            stop = true;
          }
          break;
        }
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const block of res.content) {
          if (block.type !== "tool_use") continue;
          turn.tools.push(block.name);
          run.toolCalls[block.name] = (run.toolCalls[block.name] ?? 0) + 1;
          const input = block.input as Record<string, unknown>;
          if (block.name === "update_design") {
            if (input.edits) run.updateEdits++;
            else run.updateFull++;
          }
          let content: McpBlock[];
          let isError = false;
          if (EXCLUDED_TOOLS.has(block.name)) {
            content = [{ type: "text", text: `${block.name} is not available in this environment.` }];
            isError = true;
          } else {
            try {
              const r = await mcp.client.callTool({ name: block.name, arguments: input });
              content = (r.content ?? []) as McpBlock[];
              isError = r.isError === true;
            } catch (e) {
              content = [{ type: "text", text: `Tool call failed: ${(e as Error).message}` }];
              isError = true;
            }
          }
          if (isError) run.toolErrors++;
          if (content.some((c) => c.type === "text" && /OpenSCAD: FAILED/.test(c.text ?? ""))) {
            run.openscadFailures++;
          }
          log(`  ${block.name}${isError ? " (error)" : ""}`);
          results.push({
            type: "tool_result",
            tool_use_id: block.id,
            content: toToolResultContent(content),
            ...(isError ? { is_error: true } : {}),
          });
        }
        messages.push({ role: "user", content: results });
        const spent = costUsd(opts.model, run.usage);
        if (spent !== undefined && spent > opts.maxCostUsd) {
          run.problems.push(`cost limit $${opts.maxCostUsd} reached`);
          stop = true;
          break;
        }
      }
    }
    const designs = await listDesigns(config);
    run.designCount = designs.length;
    run.design = designs[0]?.name;
  } finally {
    await mcp.close();
    run.costUsd = costUsd(opts.model, run.usage);
    run.wallMs = Date.now() - started;
  }
  return run;
}
