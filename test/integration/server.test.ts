import { readFile, writeFile } from "node:fs/promises";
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
  await mcp.close();
  await env.cleanup();
});

describe("tool list", () => {
  it("describes every tool with a title and all four annotations", async () => {
    const { tools } = await mcp.client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "check_setup",
        "list_designs",
        "create_design",
        "update_design",
        "get_design",
        "validate_design",
      ]),
    );
    for (const t of tools) {
      expect(t.description, t.name).toMatch(/^OpenSCAD: /);
      expect(t.title, t.name).toBeTruthy();
      expect(Object.keys(t.annotations ?? {}).sort(), t.name).toEqual(
        expect.arrayContaining(["destructiveHint", "idempotentHint", "openWorldHint", "readOnlyHint"]),
      );
    }
  });
});

describe("check_setup", () => {
  it("reports OpenSCAD, workspace and printers", async () => {
    const r = await mcp.call("check_setup");
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Setup is complete.");
    expect(r.text).toContain("OpenSCAD 2099.01.01");
    expect(r.text).toContain(
      "Bambu Lab A1 [a1] 256 × 256 × 256 mm; Bambu Lab A1 mini [a1mini] 180 × 180 × 180 mm",
    );
    expect(r.data).toMatchObject({ ok: true, workspace: { path: env.config.workspace, designs: 0 } });
  });

  it("says how to fix a wrong OPENSCAD_PATH", async () => {
    await mcp.close();
    await env.cleanup();
    env = await testEnv({ OPENSCAD_PATH: "/nonexistent/openscad" });
    mcp = await connect(env.config);
    const r = await mcp.call("check_setup");
    expect(r.data?.ok).toBe(false);
    expect(r.text).toContain('OPENSCAD_PATH points to "/nonexistent/openscad"');
  });
});

