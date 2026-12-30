import { readFileSync } from "node:fs";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { TriangleGrid } from "../../src/mesh/distance.js";
import { findOverhangs } from "../../src/mesh/overhang.js";
import { SAME_PLACE_MM, sameVertices } from "../../src/mesh/same.js";
import { boxTriangles, parseBinaryStl, writeBinaryStl } from "../../src/mesh/stl.js";
import { parseThreeMf, ThreeMfError } from "../../src/mesh/threemf.js";
import { inspectMesh, withoutSheets } from "../../src/mesh/topology.js";

type V = [number, number, number];
const mesh = (triangles: number[][][]) => parseBinaryStl(writeBinaryStl(triangles));
const box = (min: V, max: V) => boxTriangles(min, max);
/** Both sides of a horizontal rectangle: what Manifold writes for two faces that only touch. */
const sheet = (x0: number, y0: number, x1: number, y1: number, z: number) => [
  [
    [x0, y0, z],
    [x1, y0, z],
    [x0, y1, z],
  ],
  [
    [x0, y1, z],
    [x1, y0, z],
    [x1, y1, z],
  ],
  [
    [x0, y0, z],
    [x0, y1, z],
    [x1, y1, z],
  ],
  [
    [x1, y0, z],
    [x0, y0, z],
    [x1, y1, z],
  ],
];
const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, "../fixtures/mesh", name));

describe("inspectMesh", () => {
  it("finds a box closed, with its volume and area", () => {
    const c = inspectMesh(mesh(box([0, 0, 0], [10, 20, 30])));
    expect(c).toMatchObject({
      closed: true,
      openEdges: 0,
      flippedEdges: 0,
      nonManifoldEdges: 0,
      degenerate: 0,
    });
    expect(c.volume).toBeCloseTo(6000);
    expect(c.area).toBeCloseTo(2 * (200 + 300 + 600));
    expect(c.bodies).toHaveLength(1);
    expect(c.vertices).toBe(8);
  });

  it("finds the hole of a box without its top face", () => {
    const tris = box([0, 0, 0], [10, 10, 10]).filter((_, i) => i !== 2 && i !== 3);
    expect(inspectMesh(mesh(tris))).toMatchObject({ closed: false, openEdges: 4 });
  });

  it("finds a face turned inside out", () => {
    const tris = box([0, 0, 0], [10, 10, 10]);
    tris[0] = [tris[0]![0]!, tris[0]![2]!, tris[0]![1]!];
    const c = inspectMesh(mesh(tris));
    expect(c.closed).toBe(false);
    expect(c.flippedEdges).toBe(3);
  });

  it("reports an inside-out solid by its negative volume", () => {
    const tris = box([0, 0, 0], [10, 10, 10]).map((t) => [t[0]!, t[2]!, t[1]!]);
    const c = inspectMesh(mesh(tris));
    expect(c.closed).toBe(true);
    expect(c.volume).toBeCloseTo(-1000);
  });

  it("welds the copies of an edge two cubes share and reports it as non-manifold", () => {
    // Each cube has its own vertices at the shared edge x = y = 10, as Manifold writes them.
    const c = inspectMesh(mesh([...box([0, 0, 0], [10, 10, 10]), ...box([10, 10, 0], [20, 20, 10])]));
    expect(c.closed).toBe(true);
    expect(c.nonManifoldEdges).toBe(1);
    expect(c.nonManifoldPlaces).toEqual([{ edges: 1, min: [10, 10, 0], max: [10, 10, 10] }]);
    expect(c.vertices).toBe(14);
  });

  it("reads the real OpenSCAD export of two cubes touching on an edge the same way in STL and 3MF", () => {
    const stl = inspectMesh(parseBinaryStl(fixture("edge-contact.stl")));
    const tmf = inspectMesh(parseThreeMf(fixture("edge-contact.3mf")));
    for (const c of [stl, tmf]) {
      expect(c).toMatchObject({ closed: true, triangles: 24, vertices: 14, nonManifoldEdges: 1 });
      expect(c.volume).toBeCloseTo(2000);
    }
  });

  it("keeps separate bodies apart, largest first, with an index per triangle", () => {
    const c = inspectMesh(mesh([...box([0, 0, 0], [1, 1, 1]), ...box([5, 0, 0], [7, 2, 2])]));
    expect(c.bodies.map((b) => Math.round(b.volume))).toEqual([8, 1]);
    expect(c.bodies[0]).toMatchObject({ min: [5, 0, 0], max: [7, 2, 2], triangles: 12, sheet: false });
    expect([...c.bodyOf.slice(0, 12)].every((b) => b === 1)).toBe(true);
    expect([...c.bodyOf.slice(12)].every((b) => b === 0)).toBe(true);
  });

  it("calls faces that lie on each other sheets, also at two heights and tilted", () => {
    const flat = inspectMesh(mesh([...sheet(0, 0, 20, 20, 10), ...sheet(0, 0, 20, 20, 30)]));
    expect(flat.bodies).toHaveLength(2);
    expect(flat.bodies.every((b) => b.sheet)).toBe(true);
    // Tilted by 30° around X: float32 rounding makes the two sides not quite coplanar.
    const a = (30 * Math.PI) / 180;
    const turn = (p: number[]) => [
      p[0]!,
      p[1]! * Math.cos(a) - p[2]! * Math.sin(a),
      p[1]! * Math.sin(a) + p[2]! * Math.cos(a),
    ];
    const tilted = inspectMesh(mesh(sheet(0, 0, 20, 20, 10).map((t) => t.map(turn))));
    expect(tilted.bodies[0]!.sheet).toBe(true);
    // A real overlap 0.01 mm thick is not a sheet.
    expect(inspectMesh(mesh(box([0, 0, 0], [20, 20, 0.01]))).bodies[0]!.sheet).toBe(false);
  });

  it("drops sheets from a mesh so they are not taken for overhangs", () => {
    const m = mesh([...box([0, 0, 0], [2, 2, 2]), ...sheet(10, 0, 30, 20, 5)]);
    const c = inspectMesh(m);
    expect(withoutSheets(m, c).count).toBe(12);
    expect(findOverhangs(m).regions).toHaveLength(1);
    expect(findOverhangs(m, 45, { bodyOf: c.bodyOf, skipBody: (i) => c.bodies[i]!.sheet }).regions).toEqual(
      [],
    );
  });
});

