/**
 * Measurements on a triangle mesh along axis-parallel lines: where the line runs through material
 * and where through air. Wall thickness, gaps between parts and hole sizes are read off these
 * segments, which is more exact than judging them from an image.
 *
 * Crossings are counted with their direction (winding number), so overlapping bodies stay solid.
 * The line is moved by a few hundredths of a micrometre so that it does not run exactly along an
 * edge or through a vertex, where a crossing would be counted twice or not at all; that offset is
 * far below what a printer resolves.
 */
import type { Mesh } from "./stl.js";

export type Axis = "x" | "y" | "z";
export type Vec3 = [number, number, number];

export interface Segment {
  kind: "solid" | "empty";
  /** Start and end on the line's axis, in mm. */
  from: number;
  to: number;
}

export const AXES: Record<Axis, [number, number, number]> = {
  // [axis, u, v] with (u, v, axis) cyclic, so the projected orientation is the normal's sign.
  x: [0, 1, 2],
  y: [1, 2, 0],
  z: [2, 0, 1],
};
const JITTER_U = 1.234567e-5;
const JITTER_V = 0.7654321e-5;
/** Crossings closer than this (mm) are one place. */
const SAME = 1e-6;

/** The line's position across its axis, moved off edges and vertices; candidate lookups use it too. */
export function jittered(through: Vec3, axis: Axis): [number, number] {
  const [, u, v] = AXES[axis];
  return [through[u]! + JITTER_U, through[v]! + JITTER_V];
}

/**
 * The solid and empty stretches of the line through `through` along `axis`, from the first
 * surface it crosses to the last. Empty when the line misses the model. `candidates` limits the
 * triangles tested to those that can be hit (a grid lookup, src/mesh/thickness.ts).
 */
export function lineSegments(
  mesh: Mesh,
  through: Vec3,
  axis: Axis,
  candidates?: ArrayLike<number>,
): Segment[] {
  const [a, u, v] = AXES[axis];
  const [pu, pv] = jittered(through, axis);
  const t = mesh.triangles;
  const hits: { at: number; delta: number }[] = [];
  const n = candidates ? candidates.length : mesh.count;
  for (let k = 0; k < n; k++) {
    const i = candidates ? candidates[k]! : k;
    const o = i * 9;
    const au = t[o + u]!;
    const av = t[o + v]!;
    const bu = t[o + 3 + u]!;
    const bv = t[o + 3 + v]!;
    const cu = t[o + 6 + u]!;
    const cv = t[o + 6 + v]!;
    // Twice the signed projected area = the triangle normal's component along the axis.
    const area = (bu - au) * (cv - av) - (bv - av) * (cu - au);
    if (area === 0) continue;
    const w0 = (bu - pu) * (cv - pv) - (bv - pv) * (cu - pu);
    const w1 = (cu - pu) * (av - pv) - (cv - pv) * (au - pu);
    const w2 = (au - pu) * (bv - pv) - (av - pv) * (bu - pu);
    const inside = area > 0 ? w0 >= 0 && w1 >= 0 && w2 >= 0 : w0 <= 0 && w1 <= 0 && w2 <= 0;
    if (!inside) continue;
    const at = (w0 * t[o + a]! + w1 * t[o + 3 + a]! + w2 * t[o + 6 + a]!) / area;
    // An outward normal along +axis means the line leaves the body there.
    hits.push({ at, delta: area > 0 ? -1 : 1 });
  }
  if (hits.length === 0) return [];
  hits.sort((p, q) => p.at - q.at);

  const segments: Segment[] = [];
  let winding = 0;
  let i = 0;
  while (i < hits.length) {
    const at = hits[i]!.at;
    while (i < hits.length && hits[i]!.at - at < SAME) winding += hits[i++]!.delta;
    const next = hits[i]?.at;
    if (next === undefined) break;
    const kind = winding > 0 ? "solid" : "empty";
    const last = segments[segments.length - 1];
    if (last && last.kind === kind) last.to = next;
    else segments.push({ kind, from: at, to: next });
  }
  // A line that only grazes the model yields air on both ends; trim to the material.
  while (segments[0]?.kind === "empty") segments.shift();
  while (segments[segments.length - 1]?.kind === "empty") segments.pop();
  return segments;
}

/** Closer than this (mm) to a surface, a point is reported as on the surface. */
const SURFACE = 1e-3;

/** Whether a point lies in material, in air, or on a surface. */
export function pointState(mesh: Mesh, at: Vec3): "solid" | "empty" | "surface" {
  const z = at[2];
  for (const s of lineSegments(mesh, at, "z")) {
    if (Math.abs(z - s.from) < SURFACE || Math.abs(z - s.to) < SURFACE) return "surface";
    if (z > s.from && z < s.to) return s.kind;
  }
  return "empty";
}
