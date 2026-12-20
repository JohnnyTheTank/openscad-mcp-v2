/**
 * What changed between two states of a design's code: the values of top-level assignments, and
 * the other lines. Used to show the model what was changed by hand in OpenSCAD's editor.
 */
import { topLevelAssignments } from "./params.js";

export interface AssignmentDiff {
  name: string;
  /** Missing when the assignment was added. */
  from?: string;
  /** Missing when the assignment was removed. */
  to?: string;
}

export interface CodeChanges {
  /** Top-level assignments before the first module (parameters and derived values) whose value text changed. */
  assignments: AssignmentDiff[];
  /** Lines added and removed, assignment lines included. Missing when the files differ too much to compare. */
  lines_added?: number;
  lines_removed?: number;
  /** Number of changed lines that are neither blank nor one of the assignments above. */
  other_lines?: number;
  /** The first of those lines in file order, as "- old" and "+ new", shortened. */
  excerpt: string[];
  /** Set when the line comparison was skipped because too many lines differ. */
  too_large?: true;
}

const MAX_EXCERPT = 12;
const MAX_LINE = 120;
const MAX_VALUE = 60;
const MAX_ASSIGNMENTS = 20;
/** Above this many line pairs the line comparison is skipped (the table would need more than 16 MB). */
const MAX_CELLS = 4_000_000;

const shorten = (text: string, max: number) => {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

type Op = { kind: "-" | "+"; line: string };

/** Line diff by longest common subsequence: removed and added lines in file order. */
function lineDiff(a: string[], b: string[]): Op[] | undefined {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  if ((x.length + 1) * (y.length + 1) > MAX_CELLS) return undefined;
  const width = y.length + 1;
  const table = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      table[i * width + j] =
        x[i] === y[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      i++;
      j++;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!)
      ops.push({ kind: "-", line: x[i++]! });
    else ops.push({ kind: "+", line: y[j++]! });
  }
  for (; i < x.length; i++) ops.push({ kind: "-", line: x[i]! });
  for (; j < y.length; j++) ops.push({ kind: "+", line: y[j]! });
  return ops;
}

export function describeChanges(before: string, after: string): CodeChanges {
  const oldValues = topLevelAssignments(before);
  const newValues = topLevelAssignments(after);
  const assignments: AssignmentDiff[] = [];
  for (const [name, from] of oldValues) {
    const to = newValues.get(name);
    if (to === undefined) assignments.push({ name, from });
    else if (to !== from) assignments.push({ name, from, to });
  }
  for (const [name, to] of newValues) if (!oldValues.has(name)) assignments.push({ name, to });

  // Trailing whitespace and line endings are not changes worth reporting.
  const split = (code: string) => code.split(/\r?\n/).map((l) => l.replace(/\s+$/, ""));
  const ops = lineDiff(split(before), split(after));
  if (!ops) return { assignments, excerpt: [], too_large: true };

  // Assignment lines are already reported with their values; blank lines say nothing.
  const changed = new Set(assignments.map((p) => p.name));
  const isAssignmentLine = (line: string) => {
    const m = /^\s*([A-Za-z_$][\w$]*)\s*=/.exec(line);
    return m !== null && changed.has(m[1]!);
  };
  const others = ops.filter((op) => op.line.trim() !== "" && !isAssignmentLine(op.line));
  return {
    assignments,
    lines_added: ops.filter((op) => op.kind === "+").length,
    lines_removed: ops.filter((op) => op.kind === "-").length,
    other_lines: others.length,
    excerpt: others.slice(0, MAX_EXCERPT).map((op) => `${op.kind} ${shorten(op.line, MAX_LINE)}`),
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function formatAssignments(c: CodeChanges, max: number): string[] {
  const out = c.assignments.slice(0, max).map((stored) => {
    // A version's .json can be changed by hand: the name is capped like the values.
    const p = { ...stored, name: shorten(stored.name, MAX_VALUE) };
    const from = p.from === undefined ? undefined : shorten(p.from, MAX_VALUE);
    const to = p.to === undefined ? undefined : shorten(p.to, MAX_VALUE);
    return from === undefined
      ? `${p.name} added (${to})`
      : to === undefined
        ? `${p.name} removed (was ${from})`
        : `${p.name}: ${from} → ${to}`;
  });
  if (c.assignments.length > max) out.push(`… ${c.assignments.length - max} more`);
  return out;
}

/** The changes as lines of text: the changed values, then the other changed lines. */
export function formatChanges(c: CodeChanges): string[] {
  const out: string[] = [];
  if (c.assignments.length) out.push(`Changed values: ${formatAssignments(c, MAX_ASSIGNMENTS).join("; ")}.`);
  if (c.too_large) {
    out.push("So many lines differ that they are not listed; get_design shows the current code.");
    return out;
  }
  if (c.excerpt.length) {
    out.push("Other changed lines:", ...c.excerpt.map((l) => `  ${l}`));
    const more = (c.other_lines ?? c.excerpt.length) - c.excerpt.length;
    if (more > 0) out.push(`  … ${plural(more, "more changed line")}`);
  } else if (!c.assignments.length) {
    out.push(
      (c.lines_added ?? 0) + (c.lines_removed ?? 0) === 0
        ? "Only whitespace or line endings changed."
        : `Only blank lines changed (${c.lines_added} added, ${c.lines_removed} removed).`,
    );
  }
  return out;
}

/** One line for a version list: "width: 30 → 42; 2 other changed lines". */
export function summarizeChanges(c: CodeChanges): string {
  const parts = formatAssignments(c, 3);
  if (c.too_large) parts.push("many changed lines");
  else if (c.other_lines)
    parts.push(plural(c.other_lines, parts.length ? "other changed line" : "changed line"));
  return parts.length ? parts.join("; ") : "whitespace only";
}
