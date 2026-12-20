import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Connected, connect, type TestEnv, testEnv } from "../helpers.js";

let env: TestEnv;
let mcp: Connected;

beforeEach(async () => {
  env = await testEnv();
  mcp = await connect(env.config);
});
afterEach(async () => {
  delete process.env.FAKE_OPENSCAD_LIBS;
  await mcp.close();
  await env.cleanup();
});

describe("render_views", () => {
  beforeEach(async () => {
    await mcp.call("create_design", { name: "part", code: "w = 2;\ncube([w, w, 10]);\n", preview: false });
  });

  it("renders the default views with a caption each and stores the files", async () => {
    const r = await mcp.call("render_views", { name: "part" });
    expect(r.isError).toBe(false);
    expect(r.images).toHaveLength(4);
    expect(r.text).toContain("4 of 4 views rendered (render");
    for (const caption of [
      "iso: from the front right",
      "front: looking along +Y",
      "top: looking down",
      "right: looking along −X",
    ]) {
      expect(r.text).toContain(caption);
    }
    await expect(stat(path.join(env.config.workspace, "part", "renders", "front.png"))).resolves.toBeTruthy();
    const cameras = (await env.calls()).flatMap((c) => c.args.filter((a) => a.startsWith("--camera=")));
    expect(cameras.sort()).toEqual(
      [
        "--camera=0,0,0,0,0,0,0",
        "--camera=0,0,0,55,0,25,0",
        "--camera=0,0,0,90,0,0,0",
        "--camera=0,0,0,90,0,90,0",
      ].sort(),
    );
  });

  it("renders top and bottom from the rendered mesh, shaded by height", async () => {
    const r = await mcp.call("render_views", { name: "part", views: ["top", "bottom"], params: { w: 3 } });
    expect(r.images).toHaveLength(2);
    expect(r.text).toContain(
      "top: looking down. +X is right, +Y is up. Shaded by height in 12 bands from z = 0 to 30 mm: lighter is higher, closer to the viewer; horizontal faces at different heights always differ in shade.",
    );
    expect(r.text).toContain("lighter is lower, closer to the viewer;");
    const calls = await env.calls();
    // One full render of the design with the overrides, then one scene per view.
    expect(calls.filter((c) => c.args.includes("binstl") && c.args.includes("w=3"))).toHaveLength(1);
    expect(calls.filter((c) => c.args.at(-1) === "top.scad" || c.args.at(-1) === "bottom.scad")).toHaveLength(
      2,
    );
    // A preview stays a direct view of the design.
    await mcp.call("render_views", { name: "part", views: ["top"], mode: "preview" });
    expect((await env.calls()).at(-1)!.args.at(-1)).toBe("part.scad");
  });

  it("does a quick preview on request and passes typed parameter overrides", async () => {
    const r = await mcp.call("render_views", {
      name: "part",
      views: ["bottom"],
      mode: "preview",
      params: { w: 5, label: 'a"b', flags: [1, 2] },
    });
    expect(r.images).toHaveLength(1);
    expect(r.text).toContain("Parameter overrides for this render only: w, label, flags.");
    const args = (await env.calls()).at(-1)!.args;
    expect(args).not.toContain("--render=true");
    expect(args).toContain("--camera=0,0,0,180,0,0,0");
    expect(args.join(" ")).toContain('-D w=5 -D label="a\\"b" -D flags=[1, 2]');
    expect(args.at(-1)).toBe("part.scad");
    await expect(
      stat(path.join(env.config.workspace, "part", "renders", "bottom-preview.png")),
    ).resolves.toBeTruthy();
  });

  it("refuses overrides that are not plain variable names", async () => {
    const r = await mcp.call("render_views", { name: "part", params: { "w=1;cube(99);x": 2 } });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("not a valid OpenSCAD variable name");
  });

  it("returns the errors and no image when the model is broken", async () => {
    await mcp.call("update_design", { name: "part", code: "cube(1); // FAKE:assert\n", preview: false });
    const r = await mcp.call("render_views", { name: "part", views: ["iso", "top"] });
    expect(r.images).toHaveLength(0);
    expect(r.text).toContain("0 of 2 views rendered");
    expect(r.text).toContain("OpenSCAD: FAILED");
    expect(r.data).toMatchObject({ ok: false, views: [] });
  });

  it("reports an empty model", async () => {
    await mcp.call("update_design", { name: "part", code: "x = 1; // FAKE:empty\n", preview: false });
    const r = await mcp.call("render_views", { name: "part", views: ["iso"] });
    expect(r.text).toContain("Current top level object is empty.");
  });

  it("cuts the model open: full render to a mesh, then the mesh against a coloured half-space", async () => {
    const r = await mcp.call("render_views", {
      name: "part",
      section: { axis: "y", at: 5 },
      params: { w: 4 },
    });
    expect(r.isError).toBe(false);
    expect(r.images).toHaveLength(2);
    expect(r.text).toContain(
      "Cut open at y = 5 mm: the part with y < 5 is removed; the cut faces are orange.",
    );
    expect(r.text).toContain("front: looking along +Y");
    expect(r.data).toBeUndefined(); // results with images carry no structuredContent
    const calls = await env.calls();
    const build = calls.at(-3)!;
    expect(build.args).toContain("binstl");
    expect(build.args.join(" ")).toContain("-D w=4");
    expect(build.args.at(-1)).toBe("part.scad");
    const images = calls.slice(-2);
    for (const c of images) {
      expect(c.args.at(-1)).toBe("section.scad");
      expect(c.args).toContain("--render=true");
      expect(c.args.join(" ")).not.toContain("-D w=4");
    }
    expect(images.map((c) => c.args.find((a) => a.startsWith("--camera="))).sort()).toEqual(
      ["--camera=0,0,0,55,0,25,0", "--camera=0,0,0,90,0,0,0"].sort(),
    );
    await expect(
      stat(path.join(env.config.workspace, "part", "renders", "section-y-front.png")),
    ).resolves.toBeTruthy();
  });

  it("says when the cutting plane misses the model or cuts nothing off", async () => {
    // The fake model spans 0 … 20 in Y.
    const miss = await mcp.call("render_views", { name: "part", section: { axis: "y", at: 25 } });
    expect(miss.text).toContain(
      "The cutting plane y = 25 mm leaves nothing of the model (the model spans y = 0 … 20 mm).",
    );
    expect(miss.images).toHaveLength(0);
    const whole = await mcp.call("render_views", {
      name: "part",
      section: { axis: "z", at: 40 },
      views: ["top"],
    });
    expect(whole.text).toContain(
      "The plane z = 40 mm does not cut the model (the model spans z = 0 … 30 mm): nothing was removed.",
    );
    expect(whole.images).toHaveLength(1);
    const preview = await mcp.call("render_views", { name: "part", section: { axis: "x" }, mode: "preview" });
    expect(preview.isError).toBe(true);
    expect(preview.text).toContain("A section is cut from the rendered geometry");
  });

  it("sets warnings from library files apart", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: "cube(1); // FAKE:libwarn\n// FAKE:warn\n",
      preview: false,
    });
    const r = await mcp.call("validate_design", { name: "part" });
    expect(r.text).toContain("OpenSCAD: OK (0 errors, 1 warning).");
    expect(r.text).toContain(
      "Not counted: 1 warning from inside library files (NopSCADlib/vitamins/7_segment.scad)",
    );
    expect(r.data).toMatchObject({ ok: true, library_warnings: 1 });
    expect(r.data?.warnings).toHaveLength(1);
  });
});

