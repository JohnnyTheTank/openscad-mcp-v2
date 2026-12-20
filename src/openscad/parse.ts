/**
 * Parser for OpenSCAD's console output.
 *
 * OpenSCAD's exit code is not enough: a failed assert() exits with 0 and still writes an image.
 * Whether a run succeeded is decided from the `ERROR:` lines found here plus the exit code.
 */

export interface Diagnostic {
  severity: "error" | "warning";
  message: string;
  /** File as OpenSCAD names it (relative to the design's folder for the design itself). */
  file?: string;
  line?: number;
  /** `TRACE:` lines that followed the message. */
  trace?: string[];
  /** How often the same message appeared (loops repeat warnings). */
  count?: number;
}

export interface ConsoleReport {
  errors: Diagnostic[];
  warnings: Diagnostic[];
  /** The text after `ECHO: `, in order. */
  echo: string[];
  /** Lines that are neither diagnostics nor known status chatter. */
  other: string[];
}

/** Status lines without information for the model. */
const NOISE: RegExp[] = [
  /^Compiling design/,
  /^Normalized (CSG )?tree has/,
  /^Geometries in cache:/,
  /^Geometry cache size/,
  /^CGAL Polyhedrons in cache:/,
  /^CGAL cache size/,
  /^Total rendering time:/,
  /^FALLBACK \(log once\)/,
  /^QObject::/,
  /^Could not initialize localization/,
  /^Rendering Polygon Mesh/,
  /^Top level object is a/,
  /^(Status|Genus|Vertices|Facets|Simple|Halfedges|Edges|Halffacets|Volumes|Valid|Convex):/,
  /^Parsing design/,
  /^Using .* for (preview|rendering)/,
  /^Fontconfig /,
  /^qt\./,
  /^\d{4}-\d{2}-\d{2} [\d:.]+ OpenSCAD\[/,
];

/**
 * Warnings that mean a piece of the model is missing or undefined. OpenSCAD carries on without
 * it, but the part is then not what the code says, so they count as errors here.
 */
const PROMOTED: RegExp[] = [
  /^Ignoring unknown (variable|module|function) /,
  /^Can't find include file /,
  /^Can't open (library|include) /,
  // import() and surface() of a file that is not there (checked with 2026.10): exit 0, part missing.
  /^Can't open import file /,
  /^The file '.*' couldn't be opened/,
];

const LOCATION_RES: RegExp[] = [
  /^(?<message>.*?),? in file (?<file>.+?), line (?<line>\d+)\.?$/,
  /^(?<message>.*?) in file "(?<file>[^"]+)", line (?<line>\d+)(?:: (?<rest>.*))?$/,
];

/**
 * Longer lines are not matched against LOCATION_RES: its lazy groups backtrack quadratically on a
 * long line full of " in file " (a message the code itself can write), which would block the server.
 */
const MAX_LOCATE = 4000;

function locate(text: string): Pick<Diagnostic, "message" | "file" | "line"> {
  if (text.length > MAX_LOCATE) return { message: `${text.slice(0, MAX_LOCATE).trim()} …` };
  for (const re of LOCATION_RES) {
    const m = re.exec(text);
    if (m?.groups) {
      const message = [m.groups.message, m.groups.rest].filter(Boolean).join(": ").trim();
      const file = m.groups.file?.replace(/^"(.*)"$/, "$1");
      return { message, file, line: Number(m.groups.line) };
    }
  }
  return { message: text.trim() };
}

const MAX_OTHER = 40;
const MAX_ECHO = 200;
const MAX_TRACE = 8;
/** Longest echo, trace or other line kept; the code decides what it prints (a whole file, a loop). */
const MAX_LINE = 500;
/** Longest diagnostic message kept. */
const MAX_MESSAGE = 1000;

const cap = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function parseConsole(text: string): ConsoleReport {
  const report: ConsoleReport = { errors: [], warnings: [], echo: [], other: [] };
  const seen = new Map<string, Diagnostic>();
  let last: Diagnostic | undefined;
  let echoDropped = 0;

  const add = (given: Diagnostic["severity"], raw: string) => {
    const severity = given === "warning" && PROMOTED.some((re) => re.test(raw)) ? "error" : given;
    const found = locate(raw);
    const d: Diagnostic = { severity, ...found, message: cap(found.message, MAX_MESSAGE) };
    const key = `${severity}|${d.message}|${d.file ?? ""}|${d.line ?? ""}`;
    const known = seen.get(key);
    if (known) {
      known.count = (known.count ?? 1) + 1;
      last = known;
      return;
    }
    seen.set(key, d);
    (severity === "error" ? report.errors : report.warnings).push(d);
    last = d;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    let m: RegExpExecArray | null;
    if ((m = /^ERROR: (.*)$/.exec(line))) add("error", m[1]!);
    else if ((m = /^(?:WARNING|DEPRECATED|UI-WARNING|FONT-WARNING|EXPORT-WARNING): (.*)$/.exec(line)))
      add("warning", m[1]!);
    else if ((m = /^ECHO: (.*)$/.exec(line))) {
      if (report.echo.length < MAX_ECHO) report.echo.push(cap(m[1]!, MAX_LINE));
      else echoDropped++;
    } else if ((m = /^TRACE: (.*)$/.exec(line))) {
      if (last && (last.count ?? 1) === 1) {
        last.trace ??= [];
        if (last.trace.length < MAX_TRACE) last.trace.push(cap(m[1]!, MAX_LINE));
      }
    } else if (/^Can't parse file /.test(line)) {
      // Follows a "Parser error" line; an error of its own only when that line is missing.
      if (report.errors.length === 0) add("error", line);
    } else if (/^Current top level object is /.test(line)) {
      add("error", line);
    } else if (/^Can't open (input|file|library|include)/i.test(line) || /^Can't read /.test(line)) {
      add("error", line);
    } else if (!NOISE.some((re) => re.test(line.trim()))) {
      if (report.other.length < MAX_OTHER) report.other.push(cap(line, MAX_LINE));
    }
  }
  if (echoDropped) report.echo.push(`… ${echoDropped} more echo lines not shown`);
  return report;
}

/** Adds the source lines around each diagnostic that points into `file`. */
export function withSourceExcerpts(
  diagnostics: Diagnostic[],
  file: string,
  code: string,
): (Diagnostic & { source?: string })[] {
  const lines = code.split(/\r?\n/);
  return diagnostics.map((d) => {
    if (d.line === undefined || (d.file !== undefined && baseName(d.file) !== baseName(file))) return d;
    // A parser error at the end of the file reports a line past the last one.
    const at = Math.min(Math.max(d.line, 1), lines.length);
    const from = Math.max(1, at - 1);
    const to = Math.min(lines.length, at + 1);
    const width = String(to).length;
    const source = lines
      .slice(from - 1, to)
      .map((l, i) => {
        const n = from + i;
        return `${n === at ? ">" : " "} ${String(n).padStart(width)} | ${l}`;
      })
      .join("\n");
    return { ...d, source };
  });
}

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}