describe("create_design", () => {
  it("saves, validates and attaches a preview", async () => {
    const r = await mcp.call("create_design", { name: "Broom Holder", code: "cube([10,20,30]);\n" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Created design "broom-holder" (version 1, 1 lines)');
    expect(r.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    expect(r.text).toContain("Image attached (isometric from the front right, rendered geometry");
    expect(r.images).toHaveLength(1);
    expect(r.images[0]?.mimeType).toBe("image/png");
    expect(Buffer.from(r.images[0]!.data!, "base64").subarray(1, 4).toString()).toBe("PNG");

    // OpenSCAD runs in the design's folder with the bare file name, and arguments are separate.
    const calls = await env.calls();
    expect(calls[0]).toMatchObject({
      args: ["-o", "-", "--export-format", "echo", "broom-holder.scad"],
      cwd: expect.stringMatching(/ws\/broom-holder$/),
    });
    const render = calls.find((c) => c.args.some((a) => a.startsWith("--camera=")));
    expect(render?.args.at(-1)).toBe("broom-holder.scad");
    expect(render?.args).toContain("--camera=0,0,0,55,0,25,0");
  });

  it("attaches the sides asked for in `views`, each with its caption", async () => {
    const r = await mcp.call("create_design", {
      name: "plate",
      code: "cube([10,20,30]);\n",
      views: ["iso", "bottom", "iso"],
    });
    expect(r.images).toHaveLength(2);
    expect(r.text).toContain("Images attached (iso, bottom; rendered geometry");
    expect(r.text).toContain("bottom: looking up at the underside.");
    const cameras = (await env.calls()).flatMap((c) => c.args.filter((a) => a.startsWith("--camera=")));
    expect(cameras.sort()).toEqual(["--camera=0,0,0,180,0,0,0", "--camera=0,0,0,55,0,25,0"]);

    const set = await mcp.call("set_parameters", { name: "plate", params: {}, views: ["top"] });
    expect(set.isError).toBe(false);
    const bad = await mcp.call("update_design", { name: "plate", code: "cube(1);\n", views: ["underneath"] });
    expect(bad.isError).toBe(true);
  });

  it("returns errors with source lines and no preview; the code is saved anyway", async () => {
    const code = "wall = 0.5;\nx = ;\n// FAKE:syntax\n";
    const r = await mcp.call("create_design", { name: "broken", code });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("OpenSCAD: FAILED (1 error, 0 warnings).");
    expect(r.text).toContain("broken.scad:2: Parser error: syntax error");
    expect(r.text).toContain("> 2 | x = ;");
    expect(r.images).toHaveLength(0);
    expect(r.data).toMatchObject({ ok: false, version: 1, validated: true });
    expect(await readFile(path.join(env.config.workspace, "broken", "broken.scad"), "utf8")).toBe(code);
  });

  it("treats a failed assert as an error although OpenSCAD exits with 0", async () => {
    const r = await mcp.call("create_design", {
      name: "thin",
      code: "wall = 0.5;\n\nassert(wall >= 1.2); // FAKE:assert\n",
    });
    expect(r.text).toContain("OpenSCAD: FAILED");
    expect(r.text).toContain('"wall too thin"');
    expect(r.text).toContain("trace: called by 'assert'");
    expect(r.images).toHaveLength(0);
  });

  it("treats an unknown module as an error", async () => {
    const r = await mcp.call("create_design", { name: "missing", code: "nope(); // FAKE:unknown\n" });
    expect(r.text).toContain("OpenSCAD: FAILED (1 error");
    expect(r.text).toContain("Ignoring unknown module 'nope'");
  });

  it("keeps the preview out when asked", async () => {
    const r = await mcp.call("create_design", { name: "quiet", code: "cube(1);", preview: false });
    expect(r.images).toHaveLength(0);
    expect(r.data).toMatchObject({ ok: true, name: "quiet", version: 1 });
    expect((await env.calls()).map((c) => c.args[0])).toEqual(["-o"]);
  });

  it("refuses a taken name and unusable names", async () => {
    await mcp.call("create_design", { name: "part", code: "cube(1);" });
    const again = await mcp.call("create_design", { name: "Part", code: "cube(2);" });
    expect(again.isError).toBe(true);
    expect(again.text).toContain("already exists");
    const bad = await mcp.call("create_design", { name: "../..", code: "cube(2);" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("not usable as a design name");
  });

  it("cannot be talked out of the workspace by a name", async () => {
    const r = await mcp.call("create_design", {
      name: "../../outside/evil",
      code: "cube(1);",
      preview: false,
    });
    expect(r.data?.path).toBe(path.join(env.config.workspace, "outside-evil", "outside-evil.scad"));
  });

  it("stops a hanging OpenSCAD after the timeout", async () => {
    await mcp.close();
    await env.cleanup();
    env = await testEnv({ OPENSCAD_MCP_PREVIEW_TIMEOUT_MS: "300" });
    mcp = await connect(env.config);
    const r = await mcp.call("create_design", { name: "slow", code: "cube(1); // FAKE:hang\n" });
    expect(r.text).toContain("did not finish within");
    expect(r.data).toMatchObject({ ok: false, failure: "timeout" });
  });
});

describe("update_design", () => {
  beforeEach(async () => {
    await mcp.call("create_design", { name: "part", code: "w = 2;\ncube([w, w, 10]);\n", preview: false });
  });

  it("applies targeted edits as a new version", async () => {
    const r = await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "w = 2;", new_string: "w = 4;" }],
      note: "wider",
    });
    expect(r.text).toContain('Saved "part" as version 2 (2 lines, 1 edit).');
    expect(r.images).toHaveLength(1);
    const got = await mcp.call("get_design", { name: "part" });
    expect(got.data?.code).toBe("w = 4;\ncube([w, w, 10]);\n");
    const old = await mcp.call("get_design", { name: "part", version: 1 });
    expect(old.data?.code).toBe("w = 2;\ncube([w, w, 10]);\n");
    expect(old.text).toContain("version 1 of 2");
  });

  it("replaces the whole code", async () => {
    const r = await mcp.call("update_design", { name: "part", code: "sphere(5);", preview: false });
    expect(r.data).toMatchObject({ version: 2, ok: true });
  });

  it("explains an edit that does not match and saves nothing", async () => {
    const r = await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "w = 3;", new_string: "w = 4;" }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("old_string was not found");
    expect((await mcp.call("get_design", { name: "part" })).data?.version).toBe(1);
  });

  it("needs exactly one of edits and code", async () => {
    expect((await mcp.call("update_design", { name: "part" })).text).toContain("either `edits` or `code`");
    const both = await mcp.call("update_design", {
      name: "part",
      code: "cube(1);",
      edits: [{ old_string: "a", new_string: "b" }],
    });
    expect(both.isError).toBe(true);
  });

  it("keeps manual edits as a version and says so", async () => {
    const file = path.join(env.config.workspace, "part", "part.scad");
    await writeFile(file, "w = 2;\ncube([w, w, 10]);\n// by hand\n");
    const r = await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "w = 2;", new_string: "w = 5;" }],
      preview: false,
    });
    expect(r.text).toContain("kept as version 2");
    expect(r.data).toMatchObject({ version: 3, external_edit_version: 2 });
    expect(await readFile(file, "utf8")).toBe("w = 5;\ncube([w, w, 10]);\n// by hand\n");
  });

  it("names the known designs when the name is wrong", async () => {
    const r = await mcp.call("update_design", { name: "prat", code: "cube(1);" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('no design "prat"');
    expect(r.text).toContain("part");
  });
});

describe("list_designs and validate_design", () => {
  it("lists designs, most recent first", async () => {
    expect((await mcp.call("list_designs")).text).toContain("No designs yet");
    await mcp.call("create_design", { name: "one", code: "cube(1);", description: "first", preview: false });
    await new Promise((r) => setTimeout(r, 20));
    await mcp.call("create_design", { name: "two", code: "cube(2);", preview: false });
    const r = await mcp.call("list_designs");
    expect((r.data!.designs as { name: string }[]).map((d) => d.name)).toEqual(["two", "one"]);
    expect(r.text).toContain("- one (v1");
    expect(r.text).toContain(": first");
  });

  it("validates what is on disk, including manual changes", async () => {
    await mcp.call("create_design", { name: "part", code: "cube(1);", preview: false });
    await writeFile(path.join(env.config.workspace, "part", "part.scad"), "cube(1);\n// FAKE:warn\n");
    const r = await mcp.call("validate_design", { name: "part" });
    expect(r.text).toContain("OpenSCAD: OK (0 errors, 1 warning).");
    expect(r.text).toContain("kept as version 2");
    expect(r.data).toMatchObject({ ok: true, version: 2, echo: ['"fake", 1'] });
  });
});
