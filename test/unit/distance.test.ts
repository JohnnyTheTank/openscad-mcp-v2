import { describe, expect, it } from "vitest";
import { contactPatches, nearest } from "../../src/mesh/distance.js";
import { boxTriangles, parseBinaryStl, writeBinaryStl } from "../../src/mesh/stl.js";
import type { DesignParameter } from "../../src/openscad/engine.js";
import { assemblyPairs, assemblyValues, sceneColors } from "../../src/tools/assembly.js";
import { partGroups } from "../../src/tools/parts.js";

type V = [number, number, number];
const box = (min: V, max: V) => parseBinaryStl(writeBinaryStl(boxTriangles(min, max)));

describe("nearest", () => {
  it("finds the gap between two boxes, face to face and corner to corner", () => {
    const a = box([0, 0, 0], [10, 10, 10]);
    const face = nearest(a, box([10.4, 2, 2], [20, 8, 8]), 5)!;
    expect(face.distance).toBeCloseTo(0.4, 5);
    expect(face.a[0]).toBeCloseTo(10, 5);
    expect(face.b[0]).toBeCloseTo(10.4, 5);
    const corner = nearest(a, box([13, 14, 10], [20, 20, 20]), 5)!;
    expect(corner.distance).toBeCloseTo(5, 5);
  });

  it("gives up beyond the limit, and finds 0 for touching meshes", () => {
    const a = box([0, 0, 0], [10, 10, 10]);
    expect(nearest(a, box([16, 0, 0], [20, 10, 10]), 5)).toBeUndefined();
    expect(nearest(a, box([10, 3, 3], [20, 30, 30]), 5)!.distance).toBeCloseTo(0, 6);
  });

  it("finds a gap inside a large mesh, where only a face in the middle comes close", () => {
    // A small block 0.3 mm above the middle of a wide plate: no vertex of the plate is near it.
    const plate = box([-100, -100, -5], [100, 100, 0]);
    const block = box([-1, -1, 0.3], [1, 1, 2]);
    expect(nearest(plate, block, 5)!.distance).toBeCloseTo(0.3, 5);
  });
});

describe("contactPatches", () => {
  it("measures faces that lie on each other only in part, one patch per plane", () => {
    // A jaw face x 10 … 30 on a desk face x 20 … 80: OpenSCAD's intersection leaves nothing here.
    const jaw = box([0, 0, 0], [30, 20, 5]);
    const desk = box([20, -20, 5], [80, 40, 25]);
    const [p] = contactPatches(jaw, desk);
    expect(p!.area).toBeCloseTo(200, 3);
    expect(p!.min).toEqual([20, 0, 5]);
    expect(p!.max).toEqual([30, 20, 5]);
    // Two planes: below and above.
    const lid = box([0, 0, 25], [30, 20, 30]);
    const both = contactPatches(
      parseBinaryStl(
        writeBinaryStl([...boxTriangles([0, 0, 0], [30, 20, 5]), ...boxTriangles([0, 0, 25], [30, 20, 30])]),
      ),
      desk,
    );
    expect(both).toHaveLength(2);
    expect(both.reduce((s, x) => s + x.area, 0)).toBeCloseTo(400, 3);
    expect(contactPatches(lid, desk)[0]!.area).toBeCloseTo(200, 3);
  });

  it("finds no face contact where boxes meet on an edge or are apart", () => {
    const a = box([0, 0, 0], [10, 10, 10]);
    expect(contactPatches(a, box([10, 10, 0], [20, 20, 10]))).toEqual([]);
    expect(contactPatches(a, box([10.5, 0, 0], [20, 10, 10]))).toEqual([]);
  });
});

const partParam = (values: string[]): DesignParameter[] => [
  {
    name: "part",
    type: "string",
    initial: values[0]!,
    options: values.map((v) => ({ name: v, value: v })),
  } as DesignParameter,
];

describe("part values", () => {
  it("sorts the values into plate, print parts, asm_ parts and ref_ objects", () => {
    expect(
      partGroups(partParam(["all", "box", "lid", "assembled", "asm_box", "asm_lid", "ref_desk"])),
    ).toEqual({
      plate: "all",
      print: ["box", "lid"],
      asm: ["asm_box", "asm_lid"],
      ref: ["ref_desk"],
      all: ["all", "box", "lid", "assembled", "asm_box", "asm_lid", "ref_desk"],
    });
    expect(partGroups([])).toBeUndefined();
  });

  it("checks asm_ and ref_ values, pairs ref_ objects only with parts, and colours ref_ objects grey", () => {
    const all = ["all", "box", "asm_a", "asm_b", "ref_x", "ref_y"];
    expect(assemblyValues(all, undefined)).toEqual(["asm_a", "asm_b", "ref_x", "ref_y"]);
    expect(() => assemblyValues(all, ["box"])).toThrow(/not an asm_ or ref_ value/);
    expect(() => assemblyValues(all, ["ref_x"])).toThrow(/no asm_ value among the chosen parts/);
    const pairs = assemblyPairs(["ref_x", "asm_a", "asm_b", "ref_y"].map((value) => ({ value })));
    expect(pairs.map(([p, q]) => `${p.value}-${q.value}`)).toEqual([
      "asm_a-ref_x",
      "asm_b-ref_x",
      "asm_a-asm_b",
      "asm_a-ref_y",
      "asm_b-ref_y",
    ]);
    expect(sceneColors(["asm_a", "ref_x", "asm_b"]).map((c) => c.name)).toEqual(["blue", "grey", "orange"]);
  });
});