describe("guidelines", () => {
  it("returns the printing guidelines and the installed libraries by default", async () => {
    const libs = path.join(env.dir, "libraries");
    await mkdir(path.join(libs, "BOSL2"), { recursive: true });
    await writeFile(path.join(libs, "BOSL2", "std.scad"), "");
    await mkdir(path.join(libs, "my-own-lib"));
    process.env.FAKE_OPENSCAD_LIBS = libs;

    const r = await mcp.call("get_guidelines");
    expect(r.text).toContain("# Designing 3D-printable parts with OpenSCAD");
    expect(r.text).toContain("Front is −Y");
    expect(r.text).toContain("| M4 | 4.5 | 8.0 |");
    expect(r.text).toContain("# Installed OpenSCAD libraries");
    expect(r.text).toContain("- BOSL2: `include <BOSL2/std.scad>`");
    expect(r.text).toContain("- my-own-lib");
    expect(r.text).toContain('screw_hole("M4"');
    expect(r.text).not.toContain("## NopSCADlib");
    expect(r.text).toContain('topic "openscad-reference"');

    const check = await mcp.call("check_setup");
    expect(check.text).toContain("Libraries: BOSL2 (include <BOSL2/std.scad>); my-own-lib.");
  });

  it("returns one topic on request", async () => {
    const r = await mcp.call("get_guidelines", { topic: "openscad-reference" });
    expect(r.text).toContain("# OpenSCAD in short");
    expect(r.text).toContain("module countersunk_hole(d, head_d, depth)");
    expect(r.text).not.toContain("# Designing 3D-printable parts");
  });

  it("says so when no library is installed", async () => {
    const r = await mcp.call("get_guidelines", { topic: "libraries" });
    expect(r.text).toContain("No libraries are installed.");
  });

  it("offers the same texts as resources, plus every design", async () => {
    await mcp.call("create_design", {
      name: "part",
      code: "cube(1);",
      description: "A cube",
      preview: false,
    });
    const { resources } = await mcp.client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(
      expect.arrayContaining([
        "openscad://guidelines/3d-printing",
        "openscad://guidelines/openscad-reference",
        "openscad://guidelines/libraries",
        "openscad://design/part",
      ]),
    );
    const guide = await mcp.client.readResource({ uri: "openscad://guidelines/3d-printing" });
    expect((guide.contents[0] as { text: string }).text).toContain("## Rules for FDM printing");
    const design = await mcp.client.readResource({ uri: "openscad://design/part" });
    expect((design.contents[0] as { text: string }).text).toBe("cube(1);");
    await expect(mcp.client.readResource({ uri: "openscad://design/nope" })).rejects.toThrow(
      /no design "nope"/,
    );
  });

  it("has prompts for a new design and for changes", async () => {
    const { prompts } = await mcp.client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(["new_design", "refine_design"]);
    const p = await mcp.client.getPrompt({
      name: "new_design",
      arguments: { description: "wall holder for a 28 mm broom handle", name: "broom-holder" },
    });
    const text = (p.messages[0]!.content as { text: string }).text;
    expect(text).toContain("wall holder for a 28 mm broom handle");
    expect(text).toContain('Name the design "broom-holder".');
    expect(text).toContain("get_guidelines");
  });
});

