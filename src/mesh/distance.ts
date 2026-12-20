/**
 * The smallest distance between two meshes that do not touch: the clearance between two parts, or
 * between a part and the user's object. Measured from every vertex of one mesh to the triangles of
 * the other, in both directions. Where the closest points lie on two edges (two crossed rods) the
 * result is slightly too large; on facets as fine as $fn makes them the difference is small, so
 * the result is "at facet resolution".
 */
import type { Mesh } from "./stl.js";

type Vec3 = [number, number, number];

export interface Nearest {
  distance: number;
  /** The closest point on the first mesh. */
  a: Vec3;
  /** The closest point on the second mesh. */
  b: Vec3;
}

/** Closest point to p on triangle (a, b, c), after Ericson, Real-Time Collision Detection 5.1.5. */
export function closestOnTriangle(
  px: number,
  py: number,
  pz: number,
  t: Float32Array,
  o: number,
): [number, number, number] {
  const ax = t[o]!,
    ay = t[o + 1]!,
    az = t[o + 2]!;
  const bx = t[o + 3]!,
    by = t[o + 4]!,
    bz = t[o + 5]!;
  const cx = t[o + 6]!,
    cy = t[o + 7]!,
    cz = t[o + 8]!;
  const abx = bx - ax,
    aby = by - ay,
    abz = bz - az;
  const acx = cx - ax,
    acy = cy - ay,
    acz = cz - az;
  const apx = px - ax,
    apy = py - ay,
    apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return [ax, ay, az];
  const bpx = px - bx,
    bpy = py - by,
    bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return [bx, by, bz];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [ax + v * abx, ay + v * aby, az + v * abz];
  }
  const cpx = px - cx,
    cpy = py - cy,
    cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return [cx, cy, cz];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [ax + w * acx, ay + w * acy, az + w * acz];
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [bx + w * (cx - bx), by + w * (cy - by), bz + w * (cz - bz)];
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return [ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
}

function bounds(m: Mesh): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.count * 9; i++) {
    const a = i % 3;
    const v = m.triangles[i]!;
    if (v < min[a]!) min[a] = v;
    if (v > max[a]!) max[a] = v;
  }
  return { min, max };
}

