/**
 * Overhangs: faces that point down more steeply than a printer can build without something under
 * them. A face counts when its angle from vertical exceeds the limit (45° by default, the rule of
 * the guidelines) and it does not lie on the bed. Faces that share a vertex form one region, so a
 * ceiling made of many triangles, or the top of a horizontal hole, is reported once.
 *
 * Nothing here decides whether a region needs supports: a flat region between two walls is a
 * bridge, the top of a small hole prints, a ledge sticking out does not. The region's extent and
 * narrowest width let the model judge which it is.
 *
 * One kind is set apart: a region whose mean width (2 · area / boundary length) is at most
 * STEP_MM. That is a ledge narrower than half an extrusion line, such as each stair of a chamfer
 * built from stacked offsets; the line below carries it, so it is a step, not an overhang. So is a
 * region that ends within FIRST_LAYER_MM of the bed: the first layer is pressed onto the bed there.
 */
import type { Mesh } from "./stl.js";

export interface OverhangRegion {
  /** Area in mm². */
  area: number;
  min: [number, number, number];
  max: [number, number, number];
  /** The smaller of the region's X and Y extent in mm: the span of a bridge, the width of a ledge. */
  narrowest: number;
  /** Steepest face, in degrees from vertical (90 = a horizontal ceiling). */
  maxAngle: number;
  /** Every face is horizontal (within 1°): a ceiling or the underside of a ledge. */
  flat: boolean;
  triangles: number;
  /** 2 · area / boundary length in mm: the width of a strip, about half the side of a square. */
  meanWidth: number;
  /** Index of the body (MeshCheck.bodies) the region belongs to, when bodies were given. */
  body?: number;
}

export interface OverhangReport {
  limitDeg: number;
  /** Largest first; without steps. */
  regions: OverhangRegion[];
  /** Area of `regions` in mm². */
  totalArea: number;
  /** Ledges narrower than STEP_MM or within the first layer: printed on the line below or the bed. */
  steps: { count: number; area: number; maxZ: number };
}

/** Ledges at most this wide (mm) rest on the extrusion line below: half a 0.4 mm line. */
export const STEP_MM = 0.2;
/** Regions that end this close above the bed (mm) lie within the first layer, which is laid onto the bed. */
export const FIRST_LAYER_MM = 0.3;

export interface OverhangOptions {
  /** Body index per triangle (MeshCheck.bodyOf); regions then name their body. */
  bodyOf?: Int32Array;
  /** Triangles of these bodies are left out (faces where parts only touch). */
  skipBody?: (body: number) => boolean;
}

/** Faces within this height of the lowest point lie on the bed. */
const BED_EPS = 0.01;
/** Vertices closer than this (mm) are one vertex when faces are joined into regions. */
const GRID = 1e-4;
/** A few tenths of a degree of tolerance, so a 45° chamfer is not reported at a 45° limit. */
const TOLERANCE_DEG = 0.5;

