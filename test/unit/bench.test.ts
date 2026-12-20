import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AgentRun,
  BenchAbort,
  costUsd,
  EXCLUDED_TOOLS,
  toAnthropicTools,
  toToolResultContent,
} from "../../bench/agent.js";
import { agentArgs, applyMessage, emptyRun } from "../../bench/claude-cli.js";
import { checkScore, type DesignFacts, evaluate, keptLineShare } from "../../bench/grade.js";
import { judgeRequest, judgeScore } from "../../bench/judge.js";
import { type BenchFile, combinedScore, markdown, type RunResult, summarize } from "../../bench/report.js";
import { TASKS, type Task, withFilesDir } from "../../bench/tasks.js";
import { loadConfig } from "../../src/config.js";

const task: Task = {
  id: "t",
  version: 1,
  title: "test",
  prompt: "p",
  followups: ["f"],
  checks: {
    bbox: { x: [9, 11], z: [4, 6] },
    minParameters: 2,
    probes: [{ at: [0, 0, 1], expect: "empty", label: "hole" }],
    params: [{ name: "height", equals: 5, label: "height is 5" }],
    overlaps: [
      { params: { show_overlap: true, angle: 180 }, expect: "none", label: "free when flat" },
      { params: { show_overlap: true, angle: 200 }, expect: "overlap", label: "stops past flat" },
    ],
    tools: [{ turn: 1, tool: "set_parameters", label: "used set_parameters" }],
  },
  rubric: ["a"],
};

const facts: DesignFacts = {
  design: "d",
  ok: true,
  errors: [],
  renderMs: 1200,
  geometry: { size: [10, 10, 5], min: [-5, -5, 0], max: [5, 5, 5], closed: true },
  fitsAll: true,
  printOrientation: "flat",
  parameterCount: 3,
  assignments: { part_height: "5", width: "10" },
  probes: [{ label: "hole", at: [0, 0, 1], expect: "empty", actual: "empty" }],
  overlaps: [
    { label: "free when flat", actual: "none", detail: "" },
    { label: "stops past flat", actual: "overlap", detail: "40 × 8 × 2 mm" },
  ],
};

const failed = (checks: ReturnType<typeof evaluate>) => checks.filter((c) => !c.pass).map((c) => c.id);

