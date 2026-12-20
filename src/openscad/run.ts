/** Runs the OpenSCAD CLI: arguments as an array (no shell), with a timeout, cancellation and an output cap. */
import { spawn } from "node:child_process";
import { type ConsoleReport, parseConsole } from "./parse.js";

export interface RunOptions {
  args: string[];
  timeoutMs: number;
  cwd?: string;
  signal?: AbortSignal;
}

export interface RawRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
  /** Set when the process could not be started at all. */
  spawnError?: string;
}

const MAX_OUTPUT = 2 * 1024 * 1024;
const MAX_PARALLEL = 3;
/** Diagnostic lines still kept from output past MAX_OUTPUT. */
const MAX_LATE_LINES = 1000;
/** Lines that decide success or carry a diagnostic; parseConsole reads them. */
const DIAGNOSTIC_LINE =
  /^(?:ERROR|WARNING|DEPRECATED|UI-WARNING|FONT-WARNING|EXPORT-WARNING|TRACE): |^Can't |^Current top level object /;

/**
 * Collects a stream up to MAX_OUTPUT. Past that it keeps reading and keeps only diagnostic lines:
 * an ERROR after megabytes of echo output (a failed assert() at the end of a loop) still decides
 * the run.
 */
function capped() {
  let text = "";
  let partial = "";
  let late = 0;
  let dropped = 0;
  const keep = (line: string) => {
    if (late < MAX_LATE_LINES && DIAGNOSTIC_LINE.test(line.trimEnd())) {
      text += `\n${line}`;
      late++;
    } else if (line.trim()) dropped++;
  };
  return {
    push(chunk: string) {
      if (text.length < MAX_OUTPUT) {
        text += chunk;
        return;
      }
      const lines = (partial + chunk).split("\n");
      partial = lines.pop() ?? "";
      for (const line of lines) keep(line);
    },
    done(): string {
      if (partial) keep(partial);
      partial = "";
      return dropped ? `${text}\n… ${dropped} more lines of output not kept` : text;
    },
  };
}

let running = 0;
const waiting: (() => void)[] = [];

/** At most MAX_PARALLEL OpenSCAD processes at once; renders of several views queue here. */
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export function runOpenScad(bin: string, opts: RunOptions): Promise<RawRun> {
  return slot(
    () =>
      new Promise<RawRun>((resolve) => {
        const started = Date.now();
        if (opts.signal?.aborted) {
          resolve({ exitCode: null, stdout: "", stderr: "", durationMs: 0, timedOut: false, aborted: true });
          return;
        }
        const stdout = capped();
        const stderr = capped();
        let timedOut = false;
        let aborted = false;
        let settled = false;
        const child = spawn(bin, opts.args, {
          cwd: opts.cwd,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        const finish = (exitCode: number | null, spawnError?: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          opts.signal?.removeEventListener("abort", onAbort);
          resolve({
            exitCode,
            stdout: stdout.done(),
            stderr: stderr.done(),
            durationMs: Date.now() - started,
            timedOut,
            aborted,
            ...(spawnError ? { spawnError } : {}),
          });
        };
        const kill = () => {
          child.kill("SIGKILL");
        };
        const timer = setTimeout(() => {
          timedOut = true;
          kill();
        }, opts.timeoutMs);
        const onAbort = () => {
          aborted = true;
          kill();
        };
        opts.signal?.addEventListener("abort", onAbort, { once: true });
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => stdout.push(chunk));
        child.stderr.setEncoding("utf8").on("data", (chunk: string) => stderr.push(chunk));
        child.on("error", (err) => finish(null, err.message));
        child.on("close", (code) => finish(code));
      }),
  );
}

/** The structured outcome every tool reports. */
export interface RunReport extends ConsoleReport {
  ok: boolean;
  durationMs: number;
  /** Why the run did not finish, when it did not. */
  failure?: "timeout" | "cancelled" | "spawn";
}

/** Parses a run. `ok` needs exit code 0 and no ERROR line (a failed assert() exits with 0). */
export function toReport(run: RawRun, timeoutMs: number): RunReport {
  const report = parseConsole(`${run.stderr}\n${run.stdout}`);
  let failure: RunReport["failure"];
  if (run.spawnError) {
    failure = "spawn";
    report.errors.unshift({ severity: "error", message: `OpenSCAD could not be started: ${run.spawnError}` });
  } else if (run.aborted) {
    failure = "cancelled";
    report.errors.unshift({ severity: "error", message: "The run was cancelled." });
  } else if (run.timedOut) {
    failure = "timeout";
    report.errors.unshift({
      severity: "error",
      message: `OpenSCAD did not finish within ${Math.round(timeoutMs / 1000)} s and was stopped. Lower $fn, simplify minkowski()/hull() or render fewer objects.`,
    });
  } else if (run.exitCode !== 0 && report.errors.length === 0) {
    const tail = report.other.slice(-3).join(" | ");
    report.errors.push({
      severity: "error",
      message: `OpenSCAD exited with code ${run.exitCode}${tail ? `: ${tail}` : "."}`,
    });
  }
  return {
    ok: report.errors.length === 0,
    durationMs: run.durationMs,
    ...(failure ? { failure } : {}),
    ...report,
  };
}
