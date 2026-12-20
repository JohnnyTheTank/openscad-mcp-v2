/**
 * Benchmark: Claude solves the tasks in bench/tasks.ts through this server's tools; the final
 * designs are graded with deterministic checks and, with --judge, rated from images.
 *
 *   npx tsx scripts/bench.ts [--tasks jar,hinge] [--runs 3] [--model claude-opus-5-5] [--effort high]
 *                            [--driver cli|api] [--judge] [--compare bench/baselines/<file>.json]
 *                            [--concurrency 2]
 *   npx tsx scripts/bench.ts --report bench/results/<run>/result.json [--compare …]
 *   npx tsx scripts/bench.ts --grade <workspace> --design <name> --tasks <id>   (no API calls)
 *
 * Drivers: "cli" (default) runs Claude Code headless (`claude -p`, billed to the Claude subscription
 * it is logged in with); "api" calls the Claude API directly (needs ANTHROPIC_API_KEY and credit,
 * read from the environment or the checkout's .env). Both need a real OpenSCAD.
 * Results go to bench/results/<date>-<model>-<git>/ (result.json, report.md, the final designs).
 */
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { type AgentOptions, BenchAbort, runAgent } from "../bench/agent.js";
import { runClaudeCli } from "../bench/claude-cli.js";
import { checkScore, collectFacts, evaluate } from "../bench/grade.js";
import { judgeDesign, judgeDesignCli } from "../bench/judge.js";
import { type BenchFile, combinedScore, markdown, type RunResult } from "../bench/report.js";
import { TASKS, type Task, withFilesDir } from "../bench/tasks.js";
import { loadConfig } from "../src/config.js";
import { getInfo } from "../src/openscad/info.js";
import { locateOpenScad } from "../src/openscad/locate.js";
import { learningsFile } from "../src/workspace/learnings.js";
import { designPaths } from "../src/workspace/paths.js";

const { values: args } = parseArgs({
  options: {
    tasks: { type: "string" },
    runs: { type: "string", default: "1" },
    model: { type: "string", default: "claude-opus-5-5" },
    effort: { type: "string", default: "high" },
    driver: { type: "string", default: "cli" },
    judge: { type: "boolean", default: false },
    "judge-model": { type: "string", default: "claude-opus-5-5" },
    compare: { type: "string" },
    concurrency: { type: "string", default: "2" },
    "max-steps": { type: "string", default: "40" },
    "max-cost": { type: "string", default: "8" },
    report: { type: "string" },
    grade: { type: "string" },
    design: { type: "string" },
  },
});

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
// ANTHROPIC_API_KEY may live in the checkout's .env (git-ignored); the environment wins.
try {
  process.loadEnvFile(path.join(root, ".env"));
} catch {
  /* no .env */
}
const readBench = async (f: string) => JSON.parse(await readFile(f, "utf8")) as BenchFile;

function selectTasks(): Task[] {
  if (!args.tasks) return TASKS;
  const ids = args.tasks.split(",").map((s) => s.trim());
  const unknown = ids.filter((id) => !TASKS.some((t) => t.id === id));
  if (unknown.length)
    throw new Error(`Unknown task(s): ${unknown.join(", ")}. Known: ${TASKS.map((t) => t.id).join(", ")}`);
  return TASKS.filter((t) => ids.includes(t.id));
}

/** The same server settings for every run, independent of the caller's environment. */
function benchConfig(workspace: string) {
  return loadConfig({
    OPENSCAD_PATH: process.env.OPENSCAD_PATH,
    OPENSCAD_MCP_WORKSPACE: workspace,
    OPENSCAD_MCP_PRINTERS: "a1",
  });
}

function git(): { sha: string; dirty: boolean } {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root }).toString().trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: root }).toString().trim() !== "";
    return { sha, dirty };
  } catch {
    return { sha: "unknown", dirty: true };
  }
}

async function openscadBin() {
  const found = await locateOpenScad(process.env.OPENSCAD_PATH || undefined);
  if (!found) throw new Error("OpenSCAD not found; set OPENSCAD_PATH.");
  return found.bin;
}