export function findOverhangs(mesh: Mesh, limitDeg = 45, opts: OverhangOptions = {}): OverhangReport {
  const t = mesh.triangles;
  let minZ = Infinity;
  for (let i = 2; i < t.length; i += 3) if (t[i]! < minZ) minZ = t[i]!;
  // A face is an overhang when -n_z > sin(limit): its angle from vertical is larger than the limit.
  const threshold = Math.sin(((limitDeg + TOLERANCE_DEG) * Math.PI) / 180);

  const picked: { tri: number; area: number; angle: number }[] = [];
  for (let k = 0; k < mesh.count; k++) {
    if (opts.skipBody && opts.bodyOf && opts.skipBody(opts.bodyOf[k]!)) continue;
    const o = k * 9;
    const ax = t[o]!,
      ay = t[o + 1]!,
      az = t[o + 2]!;
    const bx = t[o + 3]! - ax,
      by = t[o + 4]! - ay,
      bz = t[o + 5]! - az;
    const cx = t[o + 6]! - ax,
      cy = t[o + 7]! - ay,
      cz = t[o + 8]! - az;
    const nx = by * cz - bz * cy;
    const ny = bz * cx - bx * cz;
    const nz = bx * cy - by * cx;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0 || -nz / len <= threshold) continue;
    if (Math.max(az, t[o + 5]!, t[o + 8]!) <= minZ + BED_EPS) continue;
    const angle = (Math.asin(Math.min(1, -nz / len)) * 180) / Math.PI;
    picked.push({ tri: k, area: len / 2, angle });
  }

  // Union-find over the picked faces, joined through shared vertices.
  const parent = picked.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const owner = new Map<string, number>();
  const keys: string[][] = [];
  picked.forEach((p, i) => {
    keys[i] = [];
    for (let v = 0; v < 3; v++) {
      const o = p.tri * 9 + v * 3;
      const key = `${Math.round(t[o]! / GRID)},${Math.round(t[o + 1]! / GRID)},${Math.round(t[o + 2]! / GRID)}`;
      keys[i]!.push(key);
      const seen = owner.get(key);
      if (seen === undefined) owner.set(key, i);
      else {
        const a = find(seen);
        const b = find(i);
        if (a !== b) parent[a] = b;
      }
    }
  });

  const groups = new Map<number, OverhangRegion>();
  picked.forEach((p, i) => {
    const root = find(i);
    let r = groups.get(root);
    if (!r) {
      r = {
        area: 0,
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
        narrowest: 0,
        maxAngle: 0,
        flat: true,
        triangles: 0,
        meanWidth: 0,
        ...(opts.bodyOf ? { body: opts.bodyOf[p.tri]! } : {}),
      };
      groups.set(root, r);
    }
    r.area += p.area;
    r.triangles++;
    r.maxAngle = Math.max(r.maxAngle, p.angle);
    if (p.angle < 89) r.flat = false;
    for (let v = 0; v < 3; v++) {
      for (let a = 0; a < 3; a++) {
        const value = t[p.tri * 9 + v * 3 + a]!;
        if (value < r.min[a]!) r.min[a] = value;
        if (value > r.max[a]!) r.max[a] = value;
      }
    }
  });

  // Boundary of each region: edges used by one of its faces only.
  const edgeUse = new Map<string, { root: number; count: number; length: number }>();
  picked.forEach((p, i) => {
    const root = find(i);
    for (let e = 0; e < 3; e++) {
      const a = keys[i]![e]!;
      const b = keys[i]![(e + 1) % 3]!;
      if (a === b) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const used = edgeUse.get(key);
      if (used) used.count++;
      else {
        const o1 = p.tri * 9 + e * 3;
        const o2 = p.tri * 9 + ((e + 1) % 3) * 3;
        const length = Math.hypot(t[o2]! - t[o1]!, t[o2 + 1]! - t[o1 + 1]!, t[o2 + 2]! - t[o1 + 2]!);
        edgeUse.set(key, { root, count: 1, length });
      }
    }
  });
  const boundary = new Map<number, number>();
  for (const e of edgeUse.values()) {
    if (e.count === 1) boundary.set(e.root, (boundary.get(e.root) ?? 0) + e.length);
  }

  const all = [...groups.entries()].map(([root, r]) => {
    const edge = boundary.get(root) ?? 0;
    return {
      ...r,
      narrowest: Math.min(r.max[0] - r.min[0], r.max[1] - r.min[1]),
      meanWidth: edge > 0 ? (2 * r.area) / edge : 0,
    };
  });
  const isStep = (r: OverhangRegion) => r.meanWidth <= STEP_MM || r.max[2] <= minZ + FIRST_LAYER_MM;
  const regions = all.filter((r) => !isStep(r)).sort((a, b) => b.area - a.area);
  const stepList = all.filter(isStep);
  return {
    limitDeg,
    regions,
    totalArea: regions.reduce((s, r) => s + r.area, 0),
    steps: {
      count: stepList.length,
      area: stepList.reduce((s, r) => s + r.area, 0),
      maxZ: stepList.reduce((m, r) => Math.max(m, r.max[2]), 0),
    },
  };
}
