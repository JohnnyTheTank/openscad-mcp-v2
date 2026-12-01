/** Security hardening: file handling, limits and notes from the audit of 2026-12-01. */
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatValidation, type Validation } from "../../src/openscad/engine.js";
import { parseConsole } from "../../src/openscad/parse.js";
import { MAX_PARTS, partValues } from "../../src/tools/export.js";
import {
  createDesign,
  linkDesign,
  listDesignNames,
  readDesign,
  readDesignCode,
  writeAtomic,
} from "../../src/workspace/designs.js";
import { namedFiles, outsideReads, outsideReadsNote } from "../../src/workspace/reads.js";

let root: string;
let config: { workspace: string };

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "oscad-hardening-")));
  config = { workspace: path.join(root, "ws") };
  await mkdir(config.workspace, { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("file names OpenSCAD would read as options", () => {
  it("refuses to link a file whose name starts with a dash", async () => {
    const file = path.join(root, "-oevil.scad");
    await writeFile(file, "cube(1);\n");
    await expect(linkDesign(config, { path: file })).rejects.toThrow(/starts with "-"/);
  });

  it("ignores a design.json that names such a file", async () => {
    const file = path.join(root, "--help.scad");
    await writeFile(file, "cube(1);\n");
    const dir = path.join(config.workspace, "evil");
    await mkdir(dir);
    await writeFile(path.join(dir, "design.json"), JSON.stringify({ name: "evil", version: 1, file }));
    expect(await listDesignNames(config)).not.toContain("evil");
  });
});

describe("writeAtomic", () => {
  it("does not follow a symlink at the old predictable temporary name", async () => {
    const target = path.join(root, "victim.txt");
    await writeFile(target, "untouched\n");
    const file = path.join(root, "part.scad");
    await writeFile(file, "cube(1);\n");
    await symlink(target, path.join(root, `.part.scad.${process.pid}.tmp`));
    await writeAtomic(file, "cube(2);\n");
    expect(await readFile(file, "utf8")).toBe("cube(2);\n");
    expect(await readFile(target, "utf8")).toBe("untouched\n");
  });

  it("leaves no temporary file behind", async () => {
    const file = path.join(root, "part.scad");
    await writeAtomic(file, "cube(1);\n");
    await writeAtomic(file, "cube(2);\n");
    expect((await readdir(root)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
});

describe("reading a design's file", () => {
  it("refuses a workspace design whose file is a symlink out of the workspace", async () => {
    const secret = path.join(root, "id_ed25519");
    await writeFile(secret, "PRIVATE KEY\n");
    const dir = path.join(config.workspace, "keys");
    await mkdir(dir);
    await symlink(secret, path.join(dir, "keys.scad"));
    await expect(readDesign(config, "keys")).rejects.toThrow(/outside the design workspace/);
    await expect(readDesignCode(config, "keys")).rejects.toThrow(/outside the design workspace/);
  });

  it("refuses a linked design whose file became a symlink to something else", async () => {
    const secret = path.join(root, "credentials");
    await writeFile(secret, "aws_secret = 1;\n");
    const file = path.join(root, "knob.scad");
    await writeFile(file, "cube(1);\n");
    await linkDesign(config, { path: file });
    await rm(file);
    await symlink(secret, file);
    await expect(readDesign(config, "knob")).rejects.toThrow(/not a \.scad file/);
  });

  it("refuses a file larger than 1 MB", async () => {
    await createDesign(config, { name: "big", code: "cube(1);\n" });
    await writeFile(path.join(config.workspace, "big", "big.scad"), `// ${"x".repeat(1024 * 1024)}\n`);
    await expect(readDesign(config, "big")).rejects.toThrow(/larger than 1 MB/);
  });

  it("still reads a workspace design normally", async () => {
    await createDesign(config, { name: "ok", code: "cube(1);\n" });
    expect((await readDesign(config, "ok")).code).toBe("cube(1);\n");
  });
});

describe("limits", () => {
  it("exports at most MAX_PARTS parts at once", () => {
    const options = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, value: `p${i}` }));
    const parameters = (n: number) => [
      { name: "part", type: "string" as const, initial: "all", options: options(n) },
    ];
    expect(partValues(parameters(MAX_PARTS))).toHaveLength(MAX_PARTS);
    expect(() => partValues(parameters(MAX_PARTS + 1))).toThrow(/at most 20/);
  });

  it("shows at most 30 errors", () => {
    const v: Validation = {
      ok: false,
      durationMs: 1,
      errors: Array.from({ length: 50 }, (_, i) => ({ severity: "error" as const, message: `e${i}` })),
      warnings: [],
      libraryWarnings: [],
      echo: [],
      other: [],
    };
    const text = formatValidation(v);
    expect(text).toContain("- e29");
    expect(text).not.toContain("- e30");
    expect(text).toContain("20 more errors");
  });

  it("parses a long line full of ' in file ' quickly", () => {
    const line = `WARNING: ${" in file x".repeat(200_000)}, line 1 tail`;
    const started = Date.now();
    const report = parseConsole(line);
    expect(Date.now() - started).toBeLessThan(200);
    expect(report.warnings).toHaveLength(1);
  });
});

describe("files read from outside the design's folder", () => {
  const dir = "/ws/part";

  it("finds include, use, import and surface paths, without comments", () => {
    const code = [
      "include <BOSL2/std.scad>",
      "use </etc/x.scad>",
      '// import("/commented.stl");',
      '/* surface("/also-commented.png"); */',
      'import(file = "/data/model.stl");',
      'surface("~/photo.png");',
    ].join("\n");
    expect(namedFiles(code)).toEqual(["BOSL2/std.scad", "/etc/x.scad", "/data/model.stl", "~/photo.png"]);
  });

  it("names absolute and home paths, and relative ones that leave a workspace design's folder", () => {
    const code = 'include <BOSL2/std.scad>\ninclude <../../secret.scad>\nimport("/data/m.stl");\n';
    expect(outsideReads(code, dir, false)).toEqual(["../../secret.scad", "/data/m.stl"]);
    // A linked file's project may keep shared files one folder up.
    expect(outsideReads(code, dir, true)).toEqual(["/data/m.stl"]);
    expect(outsideReads('surface("~/p.png");', dir, true)).toEqual([path.join(os.homedir(), "p.png")]);
  });

  it("says nothing for library includes", () => {
    expect(outsideReadsNote(outsideReads("include <BOSL2/std.scad>\ncube(1);", dir, false))).toBeUndefined();
  });
});
