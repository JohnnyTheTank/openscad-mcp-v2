import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Connected, connect, type TestEnv, testEnv } from "../helpers.js";

let env: TestEnv;
let mcp: Connected;

// The fake OpenSCAD draws a box as wide as `w`, and its assert fails when `wall` is above 4.
const CODE = `// Width (mm)
w = 20; // [10:40]
// Wall (mm)
wall = 2; // [1:5]
// Not used by the geometry
unused = 2.5;
// Teeth
teeth = 12;
// FAKE:size=20,20,10
// FAKE:widthfrom=w
// FAKE:failabove=wall=4
cube(10);
`;

beforeEach(async () => {
  env = await testEnv();
  mcp = await connect(env.config);
  await mcp.call("create_design", { name: "bracket", code: CODE, preview: false });
});
afterEach(async () => {
  await mcp.close();
  await env.cleanup();
});

describe("check_parameters", () => {
  it("tries range ends or ±10 %, and reports failed asserts and parameters without effect", async () => {
    const r = await mcp.call("check_parameters", { name: "bracket" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Design "bracket", version 1: 4 number parameters tried, 9 full renders');
    expect(r.text).toContain("As it is: 20 × 20 × 10 mm, thinnest wall about 10 mm.");
    expect(r.text).toContain(
      `- wall = 5 (range: 1 and 5; now 2): Assertion '(wall >= 1.2)' failed: "wall too thin" (line 3).`,
    );
    expect(r.text).toContain("- unused (±10 %: 2.25 and 2.75; now 2.5): no effect");
    // Whole numbers move by at least 1.
    expect(r.text).toContain("- teeth (±10 %: 11 and 13; now 12): no effect");
    expect(r.text).toContain("- w (range: 10 and 40; now 20): 10 → 10 × 20 × 10 mm, 40 → 40 × 20 × 10 mm");
    // A value that fails is not "no effect".
    expect(r.text).not.toContain("- wall (range: 1 and 5; now 2): no effect");
    const params = r.data!.parameters as { name: string; no_effect: boolean; values: { ok: boolean }[] }[];
    expect(params.find((p) => p.name === "unused")!.no_effect).toBe(true);
    expect(params.find((p) => p.name === "wall")!.values.map((v) => v.ok)).toEqual([true, false]);
    expect(r.data!.findings).toBe(3);
  });

  it("sees a feature that moves symmetrically: same volume, box, facet count and centre of mass", async () => {
    const code = `// Hole spacing (mm)
pitch = 10; // [6:14]
// Not used by the geometry
unused = 3; // [1:9]
// FAKE:size=20,20,10
// FAKE:holesfrom=pitch
cube(10);
`;
    await mcp.call("create_design", { name: "plate", code, preview: false });
    const r = await mcp.call("check_parameters", { name: "plate" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("- pitch (range: 6 and 14; now 10): 6 → 20 × 20 × 10 mm, 14 → 20 × 20 × 10 mm");
    expect(r.text).toContain("- unused (range: 1 and 9; now 3): no effect");
    const params = r.data!.parameters as { no_effect: boolean; values: { same_as_current: boolean }[] }[];
    expect(params.map((p) => p.no_effect)).toEqual([false, true]);
    expect(params.map((p) => p.values.map((v) => v.same_as_current))).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it("reports walls thinner than min_wall, and takes the parameters to try from `names`", async () => {
    await mcp.call("create_design", {
      name: "narrow",
      code: CODE.replace("// [10:40]", "// [4:40]"),
      preview: false,
    });
    const r = await mcp.call("check_parameters", { name: "narrow", names: ["w"], min_wall: 5 });
    expect(r.text).toContain("1 number parameter tried, 3 full renders");
    expect(r.text).toContain("As it is: 20 × 20 × 10 mm, thinnest wall about 10 mm.");
    expect(r.text).toMatch(
      /- w = 4 \(range: 4 and 40; now 20\): thinnest wall about 4 mm at \(.*\), \d+ % of the surface on walls under 5 mm\./,
    );
    expect(r.data!.min_wall_mm).toBe(5);
  });

  it("refuses names that are no number parameter", async () => {
    const r = await mcp.call("check_parameters", { name: "bracket", names: ["nope"] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain(
      '"nope" is not a parameter of the design. Its number parameters: w, wall, unused, teeth.',
    );
  });
});

describe("analyze_design orientations", () => {
  it("compares the six sides on the bed from one render", async () => {
    const r = await mcp.call("analyze_design", { name: "bracket", orientations: true });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Print orientations (the rendered mesh turned so each side lies on the bed");
    expect(r.text).toContain(
      "- left (−X side) on the bed, rotate([0, -90, 0]): overhangs 0 mm² in 0 regions, bed contact 200 mm², 10 × 20 × 20 mm",
    );
    expect(r.text).toContain("The orientation as written has the least overhang, or within 10 % of it.");
    expect(r.data!.best_orientation).toBe("as-written");
    expect(r.data!.orientations).toHaveLength(6);
  });

  it("is not combined with variants", async () => {
    const r = await mcp.call("analyze_design", {
      name: "bracket",
      orientations: true,
      variants: [{ label: "a", params: { w: 30 } }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("`orientations` applies to a single analysis");
  });
});
