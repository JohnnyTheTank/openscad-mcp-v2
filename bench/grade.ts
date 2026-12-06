/**
 * Deterministic grading of a finished design: one full render (the same `buildModel` that
 * analyze_design and export_design use), the Customizer parameters, and point probes.
 *
 * A probe intersects the exported mesh with a 0.6 mm cube. OpenSCAD reports "Current top level
 * object is empty" and exits with 1 when nothing is left (verified with OpenSCAD 2026.10).
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Config } from "../src/config.js";
import { buildModel, type Geometry, parseSummary, readParameters } from "../src/openscad/engine.js";
import { runOpenScad } from "../src/openscad/run.js";
import { contactOf, isEmptyModel } from "../src/tools/analyze.js";
import { describeGeometry } from "../src/tools/geometry.js";
import { readDesign } from "../src/workspace/designs.js";
import { topLevelAssignments } from "../src/workspace/params.js";
import type { OverlapCheck, Range, Task, Vec3 } from "./tasks.js";

export interface ProbeResult {
  label: string;
  at: Vec3;
  expect: "solid" | "empty";
  actual: "solid" | "empty" | "error";
}

export interface OverlapResult {
  label: string;
  /** "touching": faces meet without a volume; "error": the variant did not render. */
  actual: "none" | "touching" | "overlap" | "error";
  detail: string;
}

/** What a full render tells about the final design. Plain data, so `evaluate` stays pure. */
export interface DesignFacts {
  design: string;
  ok: boolean;
  errors: string[];
  renderMs: number;
  geometry?: Geometry;
  fitsAll?: boolean;
  printOrientation?: string;
  parameterCount: number;
  assignments: Record<string, string>;
  probes: ProbeResult[];
  overlaps: OverlapResult[];
  /** For a linked design: the file's name, and the share of the task file's lines still in it. */
  linkedFile?: string;
  keptLines?: number;
}

