/**
 * Print orientations: the rendered mesh turned in memory so each of its six sides faces the bed,
 * with the overhangs, the area that lies on the bed and the height in each. No new render: the
 * mesh is rotated like OpenSCAD's `rotate()` would, a quarter or half turn around X or Y.
 */
import { findOverhangs, type OverhangReport } from "./overhang.js";
import type { Mesh } from "./stl.js";

export interface Orientation {
  id: string;
  /** Which side of the model as written lies on the bed. */
  label: string;
  /** The `rotate()` that turns the model as written into this orientation. */
  rotate: [number, number, number];
}

/**
 * rotate([90, 0, 0]) maps (x, y, z) to (x, −z, y): the −Y side ends up at the bottom; rotate([0, 90, 0])
 * maps it to (z, y, −x): the +X side ends up at the bottom.
 */
export const ORIENTATIONS: Orientation[] = [
  { id: "as-written", label: "as written (bottom on the bed)", rotate: [0, 0, 0] },
  { id: "top-down", label: "upside down (top on the bed)", rotate: [180, 0, 0] },
  { id: "front-down", label: "front (−Y side) on the bed", rotate: [90, 0, 0] },
  { id: "back-down", label: "back (+Y side) on the bed", rotate: [-90, 0, 0] },
  { id: "left-down", label: "left (−X side) on the bed", rotate: [0, -90, 0] },
  { id: "right-down", label: "right (+X side) on the bed", rotate: [0, 90, 0] },
];

/** The mesh turned by a rotate() with quarter turns around one axis at most. */
export function rotateMesh(mesh: Mesh, [rx, ry]: [number, number, number]): Mesh {
  const out = new Float32Array(mesh.triangles.length);
  const t = mesh.triangles;
  const cx = Math.round(Math.cos((rx * Math.PI) / 180));
  const sx = Math.round(Math.sin((rx * Math.PI) / 180));
  const cy = Math.round(Math.cos((ry * Math.PI) / 180));
  const sy = Math.round(Math.sin((ry * Math.PI) / 180));
  for (let i = 0; i < t.length; i += 3) {
    const x = t[i]!;
    const y = t[i + 1]!;
    const z = t[i + 2]!;
    // Around X first, then around Y, as OpenSCAD applies rotate([x, y, 0]).
    const y1 = cx * y - sx * z;
    const z1 = sx * y + cx * z;
    out[i] = cy * x + sy * z1;
    out[i + 1] = y1;
    out[i + 2] = -sy * x + cy * z1;
  }
  return { triangles: out, count: mesh.count };
}

/** Faces within this height of the lowest point, facing down within ~1°, lie on the bed. */
const BED_EPS = 0.01;
const DOWN = Math.cos((1 * Math.PI) / 180);

export interface OrientationResult extends Orientation {
  overhangs: OverhangReport;
  /** Area in mm² that lies flat on the bed. */
  bedArea: number;
  /** Extent in mm: [x, y, z]. */
  size: [number, number, number];
}

export function bedContact(mesh: Mesh): number {
  const t = mesh.triangles;
  let minZ = Infinity;
  for (let i = 2; i < t.length; i += 3) if (t[i]! < minZ) minZ = t[i]!;
  let area = 0;
  for (let k = 0; k < mesh.count; k++) {
    const o = k * 9;
    if (Math.max(t[o + 2]!, t[o + 5]!, t[o + 8]!) > minZ + BED_EPS) continue;
    const ax = t[o + 3]! - t[o]!,
      ay = t[o + 4]! - t[o + 1]!,
      az = t[o + 5]! - t[o + 2]!;
    const bx = t[o + 6]! - t[o]!,
      by = t[o + 7]! - t[o + 1]!,
      bz = t[o + 8]! - t[o + 2]!;
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 0 && -nz / len >= DOWN) area += len / 2;
  }
  return area;
}

function extent(mesh: Mesh): [number, number, number] {
  const t = mesh.triangles;
  const size: [number, number, number] = [0, 0, 0];
  for (let a = 0; a < 3; a++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = a; i < t.length; i += 3) {
      if (t[i]! < lo) lo = t[i]!;
      if (t[i]! > hi) hi = t[i]!;
    }
    size[a] = hi - lo;
  }
  return size;
}

/** Overhangs within this share (or 1 mm²) of the least are as good. */
const SAME_SHARE = 0.05;

/**
 * Every orientation, the one with the least overhang area first; between orientations within 5 %
 * (or 1 mm²) of each other, the one with more area on the bed, then the lower one, goes first.
 */
export function compareOrientations(mesh: Mesh, limitDeg = 45): OrientationResult[] {
  const results = ORIENTATIONS.map((o) => {
    const turned = rotateMesh(mesh, o.rotate);
    return {
      ...o,
      overhangs: findOverhangs(turned, limitDeg),
      bedArea: bedContact(turned),
      size: extent(turned),
    };
  });
  const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, SAME_SHARE * Math.min(a, b));
  return results.sort((a, b) => {
    const oa = a.overhangs.totalArea;
    const ob = b.overhangs.totalArea;
    if (!same(oa, ob)) return oa - ob;
    if (!same(a.bedArea, b.bedArea)) return b.bedArea - a.bedArea;
    return a.size[2] - b.size[2];
  });
}
