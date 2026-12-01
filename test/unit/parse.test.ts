import { describe, expect, it } from "vitest";
import { parseConsole, withSourceExcerpts } from "../../src/openscad/parse.js";
import { toReport } from "../../src/openscad/run.js";
import { fixture } from "../helpers.js";

const raw = (stderr: string, exitCode = 0) => ({
  exitCode,
  stdout: "",
  stderr,
  durationMs: 1,
  timedOut: false,
  aborted: false,
});

describe("parseConsole", () => {
  it("separates warnings and echo output and promotes unknown variables to errors", async () => {
    const r = parseConsole(await fixture("console/validate-warnings.txt"));
    expect(r.errors).toEqual([
      {
        severity: "error",
        message: 'Ignoring unknown variable "undefined_var"',
        file: "good.scad",
        line: 12,
      },
    ]);
    expect(r.warnings).toEqual([
      {
        severity: "warning",
        message: "undefined operation (undefined + number)",
        file: "good.scad",
        line: 12,
      },
    ]);
    expect(r.echo).toEqual(['"outer", 34', "preview = true"]);
    expect(r.other).toEqual([]);
  });

  it("reads a parser error with file and line", async () => {
    const r = parseConsole(await fixture("console/validate-syntax-error.txt"));
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ message: "Parser error: syntax error", file: "bad.scad", line: 6 });
  });

  it("reads a failed assert with its trace", async () => {
    const r = parseConsole(await fixture("console/validate-assert.txt"));
    expect(r.errors[0]).toMatchObject({
      message: `Assertion '(w >= 1.2)' failed: "wall too thin"`,
      file: "assert.scad",
      line: 2,
      trace: ["called by 'assert' in file assert.scad, line 2"],
    });
  });

  it("collapses repeated messages and treats missing modules, includes and libraries as errors", async () => {
    const r = parseConsole(await fixture("console/validate-loop.txt"));
    const byMessage = Object.fromEntries(r.errors.map((e) => [e.message, e]));
    expect(byMessage['Ignoring unknown variable "missing_size"']).toMatchObject({ line: 1, count: 5 });
    expect(byMessage["Ignoring unknown module 'foo_undefined'"]).toMatchObject({ line: 6 });
    expect(byMessage["Can't find include file 'does_not_exist.scad'."]).toMatchObject({ line: 2 });
    expect(byMessage["Can't open library 'BOSL2/nope.scad'."]).toMatchObject({ line: 3 });
    expect(r.warnings.map((w) => w.message)).toEqual(['variable "b" not specified as parameter']);
  });

  it("drops render statistics and keeps nothing else", async () => {
    for (const name of ["console/png-preview.txt", "console/export-3mf.txt"]) {
      const r = parseConsole(await fixture(name));
      expect(r.other, name).toEqual([]);
      expect(r.echo[0]).toBe('"outer", 34');
    }
  });

  it("reports an empty or 2D top level object as an error", async () => {
    expect(parseConsole(await fixture("console/export-empty.txt")).errors[0]?.message).toBe(
      "Current top level object is empty.",
    );
    expect(parseConsole(await fixture("console/export-2d.txt")).errors[0]?.message).toBe(
      "Current top level object is not a 3D object.",
    );
  });

  it("understands the older quoted parser error format", () => {
    const r = parseConsole('ERROR: Parser error in file "/tmp/x.scad", line 3: syntax error');
    expect(r.errors[0]).toMatchObject({
      message: "Parser error: syntax error",
      file: "/tmp/x.scad",
      line: 3,
    });
  });
});

describe("toReport", () => {
  it("fails on an ERROR line even when OpenSCAD exits with 0", async () => {
    const report = toReport(raw(await fixture("console/png-assert.txt"), 0), 1000);
    expect(report.ok).toBe(false);
    expect(report.errors).toHaveLength(1);
  });

  it("is ok for warnings only", () => {
    const report = toReport(raw("WARNING: something odd in file a.scad, line 1\nECHO: 5"), 1000);
    expect(report).toMatchObject({ ok: true, echo: ["5"] });
    expect(report.warnings).toHaveLength(1);
  });

  it("explains a non-zero exit without an ERROR line", () => {
    const report = toReport(raw("some crash text", 139), 1000);
    expect(report.ok).toBe(false);
    expect(report.errors[0]?.message).toContain("exited with code 139");
    expect(report.errors[0]?.message).toContain("some crash text");
  });

  it("names timeouts, cancellation and start failures", () => {
    expect(toReport({ ...raw("", 0), exitCode: null, timedOut: true }, 5000)).toMatchObject({
      ok: false,
      failure: "timeout",
    });
    expect(toReport({ ...raw("", 0), exitCode: null, aborted: true }, 5000).failure).toBe("cancelled");
    expect(toReport({ ...raw("", 0), exitCode: null, spawnError: "ENOENT" }, 5000).failure).toBe("spawn");
  });
});

describe("withSourceExcerpts", () => {
  const code = "a = 1;\nb = a +;\nc = 3;\n";

  it("shows the line with its neighbours and marks it", () => {
    const [d] = withSourceExcerpts(
      [{ severity: "error", message: "x", file: "p.scad", line: 2 }],
      "p.scad",
      code,
    );
    expect(d?.source).toBe("  1 | a = 1;\n> 2 | b = a +;\n  3 | c = 3;");
  });

  it("clamps a line past the end of the file", () => {
    const [d] = withSourceExcerpts(
      [{ severity: "error", message: "x", file: "p.scad", line: 99 }],
      "p.scad",
      "a\nb",
    );
    expect(d?.source).toBe("  1 | a\n> 2 | b");
  });

  it("leaves diagnostics from other files alone", () => {
    const [d] = withSourceExcerpts(
      [{ severity: "warning", message: "x", file: "BOSL2/std.scad", line: 2 }],
      "p.scad",
      code,
    );
    expect(d?.source).toBeUndefined();
  });
});

describe("parseInfo", () => {
  it("reads version, backend and the library search path from --info", async () => {
    const { parseInfo } = await import("../../src/openscad/info.js");
    const info = parseInfo(await fixture("console/info.txt"));
    expect(info.version).toBe("2026.10.11");
    expect(info.manifold).toBe("3.5.2");
    expect(info.userLibraryPath).toBe("/Users/me/Documents/OpenSCAD/libraries");
    expect(info.libraryPaths).toEqual([
      "/Users/me/Documents/OpenSCAD/libraries",
      "/Applications/OpenSCAD.app/Contents/Resources/libraries",
    ]);
  });
});
