/**
 * A rendered mesh packed for the 3D viewer: vertices welded by position, coordinates quantized to
 * 16 bits inside the bounding box, both arrays base64. A part of 100 000 triangles becomes about
 * 1.2 MB of text instead of 6.7 MB for its binary STL in base64.
 */
import type { Mesh } from "./stl.js";

export interface CompactMesh {
  /** Number of triangles. */
  triangles: number;
  vertices: number;
  /** Lower corner and extent of the bounding box in mm: position = min + q / 65535 · size. */
  min: [number, number, number];
  size: [number, number, number];
  /** Little-endian Uint16 triples, base64. */
  positions: string;
  /** Little-endian vertex indices, three per triangle, base64; Uint16 below 65 536 vertices. */
  indices: string;
  indexType: "uint16" | "uint32";
}

const Q = 65535;

export function compactMesh(mesh: Mesh): CompactMesh {
  const t = mesh.triangles;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = t[i + a]!;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  }
  if (mesh.count === 0) {
    min.fill(0);
    max.fill(0);
  }
  const size = [0, 1, 2].map((a) => max[a]! - min[a]!) as [number, number, number];

  // Weld after quantizing: corners closer than the quantization step become one vertex.
  const ids = new Map<string, number>();
  const pos: number[] = [];
  const index = new Uint32Array(mesh.count * 3);
  for (let c = 0; c < mesh.count * 3; c++) {
    const q = [0, 1, 2].map((a) =>
      size[a]! > 0 ? Math.round(((t[c * 3 + a]! - min[a]!) / size[a]!) * Q) : 0,
    );
    const key = `${q[0]},${q[1]},${q[2]}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = pos.length / 3;
      ids.set(key, id);
      pos.push(q[0]!, q[1]!, q[2]!);
    }
    index[c] = id;
  }
  const vertices = pos.length / 3;
  const indexType = vertices <= 0xffff ? "uint16" : "uint32";
  const positions = Buffer.alloc(pos.length * 2);
  pos.forEach((v, i) => {
    positions.writeUInt16LE(v, i * 2);
  });
  const indices = Buffer.alloc(index.length * (indexType === "uint16" ? 2 : 4));
  index.forEach((v, i) => {
    if (indexType === "uint16") indices.writeUInt16LE(v, i * 2);
    else indices.writeUInt32LE(v, i * 4);
  });
  return {
    triangles: mesh.count,
    vertices,
    min,
    size,
    positions: positions.toString("base64"),
    indices: indices.toString("base64"),
    indexType,
  };
}

/** The triangles back from a compact mesh, as the viewer computes them; for tests. */
export function expandMesh(m: CompactMesh): Float32Array {
  const pos = Buffer.from(m.positions, "base64");
  const idx = Buffer.from(m.indices, "base64");
  const width = m.indexType === "uint16" ? 2 : 4;
  const out = new Float32Array(m.triangles * 9);
  for (let c = 0; c < m.triangles * 3; c++) {
    const id = width === 2 ? idx.readUInt16LE(c * 2) : idx.readUInt32LE(c * 4);
    for (let a = 0; a < 3; a++) {
      out[c * 3 + a] = m.min[a]! + (pos.readUInt16LE((id * 3 + a) * 2) / Q) * m.size[a]!;
    }
  }
  return out;
}
