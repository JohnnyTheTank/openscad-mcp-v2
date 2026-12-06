import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { definitions, gearFindings, imports, lintDesign, stripCode } from "../../src/openscad/lint.js";

describe("stripCode", () => {
  it("blanks comments and strings but keeps every position and line", () => {
    const code = '/* a\n module x() */ s = "// not a comment"; // module y()\nmodule z() {}\n';
    const out = stripCode(code);
    expect(out).toHaveLength(code.length);
    expect(out.split("\n")).toHaveLength(code.split("\n").length);
    expect(out).not.toContain("module x");
    expect(out).not.toContain("module y");
    expect(out).toContain("module z()");
    expect(out).toContain('s = "                ";');
  });

  it("finds definitions and includes outside comments only", () => {
    const code =
      "/* include <no.scad> */\ninclude <BOSL2/std.scad>\nuse <MCAD/boxes.scad>\nfunction f(x) = x;\n// module g() cube();\nmodule h() cube();\n";
    expect(imports(code)).toEqual([
      { kind: "include", file: "BOSL2/std.scad", line: 2 },
      { kind: "use", file: "MCAD/boxes.scad", line: 3 },
    ]);
    expect(definitions(code)).toEqual([
      { kind: "function", name: "f", line: 4 },
      { kind: "module", name: "h", line: 6 },
    ]);
  });
});

describe("lintDesign", () => {
  let lib: string;
  let dir: string;
  beforeAll(async () => {
    lib = await mkdtemp(path.join(os.tmpdir(), "lint-lib-"));
    dir = await mkdtemp(path.join(os.tmpdir(), "lint-design-"));
    await mkdir(path.join(lib, "Lib"));
    await writeFile(
      path.join(lib, "Lib", "std.scad"),
      "/* the library */\ninclude <math.scad>\nmodule cuboid() cube();\n",
    );
    await writeFile(
      path.join(lib, "Lib", "math.scad"),
      "function cumsum(v) = v;\nfunction _private() = 1;\n",
    );
    await writeFile(path.join(dir, "helpers.scad"), "module foot() cube();\n");
  });
  afterAll(async () => {
    await rm(lib, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  });

  it("names a definition that replaces one of an included library, and the file it comes from", async () => {
    const code =
      "include <Lib/std.scad>\ninclude <helpers.scad>\n\nfunction cumsum(v) = [42];\nmodule foot() sphere();\nmodule mine() cube();\n";
    const found = await lintDesign(code, dir, [lib]);
    expect(found.map((f) => f.line)).toEqual([4, 5]);
    expect(found[0]!.message).toContain(
      "function cumsum() is also defined in Lib/math.scad (included through Lib/std.scad).",
    );
    expect(found[1]!.message).toContain("module foot() is also defined in helpers.scad.");
  });

  it("leaves `use` alone: the library keeps its own definitions there", async () => {
    expect(await lintDesign("use <Lib/std.scad>\nfunction cumsum(v) = 1;\n", dir, [lib])).toEqual([]);
  });

  it("finds BOSL2 gears without profile_shift only when several gears meet", () => {
    const head = "include <BOSL2/std.scad>\ninclude <BOSL2/gears.scad>\n";
    expect(gearFindings(`${head}spur_gear(mod = 1, teeth = 20, thickness = 8);\n`)).toEqual([]);
    const two = gearFindings(
      `${head}spur_gear(mod = 1, teeth = 12, thickness = 8);\nring_gear(mod = 1, teeth = 48,\n  profile_shift = 0, thickness = 8); // spur_gear(\n`,
    );
    expect(two).toHaveLength(1);
    expect(two[0]).toMatchObject({ line: 3 });
    expect(two[0]!.message).toContain("spur_gear() without `profile_shift`");
    // Without the BOSL2 gears, a module of that name is the design's own.
    expect(gearFindings("module spur_gear() cube();\nspur_gear();\nspur_gear();\n")).toEqual([]);
  });
});
