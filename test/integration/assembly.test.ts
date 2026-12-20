import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Connected, connect, type TestEnv, testEnv } from "../helpers.js";

let env: TestEnv;
let mcp: Connected;

// The fake OpenSCAD draws each part value as the box its marker names and intersects imported boxes.
const CODE = `// Which part to draw
part = "all"; // [all, box, lid, asm_box, asm_lid, asm_pin, asm_far, ref_desk]
// FAKE:box:asm_box=0,0,0,40,30,20
// FAKE:box:asm_lid=0,0,19,40,30,22
// FAKE:box:asm_pin=40,0,0,45,5,5
// FAKE:box:asm_far=44.4,11,1,50,20,10
// FAKE:box:ref_desk=-50,-50,-10,100,100,0
cube(10);
`;

beforeEach(async () => {
  env = await testEnv();
  mcp = await connect(env.config);
  await mcp.call("create_design", { name: "kit", code: CODE, preview: false });
});
afterEach(async () => {
  await mcp.close();
  await env.cleanup();
});

describe("check_assembly", () => {
  it("finds overlap, contact and gaps between every asm_ pair and against every ref_ object", async () => {
    const r = await mcp.call("check_assembly", { name: "kit" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(
      'Assembly of "kit", version 1: 5 values (asm_box, asm_lid, asm_pin, asm_far, ref_desk)',
    );
    expect(r.text).toContain(
      "- asm_box × asm_lid: OVERLAP, 1200 mm³ (1200 mm³ at X 0 … 40, Y 0 … 30, Z 19 … 20)",
    );
    expect(r.text).toContain("- asm_box × asm_pin: touching, 25 mm² of contact at X 40, Y 0 … 5, Z 0 … 5");
    expect(r.text).toContain("- asm_pin × asm_far: apart, more than 5 mm.");
    expect(r.text).toContain("- asm_box × asm_far: apart, nearest 4.4 mm");
    expect(r.text).toContain("- asm_far × ref_desk: clear of it, nearest 1 mm");
    expect(r.text).toContain(
      "- asm_box × ref_desk: touching, 1200 mm² of contact at X 0 … 40, Y 0 … 30, Z 0",
    );
    expect(r.text).toContain("- asm_lid × ref_desk: clear of it, more than 5 mm.");
    // asm parts in their position of use are not judged by the bed.
    expect(r.text).not.toContain("above the bed");
    expect(r.data!.ok).toBe(false);
    const pairs = r.data!.pairs as { a: string; b: string; result: string; gap_mm?: number | null }[];
    // ref_ objects are never paired with each other, and come second.
    expect(pairs).toHaveLength((4 * 3) / 2 + 4);
    expect(pairs.every((p) => !p.a.startsWith("ref_"))).toBe(true);
    expect(pairs.find((p) => p.a === "asm_lid" && p.b === "asm_far")).toMatchObject({ result: "apart" });
  });

  it("measures a gap below 5 mm", async () => {
    const r = await mcp.call("check_assembly", { name: "kit", parts: ["asm_box", "asm_far"] });
    expect(r.text).toContain("- asm_box × asm_far: apart, nearest 4.4 mm (from X 40,");
    const pair = (r.data!.pairs as { gap_mm: number }[])[0]!;
    expect(pair.gap_mm).toBeCloseTo(4.4, 3);
  });

  it("checks poses with their own overrides, and refuses `part` in them", async () => {
    const r = await mcp.call("check_assembly", {
      name: "kit",
      parts: ["asm_box", "asm_lid"],
      variants: [
        { label: "closed", params: { angle: 0 } },
        { label: "open", params: { angle: 90 } },
      ],
    });
    expect(r.text).toContain('Pose "closed" (angle = 0):');
    expect(r.text).toContain('Pose "open" (angle = 90):');
    expect((r.data!.poses as unknown[]).length).toBe(2);
    const calls = await env.calls();
    expect(calls.some((c) => c.args.includes("angle=90") && c.args.includes('part="asm_lid"'))).toBe(true);
    const bad = await mcp.call("check_assembly", { name: "kit", params: { part: "asm_box" } });
    expect(bad.isError).toBe(true);
  });

  it("says how to add asm_ values when there are none", async () => {
    await mcp.call("update_design", {
      name: "kit",
      code: 'part = "all"; // [all, box, lid]\ncube(10);\n',
      preview: false,
    });
    const r = await mcp.call("check_assembly", { name: "kit" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("has no asm_ value");
    expect(r.text).toContain("`asm_<name>` draws that part alone in its position of use");
    const unknown = await mcp.call("check_assembly", { name: "kit", parts: ["asm_nope"] });
    expect(unknown.text).toContain('"asm_nope" is not a value of the `part` parameter');
  });

  it("reports a part value that draws nothing", async () => {
    await mcp.call("update_design", {
      name: "kit",
      code: `${CODE}// FAKE:nopart=asm_lid\n`,
      preview: false,
    });
    const r = await mcp.call("check_assembly", { name: "kit", parts: ["asm_box", "asm_lid"] });
    expect(r.text).toContain('- asm_lid: draws nothing. Draw that part when `part` is "asm_lid"');
    expect(r.data!.ok).toBe(false);
  });
});

describe("render_views with assembly", () => {
  it("renders every asm_ and ref_ value into one scene in named colours", async () => {
    const r = await mcp.call("render_views", { name: "kit", assembly: true, views: ["iso"] });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(
      "Colours: asm_box blue, asm_lid orange, asm_pin green, asm_far red, ref_desk grey.",
    );
    expect(r.images).toHaveLength(1);
    expect(r.text).toContain(
      "iso: from the front right, above. +X runs to the lower right, +Y to the upper right, +Z up. Colours: asm_box blue",
    );
    const calls = await env.calls();
    const scene = calls.find((c) => c.args.includes("scene.scad"));
    // Rendered into a scratch file next to renders/assembly-iso.png, then moved there.
    expect(scene?.args.some((a: string) => /\.assembly-iso\.png\.[0-9a-f]+\.png$/.test(a))).toBe(true);
    expect(r.text).toMatch(/renders[\\/]assembly-iso\.png/);
  });

  it("cuts the assembly open and refuses preview mode", async () => {
    const r = await mcp.call("render_views", { name: "kit", assembly: true, section: { axis: "y", at: 10 } });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("the cut faces are a lighter shade of each part's colour");
    const preview = await mcp.call("render_views", { name: "kit", assembly: true, mode: "preview" });
    expect(preview.isError).toBe(true);
    expect(preview.text).toContain("An assembly is drawn from rendered meshes");
  });
});