describe("bench grading", () => {
  it("passes every check for a matching design", () => {
    const checks = evaluate(task, facts, [["create_design"], ["set_parameters"]]);
    expect(failed(checks)).toEqual([]);
    expect(checkScore(checks)).toBe(1);
  });

  it("fails the checks that do not hold", () => {
    const bad: DesignFacts = {
      ...facts,
      geometry: { size: [12, 10, 5], min: [-6, -5, 0.5], max: [6, 5, 5.5] },
      printOrientation: undefined,
      assignments: { part_height: "6" },
      probes: [{ label: "hole", at: [0, 0, 1], expect: "empty", actual: "solid" }],
      overlaps: [
        // Faces that only touch would fuse in print: not "none".
        { label: "free when flat", actual: "touching", detail: "40 × 0 × 3 mm" },
        { label: "stops past flat", actual: "none", detail: "" },
      ],
    };
    const checks = evaluate(task, bad, [["create_design"], ["update_design"]]);
    // An unchecked single object counts as closed: open meshes in booleans fail the render.
    expect(failed(checks)).toEqual([
      "on_bed",
      "orientation",
      "bbox_x",
      "probe_0",
      "param_0",
      "overlap_0",
      "overlap_1",
      "tool_0",
    ]);
    expect(checks.find((c) => c.id === "overlap_0")).toMatchObject({
      label: 'no overlap with {"show_overlap":true,"angle":180}: free when flat',
      detail: "touching (40 × 0 × 3 mm)",
    });
  });

  it("checks string parameters by their literal", () => {
    const shown: Task = {
      ...task,
      checks: { params: [{ name: "^show$", equals: "print", label: "show is print" }] },
    };
    const check = (show: string) =>
      evaluate(shown, { ...facts, assignments: { show } }, [[]]).find((c) => c.id === "param_0")!;
    expect(check('"print"').pass).toBe(true);
    expect(check('"assembled"').pass).toBe(false);
    expect(check("print").pass).toBe(false);
  });

  it("tells the judge what each image shows", () => {
    const pi4 = TASKS.find((t) => t.id === "pi4-case")!;
    const captions = ["print layout as exported, iso", "assembled, lid on the base, iso"];
    const text = judgeRequest(pi4, "The images", captions);
    expect(text).toContain("1. print layout as exported, iso\n2. assembled, lid on the base, iso");
    expect(text).toContain("Use them to judge features that only work when assembled.");
    // Without extra views the judge is not told about them.
    expect(judgeRequest(pi4, "The images", captions.slice(0, 1))).not.toContain("Use them to judge");
  });

  it("compares sorted sizes regardless of axis", () => {
    const lying: Task = {
      ...task,
      checks: {
        sortedSize: [
          [4, 6],
          [9, 11],
          [19, 21],
        ],
      },
    };
    const on = (size: [number, number, number]) =>
      evaluate(lying, { ...facts, geometry: { ...facts.geometry!, size } }, []).find(
        (c) => c.id === "size_sorted",
      )!.pass;
    expect(on([20, 5, 10])).toBe(true);
    expect(on([10, 20, 5])).toBe(true);
    expect(on([20, 8, 10])).toBe(false);
  });

  it("fails everything without a design", () => {
    const checks = evaluate(task, undefined, []);
    expect(checks.every((c) => !c.pass)).toBe(true);
  });

  it("has unique task ids and runnable regular expressions", () => {
    expect(new Set(TASKS.map((t) => t.id)).size).toBe(TASKS.length);
    for (const t of TASKS)
      for (const p of t.checks.params ?? []) expect(() => new RegExp(p.name)).not.toThrow();
  });

  it("names a file of its own for every linked check", () => {
    for (const t of TASKS) {
      if (t.checks.linked) expect(t.files?.[t.checks.linked.file], t.id).toBeTypeOf("string");
      if (t.files) expect(t.prompt, t.id).toContain("{dir}/");
    }
  });

  it("puts the files' folder into prompt and follow-ups", () => {
    const t = withFilesDir(
      { ...task, prompt: "open {dir}/a.scad", followups: ["and {dir}/b.scad"] },
      "/tmp/x",
    );
    expect([t.prompt, ...t.followups]).toEqual(["open /tmp/x/a.scad", "and /tmp/x/b.scad"]);
  });

  it("checks that a linked file was edited in place and kept most of its lines", () => {
    const linked: Task = { ...task, checks: { linked: { file: "hook.scad", minKeptLines: 0.7 } } };
    const ids = (f: DesignFacts) =>
      evaluate(linked, f, [[]]).filter((c) => c.id === "linked" || c.id === "kept_lines");
    expect(ids({ ...facts, linkedFile: "hook.scad", keptLines: 0.9 }).map((c) => c.pass)).toEqual([
      true,
      true,
    ]);
    expect(ids({ ...facts, linkedFile: "hook.scad", keptLines: 0.5 }).map((c) => c.pass)).toEqual([
      true,
      false,
    ]);
    // Copied into the workspace instead of linked.
    expect(ids(facts).map((c) => [c.pass, c.detail])).toEqual([
      [false, "not a linked design"],
      [false, "not a linked design"],
    ]);
  });

  it("counts kept lines as a multiset, ignoring indentation and blank lines", () => {
    expect(keptLineShare("a\n  b\n\nb\nc\n", "a\nb\nx\n")).toBe(2 / 4);
    expect(keptLineShare("a\nb\n", "    a\n b\n// new\n")).toBe(1);
  });
});

