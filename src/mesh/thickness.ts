/**
 * Wall thickness sampled over the surface: from points spread over the faces by area, a ray runs
 * into the material against the face normal, and the distance to the surface it leaves through is
 * the wall there. This is the usual "thickness" check of slicers and mesh tools; it reads curved
 * surfaces on their facets and is a sample, so a thin spot smaller than the sample spacing can be
 * missed. Points are picked at fixed steps of the cumulative area, so the same mesh always gives
 * the same result.
 */
import { TriangleGrid } from "./distance.js";
import type { Vec3 } from "./probe.js";
import type { Mesh } from "./stl.js";

export interface WallSample {
  /** mm */
  thickness: number;
  /** Where the ray starts, on the surface. */
  at: Vec3;
}

export interface WallReport {
  /** Rays that found the far side of the wall. */
  samples: number;
  thinnest?: WallSample;
  /** Walls thinner than this (mm) count as thin. */
  limit: number;
  /** Share of the sampled surface on walls thinner than `limit`, 0 … 1. */
  thinShare: number;
  /** Up to 3 thin places, at least PLACE_MM apart, thinnest first. */
  thinPlaces: WallSample[];
}

/** The ray starts this far inside the surface (mm), so it does not hit its own face. */
const INSET = 1e-4;
/** Thin places closer than this (mm) are one place. */
const PLACE_MM = 5;
/** Rays stop after this length (mm): a wall that thick is not thin. */
export const MAX_WALL_MM = 50;

/** Möller–Trumbore: distance along the ray to triangle `n`, or Infinity. */
function hit(t: Float32Array, n: number, o: Vec3, d: Vec3): number {
  const b = n * 9;
  const e1x = t[b + 3]! - t[b]!,
    e1y = t[b + 4]! - t[b + 1]!,
    e1z = t[b + 5]! - t[b + 2]!;
  const e2x = t[b + 6]! - t[b]!,
    e2y = t[b + 7]! - t[b + 1]!,
    e2z = t[b + 8]! - t[b + 2]!;
  const px = d[1] * e2z - d[2] * e2y,
    py = d[2] * e2x - d[0] * e2z,
    pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return Infinity;
  const inv = 1 / det;
  const sx = o[0] - t[b]!,
    sy = o[1] - t[b + 1]!,
    sz = o[2] - t[b + 2]!;
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return Infinity;
  const qx = sy * e1z - sz * e1y,
    qy = sz * e1x - sx * e1z,
    qz = sx * e1y - sy * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return Infinity;
  const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return dist > 0 ? dist : Infinity;
}

/**
 * Samples the wall thickness at up to `samples` points. `skip` marks triangles to leave out, such
 * as the faces of bodies without volume (contact faces).
 */
export function wallThickness(
  mesh: Mesh,
  opts: { samples?: number; limit?: number; skip?: (triangle: number) => boolean } = {},
): WallReport {
  const limit = opts.limit ?? 0.8;
  const want = opts.samples ?? 500;
  const report: WallReport = { samples: 0, limit, thinShare: 0, thinPlaces: [] };
  if (want === 0) return report;
  const t = mesh.triangles;

  const cumulative = new Float64Array(mesh.count);
  let total = 0;
  for (let n = 0; n < mesh.count; n++) {
    if (!opts.skip?.(n)) {
      const o = n * 9;
      const ax = t[o + 3]! - t[o]!,
        ay = t[o + 4]! - t[o + 1]!,
        az = t[o + 5]! - t[o + 2]!;
      const bx = t[o + 6]! - t[o]!,
        by = t[o + 7]! - t[o + 1]!,
        bz = t[o + 8]! - t[o + 2]!;
      total += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
    }
    cumulative[n] = total;
  }
  if (total === 0) return report;

  let size = 0;
  for (let a = 0; a < 3; a++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = a; i < t.length; i += 3) {
      if (t[i]! < lo) lo = t[i]!;
      if (t[i]! > hi) hi = t[i]!;
    }
    size = Math.max(size, hi - lo);
  }
  const grid = new TriangleGrid(mesh, Math.max(0.5, size / 128));

  const found: WallSample[] = [];
  for (let k = 0; k < want; k++) {
    // The k-th point at an even step of the cumulative area, so large faces get several points.
    const target = ((k + 0.5) / want) * total;
    let lo = 0;
    let hi = mesh.count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid]! < target) lo = mid + 1;
      else hi = mid;
    }
    const n = lo;
    const o = n * 9;
    const ax = t[o + 3]! - t[o]!,
      ay = t[o + 4]! - t[o + 1]!,
      az = t[o + 5]! - t[o + 2]!;
    const bx = t[o + 6]! - t[o]!,
      by = t[o + 7]! - t[o + 1]!,
      bz = t[o + 8]! - t[o + 2]!;
    const nx = ay * bz - az * by,
      ny = az * bx - ax * bz,
      nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0) continue;
    const d: Vec3 = [-nx / len, -ny / len, -nz / len];
    // A point inside the triangle from a low-discrepancy sequence, kept off its edges.
    const r1 = 0.05 + 0.9 * ((k * 0.6180339887) % 1);
    const r2 = 0.05 + 0.9 * ((k * 0.7548776662) % 1);
    const s1 = Math.sqrt(r1);
    const wb = s1 * (1 - r2);
    const wc = s1 * r2;
    const c: Vec3 = [t[o]! + wb * ax + wc * bx, t[o + 1]! + wb * ay + wc * by, t[o + 2]! + wb * az + wc * bz];
    const start: Vec3 = [c[0] + d[0] * INSET, c[1] + d[1] * INSET, c[2] + d[2] * INSET];
    // March along the ray cell by cell; a hit at distance x lies in the chunk that holds x, so the
    // search ends once the nearest hit so far lies behind the chunks searched.
    let best = Infinity;
    for (let s = 0; s < MAX_WALL_MM && best > s; s += grid.h) {
      const e = Math.min(s + grid.h, MAX_WALL_MM);
      const p0 = [0, 1, 2].map((a) => start[a]! + d[a]! * s);
      const p1 = [0, 1, 2].map((a) => start[a]! + d[a]! * e);
      const lo = [0, 1, 2].map((a) => Math.min(p0[a]!, p1[a]!) - 1e-6) as Vec3;
      const hi = [0, 1, 2].map((a) => Math.max(p0[a]!, p1[a]!) + 1e-6) as Vec3;
      for (const m of grid.within(lo, hi)) {
        if (m === n || opts.skip?.(m)) continue;
        const dist = hit(t, m, start, d);
        if (dist < best) best = dist;
      }
    }
    if (best > MAX_WALL_MM) continue;
    found.push({ thickness: best + INSET, at: c });
  }

  report.samples = found.length;
  if (found.length === 0) return report;
  found.sort((p, q) => p.thickness - q.thickness);
  report.thinnest = found[0];
  const thin = found.filter((f) => f.thickness < limit);
  report.thinShare = thin.length / found.length;
  for (const f of thin) {
    if (report.thinPlaces.length >= 3) break;
    if (
      report.thinPlaces.every(
        (p) => Math.hypot(...([0, 1, 2].map((a) => p.at[a]! - f.at[a]!) as Vec3)) >= PLACE_MM,
      )
    )
      report.thinPlaces.push(f);
  }
  return report;
}