describe("hollow spaces and collapsed triangles", () => {
  const inward = (min: V, max: V) => box(min, max).map((t) => [t[0]!, t[2]!, t[1]!]);

  it("counts a sealed cavity as part of the body around it, not as a body of its own", () => {
    const c = inspectMesh(mesh([...box([0, 0, 0], [20, 20, 20]), ...inward([5, 5, 5], [15, 15, 15])]));
    expect(c.closed).toBe(true);
    expect(c.volume).toBeCloseTo(7000);
    expect(c.bodies).toHaveLength(1);
    expect(c.bodies[0]!.volume).toBeCloseTo(7000);
    expect(new Set(c.bodyOf)).toEqual(new Set([0]));
  });

  it("puts a cavity into the body that really holds it when a smaller box also contains it", () => {
    // Two plates joined at a corner, inside the hollow cube's wall: their box (4..16) holds the
    // cavity's box (5..15) and is smaller than the cube's, but the cavity is not inside them.
    const c = inspectMesh(
      mesh([
        ...box([0, 0, 0], [20, 20, 20]),
        ...inward([5, 5, 5], [15, 15, 15]),
        ...box([4, 4, 4], [16, 16, 4.5]),
        ...box([4, 4, 4], [4.5, 16, 16]),
      ]),
    );
    expect(c.bodies.map((b) => Math.round(b.volume))).toContain(7000);
    expect(c.bodies.every((b) => b.volume > 0)).toBe(true);
  });

  it("does not take a triangle with welded corners for an edge shared by 4 faces", () => {
    const tris = box([0, 0, 0], [10, 10, 10]);
    // A sliver along the edge (0,0,0)–(10,0,0): its third corner lies on that edge within the weld.
    tris.push([
      [0, 0, 0],
      [10, 0, 0],
      [10, 0.00001, 0],
    ]);
    const c = inspectMesh(mesh(tris));
    expect(c.nonManifoldEdges).toBe(0);
    expect(c.degenerate).toBe(1);
  });
});

