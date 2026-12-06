import { describe, expect, it } from "vitest";
import { findOverhangs } from "../../src/mesh/overhang.js";
import { boxTriangles, parseBinaryStl, writeBinaryStl } from "../../src/mesh/stl.js";
import { formatOverhangs } from "../../src/tools/analyze.js";

type V = [number, number, number];
const mesh = (triangles: number[][][]) => parseBinaryStl(writeBinaryStl(triangles));
const box = (min: V, max: V) => boxTriangles(min, max);
/** A triangle facing down, tilted `deg` from vertical (90 = horizontal), at height z. */
const tilted = (deg: number, x: number, z: number) => {
  const rise = Math.tan(((90 - deg) * Math.PI) / 180);
  return [
    [x, 0, z],
    [x, 1, z + rise],
    [x + 1, 0, z],
  ];
};

describe("findOverhangs", () => {
  it("finds nothing on a block on the bed: its bottom face lies on the bed", () => {
    const r = findOverhangs(mesh(box([0, 0, 0], [10, 10, 10])));
    expect(r.regions).toEqual([]);
    expect(r.totalArea).toBe(0);
  });

  it("reports the underside of a T as one flat region with its narrowest width", () => {
    // Stem 10 × 10 × 10, bar 30 × 10 × 5 on top, sticking out 10 mm on each side.
    const r = findOverhangs(mesh([...box([0, 0, 0], [10, 10, 10]), ...box([-10, 0, 10], [20, 10, 15])]));
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0]).toMatchObject({
      area: 300,
      flat: true,
      narrowest: 10,
      min: [-10, 0, 10],
      max: [20, 10, 10],
    });
    expect(r.regions[0]!.maxAngle).toBeCloseTo(90);
  });

  it("lets a 45° chamfer pass and reports a 60° slope", () => {
    const bed = box([0, 0, 0], [1, 1, 1]);
    expect(findOverhangs(mesh([...bed, tilted(45, 5, 3)])).regions).toEqual([]);
    const r = findOverhangs(mesh([...bed, tilted(60, 5, 3)]));
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0]!.flat).toBe(false);
    expect(r.regions[0]!.maxAngle).toBeCloseTo(60, 0);
    // A stricter limit lets the 60° slope pass.
    expect(findOverhangs(mesh([...bed, tilted(60, 5, 3)]), 65).regions).toEqual([]);
  });

  it("keeps separate overhangs apart and lists the largest first", () => {
    const r = findOverhangs(
      mesh([...box([0, 0, 0], [5, 5, 5]), ...box([20, 0, 4], [22, 2, 6]), ...box([40, 0, 2], [50, 10, 3])]),
    );
    expect(r.regions.map((g) => g.area)).toEqual([100, 4]);
    expect(r.totalArea).toBe(104);
  });
});

describe("formatOverhangs", () => {
  const report = findOverhangs(mesh([...box([0, 0, 0], [10, 10, 10]), ...box([-10, 0, 10], [20, 10, 15])]));

  it("lists the regions and compares them with a print orientation that promises no supports", () => {
    const text = formatOverhangs(report, "upright, no supports needed").join("\n");
    expect(text).toContain("1 region, 300 mm² in total.");
    expect(text).toContain("- 300 mm², flat (a ceiling), z = 10, X -10 … 20, Y 0 … 10, narrowest 10 mm");
    expect(text).toContain("The print orientation in the code says no supports");
  });

  it("says nothing about the orientation when it does not promise anything", () => {
    expect(formatOverhangs(report, "upright").join("\n")).not.toContain("says no supports");
    expect(formatOverhangs(report, undefined).join("\n")).not.toContain("says no supports");
    expect(formatOverhangs(findOverhangs(mesh(box([0, 0, 0], [1, 1, 1]))), "no supports")).toEqual([
      "Overhangs (faces more than 45° from vertical that point down and are not on the bed): none.",
    ]);
  });

  it("recognises the usual ways of saying no supports", () => {
    for (const s of [
      "no supports",
      "without supports",
      "supports: none",
      "support-free",
      "No support needed",
    ]) {
      expect(formatOverhangs(report, s).join("\n"), s).toContain("says no supports");
    }
    expect(formatOverhangs(report, "needs supports under the arm").join("\n")).not.toContain(
      "says no supports",
    );
  });
});

describe("findOverhangs: steps", () => {
  it("sets the stairs of a stepped chamfer apart from real overhangs", () => {
    /** A ledge facing down: a strip 0.1 mm wide and 20 mm long at height z. */
    const ledge = (z: number) => [
      [
        [0, 0, z],
        [0, 20, z],
        [0.1, 20, z],
      ],
      [
        [0, 0, z],
        [0.1, 20, z],
        [0.1, 0, z],
      ],
    ];
    const stairs = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9].flatMap(ledge);
    const r = findOverhangs(mesh([...box([5, 5, 0], [6, 6, 1]), ...stairs]));
    expect(r.regions).toEqual([]);
    expect(r.steps.count).toBe(6);
    expect(r.steps.area).toBeCloseTo(12);
    expect(r.totalArea).toBe(0);
  });

  it("still reports a ledge wider than half a line", () => {
    const r = findOverhangs(mesh([...box([0, 0, 0], [10, 10, 5]), ...box([-1, -1, 5], [11, 11, 6])]));
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0]!.meanWidth).toBeGreaterThan(0.4);
    expect(r.steps.count).toBe(0);
  });

  it("does not count a region inside the first layer", () => {
    const r = findOverhangs(mesh([...box([0, 0, 0], [10, 10, 0.1]), ...box([-2, -2, 0.1], [12, 12, 3])]));
    expect(r.regions).toEqual([]);
    expect(r.steps.count).toBe(1);
  });
});
