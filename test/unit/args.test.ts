import { describe, expect, it } from "vitest";
import { defineArgs, exportArgs, imageArgs, toScadLiteral, validateArgs } from "../../src/openscad/args.js";

describe("toScadLiteral", () => {
  it("writes typed values", () => {
    expect(toScadLiteral(28)).toBe("28");
    expect(toScadLiteral(0.2)).toBe("0.2");
    expect(toScadLiteral(true)).toBe("true");
    expect(toScadLiteral([10, 20.5, [1, 2]])).toBe("[10, 20.5, [1, 2]]");
  });

  it("keeps strings data: quotes and backslashes are escaped", () => {
    expect(toScadLiteral('a"; cube(99); x="')).toBe('"a\\"; cube(99); x=\\""');
    expect(toScadLiteral("back\\slash\nnewline")).toBe('"back\\\\slash\\nnewline"');
  });

  it("rejects what OpenSCAD cannot take", () => {
    expect(() => toScadLiteral(Number.NaN)).toThrow(/finite/);
    expect(() => toScadLiteral(Number.POSITIVE_INFINITY)).toThrow(/finite/);
    expect(() => toScadLiteral({} as never)).toThrow(/numbers, booleans/);
  });
});

describe("defineArgs", () => {
  it("builds one -D pair per parameter", () => {
    expect(defineArgs({ pole_diameter: 32, label: "x y", $fn: 64 })).toEqual([
      "-D",
      "pole_diameter=32",
      "-D",
      'label="x y"',
      "-D",
      "$fn=64",
    ]);
    expect(defineArgs(undefined)).toEqual([]);
  });

  it("refuses names that are not plain variables", () => {
    for (const bad of ["a=1;b", "a b", "1a", "a-b", "", "a;cube(1)"]) {
      expect(() => defineArgs({ [bad]: 1 }), bad).toThrow(/valid OpenSCAD variable name/);
    }
  });
});

describe("command lines", () => {
  it("validates to stdout without writing a file", () => {
    expect(validateArgs("part.scad", { a: 1 })).toEqual([
      "-o",
      "-",
      "--export-format",
      "echo",
      "-D",
      "a=1",
      "part.scad",
    ]);
  });

  it("renders a view with the camera preset; --render only for full renders", () => {
    const base = {
      file: "p.scad",
      out: "/x/front.png",
      size: [800, 600] as [number, number],
      colorScheme: "Tomorrow",
    };
    const preview = imageArgs({ ...base, view: "front", mode: "preview" });
    expect(preview).toContain("--camera=0,0,0,90,0,0,0");
    expect(preview).toContain("--imgsize=800,600");
    expect(preview).toContain("--projection=o");
    expect(preview.some((a) => a.startsWith("--render"))).toBe(false);
    expect(preview.at(-1)).toBe("p.scad");
    const full = imageArgs({ ...base, view: "iso", mode: "render" });
    expect(full).toContain("--render=true");
    expect(full).toContain("--projection=p");
    expect(full).toContain("--camera=0,0,0,55,0,25,0");
  });

  it("exports one file per call, binary for STL", () => {
    const stl = exportArgs({ file: "p.scad", out: "/x/p.stl", format: "stl", summaryFile: "/x/s.json" });
    expect(stl.slice(0, 4)).toEqual(["-o", "/x/p.stl", "--export-format", "binstl"]);
    expect(stl.filter((a) => a === "-o")).toHaveLength(1);
    const mf = exportArgs({
      file: "p.scad",
      out: "/x/p.3mf",
      format: "3mf",
      summaryFile: "/x/s.json",
      title: "My part",
    });
    expect(mf).toContain("export-3mf/meta-data-title=My part");
    expect(mf).toContain("--summary-file");
  });
});