describe("TriangleGrid", () => {
  it("keeps cells apart along Z: a query near one triangle does not return one far above it", () => {
    const m = mesh([
      [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
      ],
      [
        [0, 0, 100],
        [1, 0, 100],
        [0, 1, 100],
      ],
    ]);
    const grid = new TriangleGrid(m, 1);
    expect(grid.within([0, 0, -0.5], [1, 1, 0.5])).toEqual([0]);
    expect(grid.within([0, 0, 99.5], [1, 1, 100.5])).toEqual([1]);
  });
});

/** A zip with one deflated 3MF model, without Zip64. */
function zip(name: string, text: string): Buffer {
  const data = deflateRawSync(Buffer.from(text));
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(text.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(text.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + nameBuf.length, 12);
  end.writeUInt32LE(30 + nameBuf.length + data.length, 16);
  return Buffer.concat([local, nameBuf, data, central, nameBuf, end]);
}

describe("parseThreeMf", () => {
  const model = (triangles: string) =>
    `<model><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex z="2" y="1" x="0"/></vertices><triangles>${triangles}</triangles></mesh></object></resources></model>`;

  it("reads a deflated model with attributes in any order", () => {
    const m = parseThreeMf(zip("3D/3dmodel.model", model('<triangle v1="0" v2="1" v3="2" />')));
    expect(m.count).toBe(1);
    expect([...m.triangles]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 2]);
  });

  it("refuses broken files with a reason", () => {
    expect(() => parseThreeMf(Buffer.from("not a zip at all, just text"))).toThrow(ThreeMfError);
    expect(() => parseThreeMf(zip("3D/3dmodel.model", model('<triangle v1="0" v2="1" v3="7" />')))).toThrow(
      /invalid vertex index/,
    );
    expect(() => parseThreeMf(zip("other.xml", "<x/>"))).toThrow(/no 3D model/);
  });

  it("refuses an entry that runs past the end of the file instead of reading part of it", () => {
    const buf = zip("3D/3dmodel.model", model('<triangle v1="0" v2="1" v3="2" />'));
    // The central directory's compressed size (offset 20) claims more bytes than the file holds.
    const central = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    buf.writeUInt32LE(buf.readUInt32LE(central + 20) + 1000, central + 20);
    expect(() => parseThreeMf(buf)).toThrow(/ends inside entry/);
  });
});

describe("sameVertices", () => {
  const plate = box([0, 0, 0], [20, 20, 10]);
  const posts = (pitch: number) =>
    [-pitch / 2, pitch / 2].flatMap((x) => box([9 + x, 9, 10], [11 + x, 11, 12]));

  it("ignores the order of triangles and corners, and float noise across a cell border", () => {
    const a = [...plate, ...posts(10)];
    const shuffled = a.map(([p, q, r]) => [q!, r!, p!]).reverse();
    expect(sameVertices(mesh(a), mesh(shuffled))).toBe(true);
    for (const noise of [SAME_PLACE_MM / 2, -SAME_PLACE_MM / 2]) {
      const noisy = a.map((t) => t.map((p) => p.map((v) => v + noise)));
      expect(sameVertices(mesh(a), mesh(noisy))).toBe(true);
    }
  });

  it("sees features that move symmetrically, and a vertex only one mesh has", () => {
    expect(sameVertices(mesh([...plate, ...posts(10)]), mesh([...plate, ...posts(10.01)]))).toBe(false);
    expect(sameVertices(mesh(plate), mesh([...plate, ...posts(10)]))).toBe(false);
    expect(sameVertices(mesh([...plate, ...posts(10)]), mesh(plate))).toBe(false);
  });
});