async function gradeOnly() {
  const [task] = selectTasks();
  if (!task || !args.design || args.tasks?.includes(","))
    throw new Error("--grade needs --design <name> and one --tasks <id>.");
  const config = benchConfig(path.resolve(args.grade!));
  const facts = await collectFacts(await openscadBin(), config, args.design, task);
  const checks = evaluate(task, facts, []);
  for (const c of checks)
    console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.label}${c.detail ? `  (${c.detail})` : ""}`);
  console.log(
    `Check score ${Math.round(checkScore(checks) * 100)} (tool expectations need an agent run and fail here).`,
  );
}

async function benchmark() {
  const tasks = selectTasks();
  const runs = Number(args.runs);
  const bin = await openscadBin();
  const info = await getInfo(bin);
  const { sha, dirty } = git();
  const date = new Date().toISOString();
  const outDir = path.join(
    root,
    "bench",
    "results",
    `${date.slice(0, 16).replace(/[:T]/g, "-")}-${args.model}-${sha}`,
  );
  await mkdir(outDir, { recursive: true });

  const driver = args.driver;
  if (driver !== "cli" && driver !== "api")
    throw new Error(`--driver must be "cli" or "api", not "${driver}".`);
  const anthropic = driver === "api" ? new Anthropic() : undefined;
  const opts: AgentOptions = {
    model: args.model!,
    effort: args.effort as AgentOptions["effort"],
    maxSteps: Number(args["max-steps"]),
    maxCostUsd: Number(args["max-cost"]),
  };
  const jobs = tasks.flatMap((task) => Array.from({ length: runs }, (_, i) => ({ task, run: i + 1 })));
  const results: RunResult[] = [];
  let next = 0;

  async function worker() {
    while (next < jobs.length) {
      const job = jobs[next++]!;
      const { run } = job;
      const tag = `[${job.task.id} #${run}]`;
      const ws = await mkdtemp(path.join(os.tmpdir(), "openscad-bench-ws-"));
      // The user's own files live outside the workspace, as they would.
      const filesDir = job.task.files
        ? await mkdtemp(path.join(os.tmpdir(), "openscad-bench-files-"))
        : undefined;
      try {
        const config = benchConfig(ws);
        for (const [name, content] of Object.entries(job.task.files ?? {})) {
          await writeFile(path.join(filesDir!, name), content);
        }
        const task = filesDir ? withFilesDir(job.task, filesDir) : job.task;
        console.error(`${tag} start`);
        const runOpts = { ...opts, log: (l: string) => console.error(`${tag} ${l}`) };
        const agent = anthropic
          ? await runAgent(anthropic, config, task, runOpts)
          : await runClaudeCli(config, task, runOpts);
        const facts = agent.design ? await collectFacts(bin, config, agent.design, task) : undefined;
        const checks = evaluate(
          task,
          facts,
          agent.turns.map((t) => t.tools),
        );
        const judge =
          args.judge && agent.design
            ? await (anthropic
                ? judgeDesign(anthropic, config, task, agent.design, args["judge-model"]!)
                : judgeDesignCli(config, task, agent.design, args["judge-model"]!)
              ).catch((e) => ({
                items: [],
                score: 0,
                notes: `Judge failed: ${(e as Error).message}`,
              }))
            : undefined;
        const cs = checkScore(checks);
        results.push({
          task: task.id,
          taskVersion: task.version,
          run,
          checks,
          checkScore: cs,
          ...(judge ? { judge } : {}),
          score: combinedScore(cs, judge),
          agent,
        });
        if (agent.design) {
          await cp(designPaths(config, agent.design).dir, path.join(outDir, "designs", `${task.id}-${run}`), {
            recursive: true,
            // Scratch files (`scratchName`: renders and atomic writes in progress) start with a dot and
            // may vanish while the copy runs, when a render of the finished run is still settling.
            filter: (src) => !path.basename(src).startsWith("."),
          });
        }
        // What the model chose to remember is worth reading when tuning the guidelines.
        await cp(learningsFile(config), path.join(outDir, "learnings", `${task.id}-${run}.json`)).catch(
          () => {},
        );
        console.error(
          `${tag} done: checks ${Math.round(cs * 100)}${judge ? `, judge ${Math.round(judge.score * 100)}` : ""}, $${agent.costUsd?.toFixed(2) ?? "?"}, ${(agent.wallMs / 60000).toFixed(1)} min`,
        );
      } finally {
        await rm(ws, { recursive: true, force: true });
        if (filesDir) await rm(filesDir, { recursive: true, force: true });
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.max(1, Number(args.concurrency)) }, worker));
  } catch (e) {
    next = jobs.length; // the other workers stop after their current run
    if (!(e instanceof BenchAbort)) throw e;
    await rm(outDir, { recursive: true, force: true });
    console.error(`Benchmark aborted, no result written. ${e.message}`);
    process.exit(1);
  }

  results.sort((a, b) => a.task.localeCompare(b.task) || a.run - b.run);
  const file: BenchFile = {
    meta: {
      date,
      model: args.model!,
      effort: args.effort!,
      driver,
      ...(args.judge ? { judgeModel: args["judge-model"]! } : {}),
      git: sha,
      dirty,
      openscad: `OpenSCAD ${info.version}`,
      runsPerTask: runs,
    },
    results,
  };
  await writeFile(path.join(outDir, "result.json"), `${JSON.stringify(file, null, 2)}\n`);
  const report = markdown(file, args.compare ? await readBench(args.compare) : undefined);
  await writeFile(path.join(outDir, "report.md"), `${report}\n`);
  console.log(report);
  console.log(`\nResults: ${path.relative(root, outDir)}/result.json`);
}

if (args.report) {
  console.log(
    markdown(await readBench(args.report), args.compare ? await readBench(args.compare) : undefined),
  );
} else if (args.grade) {
  await gradeOnly();
} else {
  await benchmark();
}