export interface CheckResult {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

/** Share of the original's non-empty lines (trimmed) that are still in the code, as a multiset. */
export function keptLineShare(original: string, code: string): number {
  const lines = (text: string) =>
    text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  const left = new Map<string, number>();
  for (const l of lines(code)) left.set(l, (left.get(l) ?? 0) + 1);
  const before = lines(original);
  let kept = 0;
  for (const l of before) {
    const n = left.get(l) ?? 0;
    if (n > 0) {
      kept++;
      left.set(l, n - 1);
    }
  }
  return before.length ? kept / before.length : 1;
}

const inRange = (v: number, [lo, hi]: Range) => v >= lo - 1e-6 && v <= hi + 1e-6;
const mm = (n: number) => String(Math.round(n * 100) / 100);

/**
 * The checks of a task against the facts of its final design and the tools used per user turn.
 * `facts` is undefined when the agent left no design at all: every check then fails.
 */
export function evaluate(task: Task, facts: DesignFacts | undefined, toolsByTurn: string[][]): CheckResult[] {
  const c = task.checks;
  const out: CheckResult[] = [];
  const add = (id: string, label: string, pass: boolean, detail = "") =>
    out.push({ id, label, pass, detail });
  const g = facts?.geometry;

  add("design", "a design exists", !!facts, facts ? facts.design : "no design in the workspace");
  add("valid", "full render without errors", !!facts?.ok, facts?.errors.slice(0, 2).join(" | ") ?? "");
  // The mesh is checked edge by edge; a model too large to read passes unchecked.
  add(
    "closed",
    "closed solid",
    !!g && g.closed !== false,
    g ? (g.closed === undefined ? "not checked" : g.closed ? "" : "open mesh") : "no geometry",
  );
  add(
    "on_bed",
    "lowest point on z = 0",
    !!g && Math.abs(g.min[2]) <= 0.01,
    g ? `min z = ${mm(g.min[2])}` : "no geometry",
  );
  add("fits", "fits every configured printer", facts?.fitsAll === true, g ? g.size.map(mm).join(" × ") : "");
  add(
    "orientation",
    "PRINT ORIENTATION line",
    !!facts?.printOrientation,
    facts?.printOrientation ?? "missing",
  );
  const minParams = c.minParameters ?? 6;
  add(
    "parameters",
    `at least ${minParams} Customizer parameters`,
    (facts?.parameterCount ?? 0) >= minParams,
    `${facts?.parameterCount ?? 0} found`,
  );
  const maxS = c.maxRenderSeconds ?? 120;
  add(
    "render_time",
    `full render under ${maxS} s`,
    !!facts?.ok && facts.renderMs <= maxS * 1000,
    facts ? `${(facts.renderMs / 1000).toFixed(1)} s` : "",
  );

  for (const axis of ["x", "y", "z"] as const) {
    const range = c.bbox?.[axis];
    if (!range) continue;
    const i = { x: 0, y: 1, z: 2 }[axis];
    const size = g?.size[i];
    add(
      `bbox_${axis}`,
      `size ${axis.toUpperCase()} in ${range[0]}–${range[1]} mm`,
      size !== undefined && inRange(size, range),
      size !== undefined ? `${mm(size)} mm` : "no geometry",
    );
  }

  if (c.sortedSize) {
    const sorted = g ? [...g.size].sort((a, b) => a - b) : undefined;
    const pass = !!sorted && c.sortedSize.every((r, i) => inRange(sorted[i]!, r));
    add(
      "size_sorted",
      `sizes (small → large) in ${c.sortedSize.map((r) => `${r[0]}–${r[1]}`).join(", ")} mm`,
      pass,
      sorted ? sorted.map(mm).join(" ≤ ") : "no geometry",
    );
  }

  for (const [n, p] of (c.probes ?? []).entries()) {
    const r = facts?.probes.find((x) => x.label === p.label);
    add(
      `probe_${n}`,
      `${p.expect} at [${p.at.join(", ")}]: ${p.label}`,
      r?.actual === p.expect,
      r?.actual ?? "not run",
    );
  }

  for (const [n, p] of (c.params ?? []).entries()) {
    const re = new RegExp(p.name, "i");
    const hits = Object.entries(facts?.assignments ?? {}).filter(([k]) => re.test(k));
    const pass = hits.some(([, v]) =>
      typeof p.equals === "number"
        ? Math.abs(Number(v) - p.equals) <= 0.001
        : v.trim() === JSON.stringify(p.equals),
    );
    add(
      `param_${n}`,
      p.label,
      pass,
      hits.map(([k, v]) => `${k} = ${v}`).join(", ") || "no matching parameter",
    );
  }

  for (const [n, o] of (c.overlaps ?? []).entries()) {
    const r = facts?.overlaps.find((x) => x.label === o.label);
    add(
      `overlap_${n}`,
      `${o.expect === "none" ? "no overlap" : "overlap"} with ${JSON.stringify(o.params)}: ${o.label}`,
      r?.actual === o.expect,
      r ? `${r.actual}${r.detail ? ` (${r.detail})` : ""}` : "not run",
    );
  }

  for (const [n, t] of (c.tools ?? []).entries()) {
    const used = toolsByTurn[t.turn] ?? [];
    add(`tool_${n}`, t.label, used.includes(t.tool), used.join(", ") || "no tools in that turn");
  }

  if (c.linked) {
    add(
      "linked",
      `the design is ${c.linked.file}, edited where it is`,
      facts?.linkedFile === c.linked.file,
      facts?.linkedFile ?? "not a linked design",
    );
    const share = facts?.keptLines;
    add(
      "kept_lines",
      `at least ${Math.round(c.linked.minKeptLines * 100)} % of the file's lines kept`,
      share !== undefined && share >= c.linked.minKeptLines,
      share !== undefined ? `${Math.round(share * 100)} %` : "not a linked design",
    );
  }

  return out;
}

export async function collectFacts(
  bin: string,
  config: Config,
  name: string,
  task: Task,
): Promise<DesignFacts> {
  const design = await readDesign(config, name);
  const tmp = await mkdtemp(path.join(os.tmpdir(), "openscad-bench-"));
  try {
    const stl = path.join(tmp, "model.stl");
    const built = await buildModel(bin, design, config, { out: stl, format: "stl" });
    const params = await readParameters(bin, design, config).catch(() => []);
    const assignments = Object.fromEntries(topLevelAssignments(design.code));
    const facts: DesignFacts = {
      design: design.paths.slug,
      ok: built.report.ok,
      errors: built.report.errors.map((e) => e.message),
      renderMs: built.report.durationMs,
      ...(built.geometry ? { geometry: built.geometry } : {}),
      parameterCount: params.length,
      assignments,
      probes: [],
      overlaps: [],
    };
    if (task.checks.linked && design.paths.linked) {
      facts.linkedFile = path.basename(design.paths.scad);
      const original = task.files?.[task.checks.linked.file];
      if (original !== undefined) facts.keptLines = keptLineShare(original, design.code);
    }
    if (built.geometry) {
      const geo = describeGeometry(built.geometry, config.printers, design.code);
      facts.fitsAll = geo.data.fits_all as boolean;
      facts.printOrientation = geo.data.print_orientation as string | undefined;
    }
    if (built.file) {
      for (const [i, p] of (task.checks.probes ?? []).entries()) {
        facts.probes.push({ ...p, actual: await probe(bin, tmp, i, p.at, config.previewTimeoutMs) });
      }
      for (const [i, o] of (task.checks.overlaps ?? []).entries()) {
        facts.overlaps.push(await overlap(bin, design, config, path.join(tmp, `overlap-${i}.stl`), o));
      }
    }
    return facts;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function overlap(
  bin: string,
  design: Awaited<ReturnType<typeof readDesign>>,
  config: Config,
  out: string,
  check: OverlapCheck,
): Promise<OverlapResult> {
  const built = await buildModel(bin, design, config, { out, format: "stl", params: check.params });
  if (isEmptyModel(built.report)) return { label: check.label, actual: "none", detail: "" };
  if (!built.geometry) {
    return { label: check.label, actual: "error", detail: built.report.errors[0]?.message ?? "" };
  }
  const size = built.geometry.size.map(mm).join(" × ");
  return {
    label: check.label,
    // The same rule as analyze_design: a result whose bodies all lack volume is touching faces.
    actual: contactOf(built.geometry).touchingOnly ? "touching" : "overlap",
    detail: `${size} mm`,
  };
}

async function probe(bin: string, dir: string, i: number, at: Vec3, timeoutMs: number) {
  const file = `probe-${i}.scad`;
  const summary = path.join(dir, `probe-${i}.json`);
  await writeFile(
    path.join(dir, file),
    `intersection() { import("model.stl"); translate([${at.join(", ")}]) cube(0.6, center = true); }\n`,
  );
  const run = await runOpenScad(bin, {
    args: [
      "-o",
      `probe-${i}.stl`,
      "--export-format",
      "binstl",
      "--summary",
      "all",
      "--summary-file",
      summary,
      file,
    ],
    cwd: dir,
    timeoutMs,
  });
  if (/Current top level object is empty/.test(`${run.stderr}\n${run.stdout}`)) return "empty" as const;
  const g = parseSummary(await readFile(summary, "utf8").catch(() => ""));
  return g ? ("solid" as const) : ("error" as const);
}

/** Share of passed checks, 0–1. */
export function checkScore(checks: CheckResult[]): number {
  return checks.length ? checks.filter((c) => c.pass).length / checks.length : 0;
}
