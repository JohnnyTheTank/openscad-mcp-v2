import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expandMesh } from "../../src/mesh/compact.js";
import { VIEWER_URI } from "../../src/tools/viewer.js";
import { type Connected, connect, fakeGui, type TestEnv, testEnv } from "../helpers.js";

const CODE = `// Bracket
// Width (mm)
width = 40; // [10:1:200]
// With a hole
hole = true;
// FAKE:size=40,20,10

module body() { cube([width, 20, 10]); }
body();
`;

let env: TestEnv;
let mcp: Connected;

async function open(apps: boolean) {
  mcp = await connect(env.config, fakeGui(), { apps });
  await mcp.call("create_design", { name: "part", code: CODE, preview: false });
}

beforeEach(async () => {
  env = await testEnv();
});
afterEach(async () => {
  await mcp.close();
  await env.cleanup();
});

describe("show_model in a client with MCP Apps", () => {
  beforeEach(() => open(true));

  it("links the viewer resource and lists the app-only mesh tool", async () => {
    const { tools } = await mcp.client.listTools();
    const show = tools.find((t) => t.name === "show_model")!;
    expect(show._meta).toMatchObject({ ui: { resourceUri: VIEWER_URI }, "ui/resourceUri": VIEWER_URI });
    expect(show.annotations?.readOnlyHint).toBe(true);
    const mesh = tools.find((t) => t.name === "viewer_mesh")!;
    expect(mesh._meta).toMatchObject({ ui: { visibility: ["app"] } });
  });

  it("serves the viewer as one self-contained MCP App page", async () => {
    const { resources } = await mcp.client.listResources();
    expect(resources.find((r) => r.uri === VIEWER_URI)?.mimeType).toBe("text/html;profile=mcp-app");
    const { contents } = await mcp.client.readResource({ uri: VIEWER_URI });
    const page = contents[0] as { mimeType: string; text: string };
    expect(page.mimeType).toBe("text/html;profile=mcp-app");
    expect(page.text).toMatch(/^<!doctype html>/i);
    // three.js and the App bridge are inlined: no script or stylesheet from another origin.
    expect(page.text).not.toMatch(/<script[^>]+src=|<link[^>]+href="https?:|import\s*\(?\s*["']https?:/);
    expect(page.text).not.toContain("__VIEWER_SCRIPT__");
    expect(page.text).toContain("viewer_mesh");
    expect(page.text.length).toBeGreaterThan(300_000);
  }, 30_000);

  it("returns the design and its parameters without an image", async () => {
    const r = await mcp.call("show_model", { name: "part" });
    expect(r.isError).toBe(false);
    expect(r.images).toHaveLength(0);
    expect(r.text).toContain('Design "part", version 1 is shown in the interactive 3D viewer.');
    expect(r.text).toContain("- width = 40 (number, 10 … 200)");
    expect(r.data).toMatchObject({
      name: "part",
      version: 1,
      viewer: VIEWER_URI,
      parameters: [
        { name: "width", min: 10, max: 200 },
        { name: "hole", type: "boolean" },
      ],
    });
  });

  it("viewer_mesh returns the rendered mesh, packed", async () => {
    const r = await mcp.call("viewer_mesh", { name: "part" });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Mesh of "part", version 1: 12 triangles, 40 × 20 × 10 mm/);
    const mesh = r.data!.mesh as Parameters<typeof expandMesh>[0];
    expect(mesh).toMatchObject({ triangles: 12, vertices: 8, indexType: "uint16" });
    const pts = expandMesh(mesh);
    const max = [0, 1, 2].map((a) => Math.max(...pts.filter((_, i) => i % 3 === a)));
    expect(max.map((v) => Math.round(v * 1000) / 1000)).toEqual([40, 20, 10]);
    expect((r.data!.parameters as { name: string }[]).map((p) => p.name)).toEqual(["width", "hole"]);
    // A full render into an STL, like analyze_design.
    const runs = (await env.calls()).map((c) => c.args.join(" "));
    expect(runs.some((a) => a.includes("--export-format binstl"))).toBe(true);
  });

  it("a slider change in the viewer is a set_parameters call; the mesh follows", async () => {
    const saved = await mcp.call("set_parameters", { name: "part", params: { width: 60 }, preview: false });
    expect(saved.data).toMatchObject({ version: 2 });
    const r = await mcp.call("viewer_mesh", { name: "part" });
    expect(r.data).toMatchObject({
      version: 2,
      parameters: [{ name: "width", initial: 60 }, { name: "hole" }],
    });
  });

  it("reports a design that does not render", async () => {
    await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "body();", new_string: "body(); // FAKE:syntax" }],
      preview: false,
    });
    const r = await mcp.call("viewer_mesh", { name: "part" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("could not be rendered");
    expect(r.text).toContain("syntax error");
  });
});

