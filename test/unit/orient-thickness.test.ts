import { describe, expect, it } from "vitest";
import { bedContact, compareOrientations, rotateMesh } from "../../src/mesh/orient.js";
import { boxTriangles, type Mesh } from "../../src/mesh/stl.js";
import { wallThickness } from "../../src/mesh/thickness.js";

const meshOf = (tris: number[][][]): Mesh => ({
  triangles: new Float32Array(tris.flat(2)),
  count: tris.length,
});
/** A box turned inside out: the hollow inside another box. */
const cavity = (min: [number, number, number], max: [number, number, number]) =>
  boxTriangles(min, max).map(([a, b, c]) => [a!, c!, b!]);

describe("rotateMesh", () => {
  it("turns like OpenSCAD's rotate(): [90, 0, 0] puts the front down, [0, 90, 0] the right side", () => {
    const point = meshOf([
      [
        [1, 2, 3],
        [1, 2, 3],
        [1, 2, 3],
      ],
    ]);
    expect([...rotateMesh(point, [90, 0, 0]).triangles.slice(0, 3)]).toEqual([1, -3, 2]);
    expect([...rotateMesh(point, [-90, 0, 0]).triangles.slice(0, 3)]).toEqual([1, 3, -2]);
    expect([...rotateMesh(point, [0, 90, 0]).triangles.slice(0, 3)]).toEqual([3, 2, -1]);
    expect([...rotateMesh(point, [0, -90, 0]).triangles.slice(0, 3)]).toEqual([-3, 2, 1]);
    expect([...rotateMesh(point, [180, 0, 0]).triangles.slice(0, 3)]).toEqual([1, -2, -3]);
  });
});

describe("compareOrientations", () => {
  // A block with an arm on top that sticks out 20 mm in +X: an overhang as written.
  const arm = meshOf([...boxTriangles([0, 0, 0], [10, 10, 10]), ...boxTriangles([0, 0, 10], [30, 10, 12])]);

  it("puts a side without overhangs first and keeps the table for every side", () => {
    const table = compareOrientations(arm);
    expect(table).toHaveLength(6);
    const by = Object.fromEntries(table.map((r) => [r.id, r]));
    expect(by["as-written"]!.overhangs.totalArea).toBeGreaterThan(0);
    expect(by["front-down"]!.overhangs.totalArea).toBe(0);
    expect(by["left-down"]!.overhangs.totalArea).toBe(0);
    expect(by["top-down"]!.overhangs.totalArea).toBeCloseTo(100, 3);
    expect(by["front-down"]!.bedArea).toBeCloseTo(10 * 10 + 30 * 2, 3);
    expect(by["left-down"]!.bedArea).toBeCloseTo(10 * 10 + 10 * 2, 3);
    expect(by["front-down"]!.size.map((v) => Math.round(v * 1000) / 1000)).toEqual([30, 12, 10]);
    // Least overhang first; between equals, more area on the bed first.
    expect(table[0]!.id).toBe("front-down");
    expect(table[table.length - 1]!.overhangs.totalArea).toBeGreaterThan(0);
  });

  it("measures the area lying flat on the bed", () => {
    expect(bedContact(meshOf(boxTriangles([0, 0, 5], [10, 20, 30])))).toBeCloseTo(200, 3);
  });
});

describe("wallThickness", () => {
  it("reads a plate as thick as its thinnest dimension", () => {
    const w = wallThickness(meshOf(boxTriangles([0, 0, 0], [40, 30, 2])), { limit: 0.8 });
    expect(w.samples).toBeGreaterThan(0);
    expect(w.thinnest!.thickness).toBeCloseTo(2, 3);
    expect(w.thinShare).toBe(0);
  });

  it("finds thin walls of a hollow box, where they are, and how much of the surface is thin", () => {
    const hollow = meshOf([...boxTriangles([0, 0, 0], [20, 20, 20]), ...cavity([0.5, 2, 2], [18, 18, 18])]);
    const w = wallThickness(hollow, { limit: 0.8 });
    expect(w.thinnest!.thickness).toBeCloseTo(0.5, 3);
    // The −X wall is 0.5 mm, its inner face too: about a sixth of the surface.
    expect(w.thinShare).toBeGreaterThan(0.1);
    expect(w.thinShare).toBeLessThan(0.3);
    expect(w.thinPlaces.length).toBeGreaterThan(0);
    for (const p of w.thinPlaces) expect(p.at[0]).toBeLessThanOrEqual(0.5 + 1e-6);
  });

  it("gives the same samples every time", () => {
    const m = meshOf([...boxTriangles([0, 0, 0], [20, 20, 20]), ...cavity([1, 1, 1], [19, 19, 19])]);
    expect(wallThickness(m)).toEqual(wallThickness(m));
  });
});