describe("bench agent plumbing", () => {
  it("maps MCP tools and leaves out the excluded ones", () => {
    const tools = toAnthropicTools([
      { name: "create_design", description: "OpenSCAD: x", inputSchema: { type: "object", properties: {} } },
      ...[...EXCLUDED_TOOLS].map((name) => ({ name, inputSchema: { type: "object" } })),
    ]);
    expect(tools.map((t) => t.name)).toEqual(["create_design"]);
    expect(tools[0]!.input_schema.type).toBe("object");
  });

  it("maps text and image content to a tool result", () => {
    expect(
      toToolResultContent([
        { type: "text", text: "ok" },
        { type: "image", data: "AAAA", mimeType: "image/png" },
      ]),
    ).toEqual([
      { type: "text", text: "ok" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
    ]);
    expect(toToolResultContent([])).toEqual([{ type: "text", text: "(empty result)" }]);
  });

  it("prices usage per model", () => {
    const u = { input: 1_000_000, output: 100_000, cacheRead: 1_000_000, cacheWrite: 0 };
    expect(costUsd("claude-opus-5-5", u)).toBeCloseTo(4 + 2 + 0.2);
    expect(costUsd("unknown-model", u)).toBeUndefined();
  });
});

describe("bench report", () => {
  const agent = (cost: number): AgentRun => ({
    turns: [{ prompt: "p", tools: [], steps: 4, reply: "" }],
    toolCalls: {},
    toolErrors: 1,
    openscadFailures: 0,
    updateEdits: 0,
    updateFull: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    costUsd: cost,
    wallMs: 60_000,
    problems: [],
    designCount: 1,
  });
  const result = (score: number, run: number): RunResult => ({
    task: "t",
    taskVersion: 1,
    run,
    checks: [{ id: "a", label: "a check", pass: score === 1, detail: "" }],
    checkScore: score,
    score,
    agent: agent(1),
  });
  const file = (scores: number[], git: string): BenchFile => ({
    meta: { date: "2026-12-01", model: "m", effort: "high", git, dirty: false, runsPerTask: scores.length },
    results: scores.map((s, i) => result(s, i + 1)),
  });

  it("weights checks and judge", () => {
    expect(combinedScore(1)).toBe(1);
    expect(combinedScore(1, { score: 0 })).toBeCloseTo(0.7);
    expect(
      judgeScore([
        { criterion: "a", score: 5, reason: "" },
        { criterion: "b", score: 1, reason: "" },
      ]),
    ).toBe(0.5);
  });

  it("summarizes runs with spread and failing checks", () => {
    const [s] = summarize(file([1, 0], "x").results);
    expect(s).toMatchObject({
      task: "t",
      runs: 2,
      score: 0.5,
      scoreMin: 0,
      scoreMax: 1,
      steps: 4,
      costUsd: 1,
    });
    expect(s!.failing).toEqual({ "a check": 1 });
  });

  it("shows the delta against a baseline", () => {
    const md = markdown(file([1, 1], "new"), file([0, 1], "old"));
    expect(md).toContain("| t | 100 |");
    expect(md).toContain("+50 |");
    expect(md).toContain("(git old): 50 → 100, Δ +50 points.");
  });

  it("compares only tasks both runs share in the same version", () => {
    const other = (task: string, version: number, score: number): RunResult => ({
      ...result(score, 1),
      task,
      taskVersion: version,
    });
    const cur = file([1], "new");
    cur.results.push(other("hinge", 2, 1));
    const old = file([0.5], "old");
    old.results.push(other("hinge", 1, 0), other("jar", 1, 0));
    const md = markdown(cur, old);
    expect(md).toContain("| v1 → v2 |");
    expect(md).toContain("(git old): 50 → 100 on the 1 task both runs share (t), Δ +50 points.");

    const none = markdown(file([1], "a"), { ...old, results: [other("jar", 1, 0)] });
    expect(none).toContain("| new |");
    expect(none).toContain("(git old): no task in common in the same version.");
  });
});

describe("bench claude -p driver", () => {
  const init = (status: string) => ({
    type: "system",
    subtype: "init",
    mcp_servers: [{ name: "openscad", status }],
  });

  it("reads tools, errors, OpenSCAD failures and cumulative usage from stream-json", () => {
    const run = emptyRun();
    run.turns.push({ prompt: "p", tools: [], steps: 0, reply: "" });
    expect(applyMessage(run, init("connected"))).toBeUndefined();
    applyMessage(run, {
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "Building it." },
          { type: "tool_use", name: "mcp__openscad__create_design", input: { name: "x", code: "cube(1);" } },
          { type: "tool_use", name: "mcp__openscad__update_design", input: { name: "x", edits: [] } },
        ],
      },
    });
    applyMessage(run, {
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            content: [{ type: "text", text: "OpenSCAD: FAILED (1 error, 0 warnings)." }],
          },
          { type: "tool_result", is_error: true, content: "Unknown design" },
        ],
      },
    });
    const end = applyMessage(run, {
      type: "result",
      subtype: "success",
      num_turns: 3,
      modelUsage: {
        "claude-opus-5-5": {
          inputTokens: 10,
          outputTokens: 20,
          cacheReadInputTokens: 30,
          cacheCreationInputTokens: 40,
          costUSD: 0.5,
        },
      },
    });
    expect(end).toBe("result");
    expect(run.turns[0]).toMatchObject({
      tools: ["create_design", "update_design"],
      steps: 3,
      reply: "Building it.",
    });
    expect(run).toMatchObject({
      toolErrors: 1,
      openscadFailures: 1,
      updateEdits: 1,
      updateFull: 0,
      costUsd: 0.5,
    });
    expect(run.usage).toEqual({ input: 10, output: 20, cacheRead: 30, cacheWrite: 40 });
  });

  it("aborts when the server is not connected or the account cannot run", () => {
    expect(() => applyMessage(emptyRun(), init("failed"))).toThrow(BenchAbort);
    const run = emptyRun();
    run.turns.push({ prompt: "p", tools: [], steps: 0, reply: "" });
    expect(() =>
      applyMessage(run, {
        type: "result",
        subtype: "success",
        is_error: true,
        result: "Not logged in · Please run /login",
      }),
    ).toThrow(BenchAbort);
    // Seen in a real run: the subscription limit comes back as an error result of subtype "success".
    expect(() =>
      applyMessage(run, {
        type: "result",
        subtype: "success",
        is_error: true,
        result: "You've hit your 5-hour limit · resets 7:30pm (Europe/Berlin)",
      }),
    ).toThrow(BenchAbort);
  });

  it("records a limit as a problem of the run", () => {
    const run = emptyRun();
    run.turns.push({ prompt: "p", tools: [], steps: 0, reply: "" });
    applyMessage(run, { type: "result", subtype: "error_max_budget_usd", is_error: true });
    expect(run.problems).toEqual(["turn 0: error_max_budget_usd (error_max_budget_usd)"]);
  });

  it("starts only our server and disallows the excluded tools", () => {
    const config = loadConfig({ OPENSCAD_MCP_WORKSPACE: "/tmp/ws", OPENSCAD_MCP_PRINTERS: "a1" });
    const args = agentArgs(config, { model: "m", effort: "high", maxSteps: 40, maxCostUsd: 5 });
    const at = (flag: string) => args[args.indexOf(flag) + 1];
    expect(at("--tools")).toBe("");
    expect(at("--setting-sources")).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(at("--disallowedTools")).toBe("mcp__openscad__open_in_openscad,mcp__openscad__export_design");
    const server = JSON.parse(at("--mcp-config")!).mcpServers.openscad;
    expect(server.env).toMatchObject({
      OPENSCAD_MCP_WORKSPACE: path.resolve("/tmp/ws"),
      OPENSCAD_MCP_PRINTERS: "a1",
    });
  });
});
