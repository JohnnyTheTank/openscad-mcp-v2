/** Binary STL, as OpenSCAD writes it with `--export-format binstl`. */

export interface Mesh {
  /** Nine floats per triangle: x1 y1 z1 x2 y2 z2 x3 y3 z3, in mm. */
  triangles: Float32Array;
  count: number;
}

const HEADER = 80;
const RECORD = 50;

export class StlError extends Error {
  override name = "StlError";
}

/** Reads a binary STL. The stored normals are ignored: winding order says where the outside is. */
export function parseBinaryStl(buf: Buffer): Mesh {
  if (buf.length < HEADER + 4) throw new StlError("The STL file is too short.");
  const count = buf.readUInt32LE(HEADER);
  if (buf.length < HEADER + 4 + count * RECORD) {
    throw new StlError(`The STL file announces ${count} triangles but is too short for them.`);
  }
  const triangles = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    // Skip the 12-byte normal; then three vertices of three floats each.
    const base = HEADER + 4 + i * RECORD + 12;
    for (let j = 0; j < 9; j++) triangles[i * 9 + j] = buf.readFloatLE(base + j * 4);
  }
  return { triangles, count };
}

/** Writes a binary STL; used by tests and the fake OpenSCAD. */
export function writeBinaryStl(triangles: number[][][]): Buffer {
  const buf = Buffer.alloc(HEADER + 4 + triangles.length * RECORD);
  buf.writeUInt32LE(triangles.length, HEADER);
  triangles.forEach((t, i) => {
    const base = HEADER + 4 + i * RECORD + 12;
    t.flat().forEach((v, j) => {
      buf.writeFloatLE(v, base + j * 4);
    });
  });
  return buf;
}

/** The 12 triangles of an axis-aligned box, outward-facing (counter-clockwise seen from outside). */
export function boxTriangles(min: [number, number, number], max: [number, number, number]): number[][][] {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const quad = (a: number[], b: number[], c: number[], d: number[]) => [
    [a, b, c],
    [a, c, d],
  ];
  return [
    ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]), // bottom, normal −Z
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]), // top, +Z
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]), // front, −Y
    ...quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]), // back, +Y
    ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]), // left, −X
    ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]), // right, +X
  ];
}
