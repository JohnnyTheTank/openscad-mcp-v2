import { describe, expect, it } from "vitest";
import { bandCuts, flatLevels, MAX_BANDS } from "../../src/mesh/levels.js";
import { boxTriangles, parseBinaryStl, writeBinaryStl } from "../../src/mesh/stl.js";
import { heightBandsScad, SECTION_VIEW, sectionFit, sectionScad } from "../../src/openscad/engine.js";
import { flatAxis } from "../../src/tools/analyze.js";

describe("height bands of the top and bottom views", () => {
  const box = (min: [number, number, number], max: [number, number, number]) => boxTriangles(min, max);
  const meshOf = (...boxes: number[][][][]) => parseBinaryStl(writeBinaryStl(boxes.flat()));

  it("cuts the mesh at the given heights, lighter towards the viewer", () => {
    const cuts = bandCuts(0, 12);
    expect(cuts).toHaveLength(11);
    expect(cuts[3]!.z).toBeCloseTo(4.0137, 6);
    const top = heightBandsScad("model.stl", cuts, "top");
    const colors = [...top.matchAll(/color\("(#[0-9a-f]{6})"\)/g)].map((m) => m[1]!);
    expect(colors).toHaveLength(12);
    expect(colors[0]).toBe("#1d4a4c");
    expect(colors[11]).toBe("#b4e8e0");
    const bottom = [...heightBandsScad("model.stl", cuts, "bottom").matchAll(/color\("(#[0-9a-f]{6})"\)/g)];
    expect(bottom.map((m) => m[1])).toEqual([...colors].reverse());
    // A face at z = 4 lies inside a band, not on its edge.
    expect(top).toContain("translate([-1e4, -1e4, 4.0137])");
    expect(top).toContain('import("model.stl", convexity = 10);');
  });

  it("separates shallow features from the face next to them (magnet holes in a tall bin)", () => {
    // A 46 mm tall body with a 2 mm recess from below: ceiling of the recess at z = 2.
    const mesh = meshOf(box([0, 0, 2], [10, 10, 46]), box([10, 0, 0], [40, 10, 46]));
    expect(flatLevels(mesh).map((l) => Math.round(l.z))).toEqual([0, 2, 46]);
    const cuts = bandCuts(0, 46, mesh);
    expect(cuts.filter((c) => c.z > 0 && c.z < 2)).toEqual([{ z: 1.0137, step: 1 }]);
    expect(cuts.length).toBeLessThan(MAX_BANDS);
    // The tall stretch is split evenly, with one full shade step from z = 2 to 46 in all.
    const above = cuts.filter((c) => c.z > 2);
    expect(above.length).toBeGreaterThan(1);
    expect(above.reduce((sum, c) => sum + c.step, 0)).toBeCloseTo(1, 6);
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