describe("the viewer after a save", () => {
  beforeEach(() => open(true));

  const SAVES = ["create_design", "update_design", "set_parameters", "restore_version"];

  it("opens with every tool that creates or changes a model", async () => {
    const { tools } = await mcp.client.listTools();
    for (const name of SAVES) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool._meta, name).toMatchObject({
        ui: { resourceUri: VIEWER_URI },
        "ui/resourceUri": VIEWER_URI,
      });
      // Callable by the model and by the viewer (a slider is a set_parameters call).
      expect((tool._meta?.ui as { visibility?: string[] } | undefined)?.visibility, name).toBeUndefined();
      expect(tool.annotations?.readOnlyHint, name).toBe(false);
    }
  });

  it("names the design and its version in results without images", async () => {
    const created = await mcp.call("create_design", { name: "other", code: CODE, preview: false });
    expect(created.data).toMatchObject({ name: "other", version: 1, ok: true });
    const updated = await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "width = 40;", new_string: "width = 50;" }],
      preview: false,
    });
    expect(updated.data).toMatchObject({ name: "part", version: 2 });
    const set = await mcp.call("set_parameters", { name: "part", params: { width: 70 }, preview: false });
    expect(set.data).toMatchObject({ name: "part", version: 3 });
    const restored = await mcp.call("restore_version", { name: "part", version: 1, preview: false });
    expect(restored.data).toMatchObject({ name: "part", version: 4 });
  });

  it("keeps the image for the model; with it, no structuredContent as before", async () => {
    const r = await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "width = 40;", new_string: "width = 50;" }],
    });
    expect(r.isError).toBe(false);
    expect(r.images).toHaveLength(1);
    expect(r.data).toBeUndefined();
  });

  it("marks a save whose code does not render, so the viewer loads no mesh", async () => {
    const r = await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "body();", new_string: "body(); // FAKE:syntax" }],
    });
    expect(r.images).toHaveLength(0);
    expect(r.data).toMatchObject({ name: "part", version: 2, ok: false });
  });
});

describe("viewer_mesh", () => {
  beforeEach(() => open(true));
  afterEach(() => vi.restoreAllMocks());

  const meshRuns = async () =>
    (await env.calls()).filter((c) => c.args.join(" ").includes("--export-format binstl")).length;

  it("logs every call and its outcome to stderr", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await mcp.call("viewer_mesh", { name: "part" });
    await mcp.call("viewer_mesh", { name: "missing" });
    const lines = log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("viewer_mesh"));
    expect(lines[0]).toMatch(/^\[openscad-mcp-v2\] viewer_mesh part v1: ok \(12 triangles\), \d+ ms$/);
    expect(lines[1]).toMatch(/^\[openscad-mcp-v2\] viewer_mesh missing v\?: err \(.+\), \d+ ms$/);
  });

  it("shares one render among viewers of the same version; `fresh` and a new version render again", async () => {
    const [a, b] = await Promise.all([
      mcp.call("viewer_mesh", { name: "part" }),
      mcp.call("viewer_mesh", { name: "part" }),
    ]);
    expect(a.data).toEqual(b.data);
    await mcp.call("viewer_mesh", { name: "part" });
    expect(await meshRuns()).toBe(1);
    await mcp.call("viewer_mesh", { name: "part", fresh: true });
    expect(await meshRuns()).toBe(2);
    await mcp.call("set_parameters", { name: "part", params: { width: 60 }, preview: false });
    const r = await mcp.call("viewer_mesh", { name: "part" });
    expect(r.data).toMatchObject({ version: 2 });
    expect(await meshRuns()).toBe(3);
  });

  it("does not keep a failed render", async () => {
    await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "body();", new_string: "body(); // FAKE:syntax" }],
      preview: false,
    });
    expect((await mcp.call("viewer_mesh", { name: "part" })).isError).toBe(true);
    expect((await mcp.call("viewer_mesh", { name: "part" })).isError).toBe(true);
    expect(await meshRuns()).toBe(2);
  });
});

describe("show_model in a client without MCP Apps", () => {
  beforeEach(() => open(false));

  it("still serves the viewer and its mesh: a host may render it without announcing MCP Apps", async () => {
    const mesh = (await mcp.client.listTools()).tools.find((t) => t.name === "viewer_mesh");
    expect(mesh?._meta).toMatchObject({ ui: { visibility: ["app"] } });
    const r = await mcp.call("viewer_mesh", { name: "part" });
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ name: "part", version: 1 });
  });

  it("returns an image of the model instead, without structuredContent", async () => {
    const r = await mcp.call("show_model", { name: "part" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("this client does not show MCP Apps, so here is an image of the model");
    expect(r.images).toHaveLength(1);
    expect(r.data).toBeUndefined();
  });
});
