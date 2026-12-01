import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Connected, connect, type TestEnv, testEnv } from "../helpers.js";

let env: TestEnv;
let mcp: Connected;

// The fake OpenSCAD exports a box of this size from the origin.
const CODE = `// Block
width = 40;
// FAKE:size=40,20,10
cube([width, 20, 10]);
`;

beforeEach(async () => {
  env = await testEnv();
  mcp = await connect(env.config);
  await mcp.call("create_design", { name: "block", code: CODE, description: "A block", preview: false });
});
afterEach(async () => {
  await mcp.close();
  await env.cleanup();
});

describe("measure_design", () => {
  it("measures lines and points in the rendered mesh", async () => {
    const r = await mcp.call("measure_design", {
      name: "block",
      lines: [
        { through: [0, 10, 5], axis: "x", label: "length" },
        { through: [0, 50, 5], axis: "x" },
      ],
      points: [{ at: [20, 10, 5], label: "centre" }, { at: [20, 10, 12] }, { at: [20, 10, 10] }],
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Design "block", version 1 (full render,');
    expect(r.text).toContain("Model extent: X 0 … 40, Y 0 … 20, Z 0 … 10 mm.");
    expect(r.text).toContain('- "length" along X through (0, 10, 5): solid 40 (0 … 40)');
    expect(r.text).toContain("- along X through (0, 50, 5): misses the model");
    expect(r.text).toContain('- "centre" (20, 10, 5): solid');
    expect(r.text).toContain("- (20, 10, 12): empty");
    expect(r.text).toContain("- (20, 10, 10): on a surface");
    const lines = r.data!.lines as { segments: { kind: string; length: number }[] }[];
    expect(lines[0]!.segments).toEqual([{ kind: "solid", from: 0, to: 40, length: 40 }]);
    expect(lines[1]!.segments).toEqual([]);
    expect((r.data!.points as { state: string }[]).map((p) => p.state)).toEqual([
      "solid",
      "empty",
      "surface",
    ]);
  });

  it("renders the variant asked for, as an STL", async () => {
    await mcp.call("measure_design", {
      name: "block",
      points: [{ at: [1, 1, 1] }],
      params: { width: 30 },
    });
    const calls = await env.calls();
    expect(calls[calls.length - 1]!.args).toEqual(
      expect.arrayContaining(["--export-format", "binstl", "-D", "width=30"]),
    );
  });

  it("asks for a line or a point", async () => {
    const r = await mcp.call("measure_design", { name: "block" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("Give at least one line or point");
  });

  it("reports an empty variant as empty", async () => {
    await mcp.call("update_design", { name: "block", code: `${CODE}// FAKE:empty\n`, preview: false });
    const r = await mcp.call("measure_design", {
      name: "block",
      points: [{ at: [1, 1, 1] }],
      params: { width: 1 },
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Empty: with these parameter overrides the model has no geometry.");
  });
});
