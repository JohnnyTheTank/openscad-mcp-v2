import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDesign,
  linkDesign,
  listDesigns,
  listVersions,
  readDesign,
  readVersion,
  saveDesign,
} from "../../src/workspace/designs.js";
import { findScadFiles } from "../../src/workspace/files.js";

let root: string;
let config: { workspace: string };
let ext: string;
let file: string;

beforeEach(async () => {
  // realpath: on macOS the temporary folder is reached through the /var → /private/var symlink.
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "oscad-link-")));
  config = { workspace: path.join(root, "ws") };
  ext = path.join(root, "projects", "knob");
  await mkdir(ext, { recursive: true });
  file = path.join(ext, "Knob v2.scad");
  await writeFile(file, "d = 20;\ncylinder(d = d, h = 5);\n");
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("linking an existing file", () => {
  it("keeps the file where it is and saves it as version 1", async () => {
    const r = await linkDesign(config, { path: file, description: "a knob" });
    expect(r.status).toBe("linked");
    expect(r.paths).toMatchObject({ slug: "knob-v2", scad: file, linked: true });
    expect(r.saved).toMatchObject({ version: 1, source: "link", note: `Linked from ${file}` });
    expect(
      JSON.parse(await readFile(path.join(config.workspace, "knob-v2", "design.json"), "utf8")),
    ).toMatchObject({ name: "knob-v2", file, version: 1, description: "a knob" });
    // No copy of the file in the workspace.
    await expect(stat(path.join(config.workspace, "knob-v2", "knob-v2.scad"))).rejects.toThrow();
    expect(await listDesigns(config)).toEqual([
      expect.objectContaining({ name: "knob-v2", path: file, linked: true, version: 1 }),
    ]);
  });

  it("writes changes into the linked file and keeps its permissions", async () => {
    await chmod(file, 0o640);
    await linkDesign(config, { path: file, name: "knob" });
    const saved = await saveDesign(config, {
      name: "knob",
      source: "update",
      code: (c) => c.replace("d = 20", "d = 25"),
    });
    expect(saved.saved.version).toBe(2);
    expect(await readFile(file, "utf8")).toBe("d = 25;\ncylinder(d = d, h = 5);\n");
    // Windows has no Unix permission bits to keep.
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o640);
    expect((await readVersion(saved.paths, 1)).code).toContain("d = 20");
  });

  it("keeps changes made to the file elsewhere as their own version", async () => {
    await linkDesign(config, { path: file, name: "knob" });
    await writeFile(file, "d = 30;\ncylinder(d = d, h = 5);\n");
    const d = await readDesign(config, "knob");
    expect(d.external).toMatchObject({ version: 2, source: "external-edit" });
    expect(d.external?.changes?.assignments).toEqual([{ name: "d", from: "20", to: "30" }]);
  });

  it("returns the same design when the file is linked again, also through a symlink", async () => {
    await linkDesign(config, { path: file, name: "knob" });
    const alias = path.join(root, "alias.scad");
    await symlink(file, alias);
    const again = await linkDesign(config, { path: alias });
    expect(again.status).toBe("already_linked");
    expect(again.paths.slug).toBe("knob");
    expect((await listDesigns(config)).map((d) => d.name)).toEqual(["knob"]);
  });

  it("says when the file is gone, and connects the design to the new path", async () => {
    await linkDesign(config, { path: file, name: "knob" });
    const moved = path.join(root, "moved.scad");
    await rename(file, moved);
    await expect(readDesign(config, "knob")).rejects.toThrow(/file of design "knob" is gone.*link_file/);
    expect(await listDesigns(config)).toEqual([expect.objectContaining({ name: "knob", missing: true })]);

    const r = await linkDesign(config, { path: moved, name: "knob" });
    expect(r.status).toBe("relinked");
    expect(r.meta.version).toBe(1); // same code: no new version
    await writeFile(moved, "cube(1);\n");
    await rename(moved, path.join(root, "again.scad"));
    const r2 = await linkDesign(config, { path: path.join(root, "again.scad"), name: "knob" });
    expect(r2.saved).toMatchObject({ version: 2, source: "link" });
  });

  it("refuses what it must not write to", async () => {
    await writeFile(path.join(root, "notes.txt"), "x");
    await expect(linkDesign(config, { path: path.join(root, "notes.txt") })).rejects.toThrow(
      /not an OpenSCAD file/,
    );
    await expect(linkDesign(config, { path: ext })).rejects.toThrow(/not a file/);
    await expect(linkDesign(config, { path: "knob.scad" })).rejects.toThrow(/not an absolute path/);
    await expect(linkDesign(config, { path: path.join(root, "nope.scad") })).rejects.toThrow(
      /There is no file/,
    );
    await writeFile(path.join(root, "big.scad"), "x".repeat(1024 * 1024 + 1));
    await expect(linkDesign(config, { path: path.join(root, "big.scad") })).rejects.toThrow(/1 MB/);
    await writeFile(path.join(root, "empty.scad"), "\n");
    await expect(linkDesign(config, { path: path.join(root, "empty.scad") })).rejects.toThrow(/empty/);
    const own = await createDesign(config, { name: "part", code: "cube(1);" });
    await expect(linkDesign(config, { path: own.paths.scad })).rejects.toThrow(/design "part"/);
    expect((await listDesigns(config)).map((d) => d.name)).toEqual(["part"]);
  });

  it("does not take a name that is in use", async () => {
    await createDesign(config, { name: "knob", code: "cube(1);" });
    await expect(linkDesign(config, { path: file, name: "knob" })).rejects.toThrow(/already exists/);
    await linkDesign(config, { path: file, name: "other" });
    const second = path.join(root, "second.scad");
    await writeFile(second, "sphere(1);\n");
    await expect(linkDesign(config, { path: second, name: "other" })).rejects.toThrow(
      /taken by a design linked/,
    );
    await expect(createDesign(config, { name: "other", code: "cube(2);" })).rejects.toThrow(/already exists/);
    expect(await readFile(file, "utf8")).toContain("d = 20");
    expect((await listVersions((await readDesign(config, "other")).paths)).length).toBe(1);
  });
});

describe("finding .scad files", () => {
  it("lists files in sub-folders, newest first, without hidden folders and the workspace", async () => {
    await mkdir(path.join(root, "projects", ".git"), { recursive: true });
    await writeFile(path.join(root, "projects", ".git", "x.scad"), "cube(1);");
    await writeFile(path.join(root, "projects", "a.SCAD"), "cube(1);");
    await createDesign(config, { name: "part", code: "cube(1);" });
    const r = await findScadFiles(config, root);
    expect(r.files.map((f) => path.relative(root, f.path)).sort()).toEqual([
      path.join("projects", "a.SCAD"),
      path.join("projects", "knob", "Knob v2.scad"),
    ]);
    expect(r.skipped_workspace).toBe(true);
    await expect(findScadFiles(config, config.workspace)).rejects.toThrow(/workspace/);
    await expect(findScadFiles(config, path.join(root, "none"))).rejects.toThrow(/no folder/);
  });
});
