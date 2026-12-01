import { describe, expect, it } from "vitest";
import { lineSegments, pointState, type Segment } from "../../src/mesh/probe.js";
import { boxTriangles, parseBinaryStl, writeBinaryStl } from "../../src/mesh/stl.js";

const mesh = (...boxes: [[number, number, number], [number, number, number]][]) =>
  parseBinaryStl(writeBinaryStl(boxes.flatMap(([min, max]) => boxTriangles(min, max))));

const rounded = (segments: Segment[]) =>
  segments.map((s) => [s.kind, Number(s.from.toFixed(4)), Number(s.to.toFixed(4))]);

describe("binary STL", () => {
  it("reads what it writes", () => {
    const m = mesh([
      [0, 0, 0],
      [1, 2, 3],
    ]);
    expect(m.count).toBe(12);
    expect(Math.max(...m.triangles)).toBe(3);
  });

  it("refuses a truncated file", () => {
    const buf = writeBinaryStl(boxTriangles([0, 0, 0], [1, 1, 1]));
    expect(() => parseBinaryStl(buf.subarray(0, buf.length - 10))).toThrow(/too short/);
  });
});

describe("lineSegments", () => {
  const cube = mesh([
    [0, 0, 0],
    [10, 10, 10],
  ]);

  it("measures a solid along each axis", () => {
    expect(rounded(lineSegments(cube, [5, 3, 7], "x"))).toEqual([["solid", 0, 10]]);
    expect(rounded(lineSegments(cube, [5, 3, 7], "y"))).toEqual([["solid", 0, 10]]);
    expect(rounded(lineSegments(cube, [2, 3, 7], "z"))).toEqual([["solid", 0, 10]]);
  });

  it("counts a line along a triangle's shared edge once", () => {
    // (5, 5) lies on the diagonal that splits the bottom and top faces into triangles.
    expect(rounded(lineSegments(cube, [5, 5, 0], "z"))).toEqual([["solid", 0, 10]]);
  });

  it("returns nothing for a line that misses", () => {
    expect(lineSegments(cube, [5, 20, 5], "x")).toEqual([]);
  });

  it("finds the gap between two parts", () => {
    const two = mesh(
      [
        [0, 0, 0],
        [10, 10, 10],
      ],
      [
        [10.4, 0, 0],
        [20, 10, 10],
      ],
    );
    expect(rounded(lineSegments(two, [-5, 5, 5], "x"))).toEqual([
      ["solid", 0, 10],
      ["empty", 10, 10.4],
      ["solid", 10.4, 20],
    ]);
  });

  it("keeps overlapping bodies solid and joins touching ones", () => {
    const overlap = mesh(
      [
        [0, 0, 0],
        [10, 10, 10],
      ],
      [
        [5, 0, 0],
        [15, 10, 10],
      ],
      [
        [15, 0, 0],
        [20, 10, 10],
      ],
    );
    expect(rounded(lineSegments(overlap, [0, 5, 5], "x"))).toEqual([["solid", 0, 20]]);
  });

  it("measures a hole through a wall", () => {
    // A 20 × 20 plate with a 4 × 4 hole in the middle, built from four overlapping bars.
    const plate = mesh(
      [
        [0, 0, 0],
        [20, 8, 2],
      ],
      [
        [0, 12, 0],
        [20, 20, 2],
      ],
      [
        [0, 0, 0],
        [8, 20, 2],
      ],
      [
        [12, 0, 0],
        [20, 20, 2],
      ],
    );
    expect(rounded(lineSegments(plate, [0, 10, 1], "x"))).toEqual([
      ["solid", 0, 8],
      ["empty", 8, 12],
      ["solid", 12, 20],
    ]);
    expect(pointState(plate, [10, 10, 1])).toBe("empty");
    expect(pointState(plate, [4, 10, 1])).toBe("solid");
    expect(pointState(plate, [4, 10, 2])).toBe("surface");
    expect(pointState(plate, [4, 10, 5])).toBe("empty");
  });
});
