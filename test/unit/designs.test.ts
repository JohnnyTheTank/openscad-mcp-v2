import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyEdits,
  createDesign,
  listDesigns,
  listVersions,
  readDesign,
  readVersion,
  saveDesign,
} from "../../src/workspace/designs.js";

let workspace: string;
let config: { workspace: string };

beforeEach(async () => {
  workspace = await mkdtemp(path.join(os.tmpdir(), "oscad-designs-"));
  config = { workspace };
});
afterEach(() => rm(workspace, { recursive: true, force: true }));

describe("designs on disk", () => {
  it("creates a design with version 1 and its files", async () => {
    const d = await createDesign(config, {
      name: "Broom Holder",
      code: "cube(10);\n",
      description: "holds a broom",
    });
    expect(d.paths.slug).toBe("broom-holder");
    expect(d.meta).toMatchObject({ name: "broom-holder", version: 1, description: "holds a broom" });
    expect(await readFile(path.join(workspace, "broom-holder", "broom-holder.scad"), "utf8")).toBe(
      "cube(10);\n",
    );
    expect((await readdir(path.join(workspace, "broom-holder", "versions"))).sort()).toEqual([
      "0001.json",
      "0001.scad",
    ]);
    expect(d.saved).toMatchObject({ version: 1, source: "create", lines: 1, bytes: 10 });
  });

  it("does not overwrite an existing design", async () => {
    await createDesign(config, { name: "part", code: "cube(1);" });
    await expect(createDesign(config, { name: "Part", code: "cube(2);" })).rejects.toThrow(/already exists/);
    expect((await readDesign(config, "part")).code).toBe("cube(1);");
  });

  it("rejects empty and oversized code", async () => {
    await expect(createDesign(config, { name: "a", code: "   \n" })).rejects.toThrow(/empty/);
    await expect(createDesign(config, { name: "b", code: "x".repeat(1024 * 1024 + 1) })).rejects.toThrow(
      /1 MB/,
    );
    expect(await listDesigns(config)).toEqual([]);
  });

  it("saves every change as a new version and keeps the old ones", async () => {
    await createDesign(config, { name: "part", code: "cube(1);" });
    const v2 = await saveDesign(config, { name: "part", code: "cube(2);", source: "update", note: "bigger" });
    const v3 = await saveDesign(config, { name: "part", code: (c) => c.replace("2", "3"), source: "update" });
    expect([v2.saved.version, v3.saved.version]).toEqual([2, 3]);
    expect(v3.meta.version).toBe(3);
    expect((await readVersion(v3.paths, 1)).code).toBe("cube(1);");
    expect((await readVersion(v3.paths, 2)).meta).toMatchObject({ source: "update", note: "bigger" });
    expect((await readDesign(config, "part")).code).toBe("cube(3);");
    expect((await listVersions(v3.paths)).map((v) => v.version)).toEqual([1, 2, 3]);
  });

  it("refuses a save that changes nothing", async () => {
    await createDesign(config, { name: "part", code: "cube(1);" });
    await expect(saveDesign(config, { name: "part", code: "cube(1);", source: "update" })).rejects.toThrow(
      /identical/,
    );
    expect((await listVersions((await readDesign(config, "part")).paths)).length).toBe(1);
  });

  it("restores an old version as a new one, so the newer states stay", async () => {
    await createDesign(config, { name: "part", code: "cube(1);" });
    const v2 = await saveDesign(config, { name: "part", code: "cube(2);", source: "update" });
    const old = await readVersion(v2.paths, 1);
    const restored = await saveDesign(config, {
      name: "part",
      code: old.code,
      source: "restore",
      restored_from: 1,
    });
    expect(restored.saved).toMatchObject({ version: 3, source: "restore", restored_from: 1 });
    expect(restored.code).toBe("cube(1);");
    expect((await readVersion(restored.paths, 2)).code).toBe("cube(2);");
  });

  it("keeps changes made outside the server as their own version before writing", async () => {
    const created = await createDesign(config, { name: "part", code: "cube(1);" });
    await writeFile(created.paths.scad, "cube(1); // typed in the OpenSCAD editor\n");
    const read = await readDesign(config, "part");
    expect(read.external).toMatchObject({ version: 2, source: "external-edit" });
    expect(read.code).toContain("typed in the OpenSCAD editor");
    // Reading again finds nothing new.
    expect((await readDesign(config, "part")).external).toBeUndefined();

    await writeFile(created.paths.scad, "cube(5);\n");
    const saved = await saveDesign(config, { name: "part", code: "cube(6);", source: "update" });
    expect(saved.external?.version).toBe(3);
    expect(saved.saved.version).toBe(4);
    expect((await readVersion(saved.paths, 3)).code).toBe("cube(5);\n");
  });

  it("adopts a .scad file somebody put into the workspace by hand", async () => {
    await mkdir(path.join(workspace, "found"));
    await writeFile(path.join(workspace, "found", "found.scad"), "sphere(3);");
    expect((await listDesigns(config)).map((d) => d.name)).toEqual(["found"]);
    const d = await readDesign(config, "found");
    expect(d.meta.version).toBe(1);
    expect(d.external?.note).toMatch(/Imported/);
  });

  it("names the existing designs when one is not found", async () => {
    await createDesign(config, { name: "part", code: "cube(1);" });
    await expect(readDesign(config, "prat")).rejects.toThrow(/no design "prat".*part/);
    await expect(readVersion((await readDesign(config, "part")).paths, 9)).rejects.toThrow(/no version 9/);
  });

  it("numbers parallel saves without gaps or collisions", async () => {
    await createDesign(config, { name: "part", code: "cube(0);" });
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) => saveDesign(config, { name: "part", code: `cube(${n});`, source: "update" })),
    );
    const d = await readDesign(config, "part");
    expect((await listVersions(d.paths)).map((v) => v.version)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(d.meta.version).toBe(6);
  });
});

describe("applyEdits", () => {
  const code = "w = 2;\nh = 10;\ncube([w, w, h]);\n";

  it("replaces exact text in order", () => {
    expect(
      applyEdits(code, [
        { old_string: "w = 2;", new_string: "w = 3;" },
        { old_string: "h = 10;", new_string: "h = 12; // taller" },
      ]),
    ).toBe("w = 3;\nh = 12; // taller\ncube([w, w, h]);\n");
  });

  it("does not interpret $ patterns in the replacement", () => {
    expect(applyEdits("a = 1;", [{ old_string: "1", new_string: "$fn > 0 ? $& : 2" }])).toBe(
      "a = $fn > 0 ? $& : 2;",
    );
  });

  it("wants a unique match unless replace_all is set", () => {
    expect(() => applyEdits(code, [{ old_string: "w", new_string: "width" }])).toThrow(/occurs 3 times/);
    expect(applyEdits(code, [{ old_string: "w", new_string: "width", replace_all: true }])).toBe(
      "width = 2;\nh = 10;\ncube([width, width, h]);\n",
    );
  });

  it("says which edit did not match", () => {
    expect(() =>
      applyEdits(code, [
        { old_string: "w = 2;", new_string: "w = 3;" },
        { old_string: "nope", new_string: "x" },
      ]),
    ).toThrow(/Edit 2: old_string was not found/);
  });
});