describe("image mode", () => {
  it("renders the real geometry by default when OpenSCAD has Manifold", async () => {
    const r = await mcp.call("create_design", { name: "part", code: "cube(1);" });
    expect(r.text).toContain("rendered geometry");
    expect((await env.calls()).at(-1)!.args).toContain("--render=true");
  });

  it("falls back to the quick preview when the full render takes too long", async () => {
    await mcp.close();
    await env.cleanup();
    // Long enough for the validation and the fallback run on a busy machine.
    env = await testEnv({ OPENSCAD_MCP_PREVIEW_TIMEOUT_MS: "2500" });
    mcp = await connect(env.config);
    const r = await mcp.call("create_design", { name: "heavy", code: "cube(1); // FAKE:slowrender\n" });
    expect(r.images).toHaveLength(1);
    expect(r.text).toContain("quick preview");
    expect(r.text).toContain("it can show holes or missing faces that are not in the model");
  });

  it("uses the quick preview on builds without Manifold", async () => {
    process.env.FAKE_OPENSCAD_NO_MANIFOLD = "1";
    try {
      const r = await mcp.call("create_design", { name: "old", code: "cube(1);" });
      expect(r.text).toContain("quick preview");
      expect((await env.calls()).at(-1)!.args).not.toContain("--render=true");
      const views = await mcp.call("render_views", { name: "old", views: ["top"] });
      expect(views.text).toContain("(preview");
    } finally {
      delete process.env.FAKE_OPENSCAD_NO_MANIFOLD;
    }
  });
});

describe("open_in_openscad", () => {
  it("starts OpenSCAD with the design's file once and reports the automatic reload", async () => {
    await mcp.call("create_design", { name: "part", code: "cube(1);", preview: false });
    const file = path.join(env.config.workspace, "part", "part.scad");
    const r = await mcp.call("open_in_openscad", { name: "part" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Opened "part" in OpenSCAD (OpenSCAD was started)');
    expect(r.text).toContain('Switched on "Design → Automatic Reload and Preview"');
    expect(r.data).toMatchObject({ status: "opened", auto_reload: "on", path: file });
    expect(mcp.gui.spawned).toEqual([[env.config.openscadPath, file]]);

    const again = await mcp.call("open_in_openscad", { name: "part" });
    expect(again.text).toContain("is already open in OpenSCAD");
    expect(mcp.gui.spawned).toHaveLength(1);

    const forced = await mcp.call("open_in_openscad", { name: "part", reopen: true });
    expect(forced.data?.status).toBe("opened");
    expect(mcp.gui.spawned).toHaveLength(2);

    // The record of opened files lives in the workspace, outside every design.
    expect(
      Object.keys(
        JSON.parse(mcp.gui.files.get(path.join(env.config.workspace, ".openscad-mcp", "gui.json"))!).opened,
      ),
    ).toEqual([file]);
    expect((await mcp.call("list_designs")).data?.designs).toHaveLength(1);
    expect((await mcp.call("check_setup")).text).toContain("OpenSCAD window: automatic reload is on");
  });

  it("returns an error with a fix hint when OpenSCAD cannot be started", async () => {
    await mcp.call("create_design", { name: "part", code: "cube(1);", preview: false });
    mcp.gui.system.spawnDetached = async () => undefined;
    const r = await mcp.call("open_in_openscad", { name: "part" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Could not open "part" in OpenSCAD: Could not start');
    expect(r.text).toContain("check_setup");
    expect(r.text).toContain(path.join(env.config.workspace, "part", "part.scad"));
    const { tools } = await mcp.client.listTools();
    expect(tools.find((t) => t.name === "open_in_openscad")?.annotations?.idempotentHint).toBe(false);
  });

  it("fails for a design that does not exist", async () => {
    const r = await mcp.call("open_in_openscad", { name: "nope" });
    expect(r.isError).toBe(true);
    expect(mcp.gui.spawned).toHaveLength(0);
  });
});
