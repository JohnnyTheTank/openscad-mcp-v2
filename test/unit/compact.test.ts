import { describe, expect, it } from "vitest";
import { compactMesh, expandMesh } from "../../src/mesh/compact.js";

const mesh = (tris: number[][]) => ({ triangles: Float32Array.from(tris.flat()), count: tris.length });

describe("compactMesh", () => {
  it("welds shared corners and gives the triangles back within the quantization step", () => {
    const tris = [
      [0, 0, 0, 100, 0, 0, 100, 50, 0],
      [0, 0, 0, 100, 50, 0, 0, 50, 0],
      [0, 0, 0, 0, 50, 0, 0, 0, 25.3],
    ];
    const c = compactMesh(mesh(tris));
    expect(c).toMatchObject({ triangles: 3, vertices: 5, indexType: "uint16", min: [0, 0, 0] });
    expect(c.size[2]).toBeCloseTo(25.3, 5);
    const back = expandMesh(c);
    tris.flat().forEach((v, i) => {
      expect(Math.abs(back[i]! - v)).toBeLessThan(100 / 65535);
    });
  });

  it("switches to 32-bit indices above 65 535 vertices", () => {
    const tris: number[][] = [];
    for (let i = 0; i < 22000; i++) tris.push([i, 0, 0, i, 1, 0, i, 0, 1]);
    const c = compactMesh(mesh(tris));
    expect(c.vertices).toBe(66000);
    expect(c.indexType).toBe("uint32");
    expect(expandMesh(c)[9 * 21999]).toBeCloseTo(21999, 0);
  });

  it("handles an empty mesh and flat parts", () => {
    expect(compactMesh(mesh([]))).toMatchObject({ triangles: 0, vertices: 0, size: [0, 0, 0] });
    const flat = compactMesh(mesh([[0, 0, 5, 10, 0, 5, 0, 10, 5]]));
    expect(flat.size).toEqual([10, 10, 0]);
    expect(Array.from(expandMesh(flat))).toEqual([0, 0, 5, 10, 0, 5, 0, 10, 5]);
  });
});