/** Gap between two boxes (0 when they overlap). */
export function boxGap(a: { min: number[]; max: number[] }, b: { min: number[]; max: number[] }): number {
  let sum = 0;
  for (let i = 0; i < 3; i++) {
    const d = Math.max(0, a.min[i]! - b.max[i]!, b.min[i]! - a.max[i]!);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/** A uniform grid over the triangles of a mesh, for queries near a point. */
export class TriangleGrid {
  readonly box: { min: Vec3; max: Vec3 };
  readonly h: number;
  private readonly cells = new Map<number, number[]>();
  private readonly stamp: Int32Array;
  private query = 0;

  constructor(
    readonly mesh: Mesh,
    cell: number,
  ) {
    this.box = bounds(mesh);
    this.h = cell;
    this.stamp = new Int32Array(mesh.count).fill(-1);
    const t = mesh.triangles;
    for (let n = 0; n < mesh.count; n++) {
      const o = n * 9;
      const lo = [0, 1, 2].map((a) => this.cell(Math.min(t[o + a]!, t[o + 3 + a]!, t[o + 6 + a]!), a));
      const hi = [0, 1, 2].map((a) => this.cell(Math.max(t[o + a]!, t[o + 3 + a]!, t[o + 6 + a]!), a));
      for (let i = lo[0]!; i <= hi[0]!; i++)
        for (let j = lo[1]!; j <= hi[1]!; j++)
          for (let k = lo[2]!; k <= hi[2]!; k++) {
            const key = TriangleGrid.key(i, j, k);
            const list = this.cells.get(key);
            if (list) list.push(n);
            else this.cells.set(key, [n]);
          }
    }
  }

  private cell(v: number, axis: number): number {
    return Math.floor((v - this.box.min[axis]!) / this.h);
  }

  /**
   * One number per cell, exact as long as it stays below 2^53: 17 bits per axis, so cell indices
   * within ±2^16 (cells are at least 0.5 mm, so 32 m in every direction). Wider fields rounded the
   * Z index away and turned the grid into columns.
   */
  private static key(i: number, j: number, k: number): number {
    return ((i + 65536) * 131072 + (j + 65536)) * 131072 + (k + 65536);
  }

  /** Triangles whose cells overlap the box from `lo` to `hi`, each once. */
  within(lo: Vec3, hi: Vec3): number[] {
    const q = ++this.query;
    const out: number[] = [];
    const a = [0, 1, 2].map((k) => this.cell(lo[k]!, k));
    const b = [0, 1, 2].map((k) => this.cell(hi[k]!, k));
    for (let i = a[0]!; i <= b[0]!; i++)
      for (let j = a[1]!; j <= b[1]!; j++)
        for (let k = a[2]!; k <= b[2]!; k++) {
          for (const n of this.cells.get(TriangleGrid.key(i, j, k)) ?? []) {
            if (this.stamp[n] === q) continue;
            this.stamp[n] = q;
            out.push(n);
          }
        }
    return out;
  }

  /**
   * The closest point of the mesh to (x, y, z) within `limit`, or undefined. Searches shells of
   * cells outwards and stops once no unvisited cell can hold anything closer.
   */
  closest(x: number, y: number, z: number, limit: number): { d: number; p: Vec3 } | undefined {
    if (boxGap({ min: [x, y, z], max: [x, y, z] }, this.box) > limit) return undefined;
    const q = ++this.query;
    const ci = this.cell(x, 0);
    const cj = this.cell(y, 1);
    const ck = this.cell(z, 2);
    const t = this.mesh.triangles;
    let best: { d: number; p: Vec3 } | undefined;
    const reach = Math.ceil(limit / this.h) + 1;
    for (let r = 0; r <= reach; r++) {
      // After shells 0 … r − 1 every triangle within (r − 1) · h has been seen.
      if (Math.min(best?.d ?? Infinity, limit) <= (r - 1) * this.h) break;
      for (let i = ci - r; i <= ci + r; i++)
        for (let j = cj - r; j <= cj + r; j++)
          for (let k = ck - r; k <= ck + r; k++) {
            if (Math.max(Math.abs(i - ci), Math.abs(j - cj), Math.abs(k - ck)) !== r) continue;
            const list = this.cells.get(TriangleGrid.key(i, j, k));
            if (!list) continue;
            for (const n of list) {
              if (this.stamp[n] === q) continue;
              this.stamp[n] = q;
              const c = closestOnTriangle(x, y, z, t, n * 9);
              const d = Math.hypot(c[0] - x, c[1] - y, c[2] - z);
              if (d <= limit && (!best || d < best.d)) best = { d, p: c };
            }
          }
    }
    return best;
  }
}

function gridOf(m: Mesh, maxDist: number): TriangleGrid {
  const b = bounds(m);
  const size = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
  // About 1 mm cells, coarser for large parts so the grid stays small.
  return new TriangleGrid(m, Math.max(1, size / 96, maxDist / 4));
}

/** Each distinct vertex of a mesh once. */
function* vertices(m: Mesh): Generator<Vec3> {
  const seen = new Set<string>();
  const t = m.triangles;
  for (let v = 0; v < m.count * 3; v++) {
    const x = t[v * 3]!;
    const y = t[v * 3 + 1]!;
    const z = t[v * 3 + 2]!;
    const key = `${x},${y},${z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    yield [x, y, z];
  }
}

/** Vertices of `p` to the triangles of `q`. */
function oneWay(p: Mesh, q: TriangleGrid, maxDist: number, best: Nearest | undefined, swap: boolean) {
  for (const [x, y, z] of vertices(p)) {
    const c = q.closest(x, y, z, Math.min(maxDist, best?.distance ?? Infinity));
    if (c && (!best || c.d < best.distance)) {
      best = swap ? { distance: c.d, a: c.p, b: [x, y, z] } : { distance: c.d, a: [x, y, z], b: c.p };
    }
  }
  return best;
}

/** The nearest points of two meshes, or undefined when they are farther apart than `maxDist`. */
export function nearest(a: Mesh, b: Mesh, maxDist: number): Nearest | undefined {
  if (boxGap(bounds(a), bounds(b)) > maxDist) return undefined;
  const best = oneWay(a, gridOf(b, maxDist), maxDist, undefined, false);
  return oneWay(b, gridOf(a, maxDist), maxDist, best, true);
}

/** Where two meshes lie on each other: one plane of contact, its area in mm² and its box. */
export interface ContactPatch {
  area: number;
  min: Vec3;
  max: Vec3;
}

type P2 = [number, number];

/** The part of convex polygon `poly` inside the counter-clockwise triangle `tri` (Sutherland–Hodgman). */
function clip(poly: P2[], tri: P2[]): P2[] {
  let out = poly;
  for (let e = 0; e < 3 && out.length; e++) {
    const [ax, ay] = tri[e]!;
    const [bx, by] = tri[(e + 1) % 3]!;
    const side = (p: P2) => (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax);
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const p = input[i]!;
      const q = input[(i + 1) % input.length]!;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
  }
  return out;
}

const area2 = (poly: P2[]) => {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
};

function normal(t: Float32Array, o: number): { n: Vec3; area: number } {
  const ux = t[o + 3]! - t[o]!;
  const uy = t[o + 4]! - t[o + 1]!;
  const uz = t[o + 5]! - t[o + 2]!;
  const vx = t[o + 6]! - t[o]!;
  const vy = t[o + 7]! - t[o + 1]!;
  const vz = t[o + 8]! - t[o + 2]!;
  const n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const len = Math.hypot(n[0], n[1], n[2]);
  return { n: len ? [n[0] / len, n[1] / len, n[2] / len] : [0, 0, 0], area: len / 2 };
}

/**
 * The faces where two meshes lie on each other: triangles of `a` and `b` in one plane (within
 * `eps`) that face each other, clipped against each other. Needed because OpenSCAD's intersection
 * keeps a contact face only when both faces coincide; a face that covers part of another leaves an
 * empty result (Manifold, verified with OpenSCAD 2026.10). One patch per plane, largest first.
 */
export function contactPatches(a: Mesh, b: Mesh, eps = 1e-3): ContactPatch[] {
  if (boxGap(bounds(a), bounds(b)) > eps) return [];
  const grid = gridOf(b, eps);
  const ta = a.triangles;
  const tb = b.triangles;
  const planes = new Map<string, ContactPatch>();
  const nb = Array.from({ length: b.count }, (_, i) => normal(tb, i * 9));
  for (let i = 0; i < a.count; i++) {
    const o = i * 9;
    const na = normal(ta, o);
    if (na.area < 1e-9) continue;
    const lo: Vec3 = [0, 1, 2].map((k) => Math.min(ta[o + k]!, ta[o + 3 + k]!, ta[o + 6 + k]!) - eps) as Vec3;
    const hi: Vec3 = [0, 1, 2].map((k) => Math.max(ta[o + k]!, ta[o + 3 + k]!, ta[o + 6 + k]!) + eps) as Vec3;
    // Drop the axis the face points along most; the other two span the plane.
    const n = na.n;
    const drop =
      Math.abs(n[0]) > Math.abs(n[1])
        ? Math.abs(n[0]) > Math.abs(n[2])
          ? 0
          : 2
        : Math.abs(n[1]) > Math.abs(n[2])
          ? 1
          : 2;
    const [u, v] = [0, 1, 2].filter((k) => k !== drop) as [number, number];
    const flat = (t: Float32Array, at: number): P2[] => [
      [t[at + u]!, t[at + v]!],
      [t[at + 3 + u]!, t[at + 3 + v]!],
      [t[at + 6 + u]!, t[at + 6 + v]!],
    ];
    const poly = flat(ta, o);
    if (area2(poly) < 0) poly.reverse();
    for (const j of grid.within(lo, hi)) {
      const m = nb[j]!;
      // Facing each other: opposite normals, within about 0.8°.
      if (m.area < 1e-9 || n[0] * m.n[0] + n[1] * m.n[1] + n[2] * m.n[2] > -0.9999) continue;
      const ob = j * 9;
      const onPlane = [0, 3, 6].every(
        (c) =>
          Math.abs(
            m.n[0] * (ta[o + c]! - tb[ob]!) +
              m.n[1] * (ta[o + c + 1]! - tb[ob + 1]!) +
              m.n[2] * (ta[o + c + 2]! - tb[ob + 2]!),
          ) <= eps,
      );
      if (!onPlane) continue;
      const tri = flat(tb, ob);
      if (area2(tri) < 0) tri.reverse();
      const piece = clip(poly, tri);
      const a2 = piece.length >= 3 ? Math.abs(area2(piece)) : 0;
      if (a2 < 1e-9) continue;
      // Back to 3D on the plane of the face of `a`.
      const d = n[0] * ta[o]! + n[1] * ta[o + 1]! + n[2] * ta[o + 2]!;
      const key = `${n.map((c) => Math.round(c * 1000)).join(",")}|${Math.round(d * 100)}`;
      const patch = planes.get(key) ?? {
        area: 0,
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
      };
      patch.area += a2 / Math.abs(n[drop]!);
      for (const p of piece) {
        const q: Vec3 = [0, 0, 0];
        q[u] = p[0];
        q[v] = p[1];
        q[drop] = (d - n[u]! * p[0] - n[v]! * p[1]) / n[drop]!;
        for (let k = 0; k < 3; k++) {
          if (q[k]! < patch.min[k]!) patch.min[k] = q[k]!;
          if (q[k]! > patch.max[k]!) patch.max[k] = q[k]!;
        }
      }
      planes.set(key, patch);
    }
  }
  return [...planes.values()].sort((x, y) => y.area - x.area);
}
