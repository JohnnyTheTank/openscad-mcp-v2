import { describe, expect, it } from "vitest";
import { heightBandsScad, SECTION_VIEW, sectionFit, sectionScad } from "../../src/openscad/engine.js";
import { flatAxis } from "../../src/tools/analyze.js";

describe("height bands of the top and bottom views", () => {
  it("cuts the mesh into 12 bands, lighter towards the viewer, with no boundary on a round height", () => {
    const top = heightBandsScad("model.stl", 0, 12, "top");
    const colors = [...top.matchAll(/color\("(#[0-9a-f]{6})"\)/g)].map((m) => m[1]!);
    expect(colors).toHaveLength(12);
    expect(colors[0]).toBe("#1d4a4c");
    expect(colors[11]).toBe("#b4e8e0");
    const bottom = [...heightBandsScad("model.stl", 0, 12, "bottom").matchAll(/color\("(#[0-9a-f]{6})"\)/g)];
    expect(bottom.map((m) => m[1])).toEqual([...colors].reverse());
    // Boundaries at 1.0137, 2.0137 …: a face at z = 4 lies inside a band, not on its edge.
    expect(top).toContain("translate([-1e4, -1e4, 4.0137])");
    expect(top).toContain('import("model.stl", convexity = 10);');
  });
});

describe("sections", () => {
  it("keeps the side away from the matching view and colours the cut", () => {
    expect(sectionScad({ axis: "y", at: 2 })).toContain(
      'color("orange") translate([-10000, 2, -10000]) cube(20000);',
    );
    expect(sectionScad({ axis: "x", at: 0 })).toContain("translate([-20000, -10000, -10000])");
    expect(sectionScad({ axis: "z", at: 5 })).toContain("translate([-10000, -10000, -19995])");
    expect(sectionScad({ axis: "z", at: 5 })).toContain('import("model.stl", convexity = 10);');
    expect(SECTION_VIEW).toEqual({ x: "right", y: "front", z: "top" });
  });

  it("finds planes that miss the model or cut nothing off", () => {
    const box = { min: [0, 0, 0] as [number, number, number], max: [10, 20, 30] as [number, number, number] };
    expect(sectionFit({ axis: "y", at: 10 }, box)).toBe("cuts");
    expect(sectionFit({ axis: "y", at: 20 }, box)).toBe("misses");
    expect(sectionFit({ axis: "y", at: -1 }, box)).toBe("no-cut");
    expect(sectionFit({ axis: "z", at: 0 }, box)).toBe("misses");
    expect(sectionFit({ axis: "z", at: 30 }, box)).toBe("no-cut");
    expect(sectionFit({ axis: "x", at: 5 }, box)).toBe("cuts");
  });

  it("sees a result without thickness", () => {
    expect(flatAxis([61, 61, 0])).toBe("z");
    expect(flatAxis([0.005, 3, 3])).toBe("x");
    expect(flatAxis([1, 1, 1])).toBeUndefined();
  });
});
