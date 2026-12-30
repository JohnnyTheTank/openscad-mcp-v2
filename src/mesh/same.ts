/**
 * Whether two meshes have their corners in the same places. Volume, bounding box and triangle count
 * do not see a hole that moves inside a plate, and sums over the surface (centre of mass, moments)
 * miss symmetric moves such as two holes moving apart or a bolt circle turning. So the vertices are
 * matched one by one, whatever the order of the triangles.
 */
import type { Mesh } from "./stl.js";

/** Vertices closer than this (mm) on every axis are in the same place: float noise, not a change. */
export const SAME_PLACE_MM = 1e-3;
/** Edge length (mm) of the lookup cells: well above the tolerance, so most lookups read one cell. */
const CELL = 0.01;

interface VertexIndex {
  /** Distinct positions, three floats each. */
  points: number[];
  /** Offsets into `points` per cell. */
  cells: Map<string, number[]>;
}

const cellOf = (v: number) => Math.floor(v / CELL);

function indexVertices(mesh: Mesh): VertexIndex {
  const t = mesh.triangles;
  const points: number[] = [];
  const cells = new Map<string, number[]>();
  for (let v = 0; v < mesh.count * 9; v += 3) {
    const x = t[v]!;
    const y = t[v + 1]!;
    const z = t[v + 2]!;
    const key = `${cellOf(x)},${cellOf(y)},${cellOf(z)}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = [];
      cells.set(key, cell);
    }
    // Triangles share their corners: keep each position once.
    if (cell.some((o) => points[o] === x && points[o + 1] === y && points[o + 2] === z)) continue;
    cell.push(points.length);
    points.push(x, y, z);
  }
  return { points, cells };
}

/** True when `index` has a vertex within the tolerance of (x, y, z). */
function hasVertex({ points, cells }: VertexIndex, x: number, y: number, z: number): boolean {
  const d = SAME_PLACE_MM;
  for (let i = cellOf(x - d); i <= cellOf(x + d); i++) {
    for (let j = cellOf(y - d); j <= cellOf(y + d); j++) {
      for (let k = cellOf(z - d); k <= cellOf(z + d); k++) {
        const near = cells
          .get(`${i},${j},${k}`)
          ?.some(
            (o) =>
              Math.abs(points[o]! - x) <= d &&
              Math.abs(points[o + 1]! - y) <= d &&
              Math.abs(points[o + 2]! - z) <= d,
          );
        if (near) return true;
      }
    }
  }
  return false;
}

function covers(index: VertexIndex, { points }: VertexIndex): boolean {
  for (let o = 0; o < points.length; o += 3) {
    if (!hasVertex(index, points[o]!, points[o + 1]!, points[o + 2]!)) return false;
  }
  return true;
}

/** True when every vertex of each mesh has one of the other in the same place. */
export function sameVertices(a: Mesh, b: Mesh): boolean {
  const ia = indexVertices(a);
  const ib = indexVertices(b);
  return covers(ia, ib) && covers(ib, ia);
}
