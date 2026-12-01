/** Scores, summaries and comparisons of benchmark results. Pure functions, unit-tested. */
import type { AgentRun } from "./agent.js";
import type { CheckResult } from "./grade.js";
import type { JudgeResult } from "./judge.js";

export interface RunResult {
  task: string;
  taskVersion: number;
  run: number;
  checks: CheckResult[];
  checkScore: number;
  judge?: JudgeResult;
  /** 0–1: checks × 0.7 + judge × 0.3 with a judge, else the check score. */
  score: number;
  agent: AgentRun;
}

export interface BenchFile {
  meta: {
    date: string;
    model: string;
    effort: string;
    /** "cli" (claude -p) or "api"; the system prompts differ, so compare like with like. */
    driver?: string;
    judgeModel?: string;
    git: string;
    dirty: boolean;
    openscad?: string;
    runsPerTask: number;
  };
  results: RunResult[];
}

export const CHECK_WEIGHT = 0.7;

export function combinedScore(checkScore: number, judge?: { score: number }): number {
  return judge ? CHECK_WEIGHT * checkScore + (1 - CHECK_WEIGHT) * judge.score : checkScore;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export interface TaskSummary {
  task: string;
  /** Results of different task versions are not comparable. */
  version: number;
  runs: number;
  score: number;
  scoreMin: number;
  scoreMax: number;
  checkScore: number;
  judgeScore?: number;
  steps: number;
  toolErrors: number;
  openscadFailures: number;
  costUsd?: number;
  minutes: number;
  /** Checks that failed in at least one run, with how many runs failed them. */
  failing: Record<string, number>;
  problems: string[];
}

export function summarize(results: RunResult[]): TaskSummary[] {
  const byTask = new Map<string, RunResult[]>();
  for (const r of results) byTask.set(r.task, [...(byTask.get(r.task) ?? []), r]);
  return [...byTask.entries()].map(([task, rs]) => {
    const scores = rs.map((r) => r.score);
    const judged = rs.filter((r) => r.judge);
    const costs = rs.map((r) => r.agent.costUsd).filter((c): c is number => c !== undefined);
    const failing: Record<string, number> = {};
    for (const r of rs) for (const c of r.checks) if (!c.pass) failing[c.label] = (failing[c.label] ?? 0) + 1;
    return {
      task,
      version: Math.max(...rs.map((r) => r.taskVersion ?? 1)),
      runs: rs.length,
      score: mean(scores),
      scoreMin: Math.min(...scores),
      scoreMax: Math.max(...scores),
      checkScore: mean(rs.map((r) => r.checkScore)),
      ...(judged.length ? { judgeScore: mean(judged.map((r) => r.judge!.score)) } : {}),
      steps: mean(rs.map((r) => r.agent.turns.reduce((s, t) => s + t.steps, 0))),
      toolErrors: mean(rs.map((r) => r.agent.toolErrors)),
      openscadFailures: mean(rs.map((r) => r.agent.openscadFailures)),
      ...(costs.length ? { costUsd: mean(costs) } : {}),
      minutes: mean(rs.map((r) => r.agent.wallMs / 60000)),
      failing,
      problems: [...new Set(rs.flatMap((r) => r.agent.problems))],
    };
  });
}

const pct = (x: number) => `${Math.round(x * 100)}`;
const signed = (x: number, digits = 0) => `${x >= 0 ? "+" : ""}${x.toFixed(digits)}`;

export function overall(summaries: TaskSummary[]) {
  return {
    score: mean(summaries.map((s) => s.score)),
    checkScore: mean(summaries.map((s) => s.checkScore)),
    costUsd: summaries.reduce((s, t) => s + (t.costUsd ?? 0) * t.runs, 0),
  };
}

export function markdown(file: BenchFile, baseline?: BenchFile): string {
  const cur = summarize(file.results);
  const base = baseline ? new Map(summarize(baseline.results).map((s) => [s.task, s])) : undefined;
  const m = file.meta;
  const lines = [
    `## Benchmark ${m.date} — ${m.model} (effort ${m.effort}, driver ${m.driver ?? "api"})${m.judgeModel ? `, judge ${m.judgeModel}` : ""}`,
    `git ${m.git}${m.dirty ? " (uncommitted changes)" : ""}, ${m.openscad ?? "OpenSCAD ?"}, ${m.runsPerTask} run(s) per task`,
    "",
    `| Task | Score | Range | Checks | Judge | Steps | Tool errors | SCAD failures | $ | min |${base ? " Δ Score |" : ""}`,
    `|---|---|---|---|---|---|---|---|---|---|${base ? "---|" : ""}`,
  ];
  const comparable = (s: TaskSummary) => {
    const b = base?.get(s.task);
    return b && b.version === s.version ? b : undefined;
  };
  for (const s of cur) {
    const b = comparable(s);
    const other = base?.get(s.task);
    lines.push(
      `| ${s.task} | ${pct(s.score)} | ${pct(s.scoreMin)}–${pct(s.scoreMax)} | ${pct(s.checkScore)} | ${s.judgeScore !== undefined ? pct(s.judgeScore) : "–"} | ${s.steps.toFixed(1)} | ${s.toolErrors.toFixed(1)} | ${s.openscadFailures.toFixed(1)} | ${s.costUsd !== undefined ? s.costUsd.toFixed(2) : "?"} | ${s.minutes.toFixed(1)} |${base ? ` ${b ? signed((s.score - b.score) * 100) : other ? `v${other.version} → v${s.version}` : "new"} |` : ""}`,
    );
  }
  const o = overall(cur);
  lines.push(
    "",
    `**Overall score ${pct(o.score)}** (checks ${pct(o.checkScore)}), total cost $${o.costUsd.toFixed(2)}.`,
  );
  if (baseline && base) {
    // Only tasks both runs share in the same version: other tasks would shift the mean.
    const shared = cur.filter(comparable);
    const head = `Baseline ${baseline.meta.date} (git ${baseline.meta.git})`;
    if (shared.length === 0) {
      lines.push(`${head}: no task in common in the same version.`);
    } else {
      const oc = overall(shared);
      const ob = overall(shared.map((s) => base.get(s.task)!));
      const which =
        shared.length === cur.length && shared.length === base.size
          ? ""
          : ` on the ${shared.length} task${shared.length === 1 ? "" : "s"} both runs share (${shared.map((s) => s.task).join(", ")})`;
      lines.push(
        `${head}: ${pct(ob.score)} → ${pct(oc.score)}${which}, Δ ${signed((oc.score - ob.score) * 100)} points.`,
      );
    }
    if (!!baseline.meta.judgeModel !== !!m.judgeModel) {
      lines.push("Note: only one of the two runs was judged; compare the Checks column.");
    }
    if (
      baseline.meta.model !== m.model ||
      baseline.meta.effort !== m.effort ||
      (baseline.meta.driver ?? "api") !== (m.driver ?? "api")
    ) {
      lines.push(
        `Note: baseline used ${baseline.meta.model} (effort ${baseline.meta.effort}, driver ${baseline.meta.driver ?? "api"}).`,
      );
    }
  }
  const failing = cur.filter((s) => Object.keys(s.failing).length || s.problems.length);
  if (failing.length) {
    lines.push("", "Failed checks (runs that failed them):");
    for (const s of failing) {
      const f = Object.entries(s.failing).map(([k, n]) => `${k} (${n}/${s.runs})`);
      lines.push(`- ${s.task}: ${[...f, ...s.problems].join("; ")}`);
    }
  }
  return lines.join("\n");
}
