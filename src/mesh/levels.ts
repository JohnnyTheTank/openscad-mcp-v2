/**
 * Where the top and bottom views change shade. A view along Z gives every horizontal face the same
 * shade, so the views colour the model in height bands. Bands of equal height hid shallow features:
 * 2 mm magnet holes in a 46 mm bin fell into the band of the bottom face (benchmark 2026-12-06).
 * So the bands follow the heights of the horizontal faces: two faces at different heights get
 * different shades, however close, and only the tall stretches between them are split evenly.
 */
import type { Mesh } from "./stl.js";

/** At most this many bands; the levels with the most horizontal area are kept first. */
export const MAX_BANDS = 16;
/** Bands are split while they are taller than 1/12 of the model. */
const EVEN_BANDS = 12;
/** Faces within 1° of horizontal, and heights within this distance, form one level. */
const FLAT = Math.cos((1 * Math.PI) / 180);
const LEVEL_EPS = 0.05;
/** Cuts are moved off round heights, so no face lies on one. */
const CUT_OFFSET = 0.0137;

/** A height where the shade changes; `step` is how much: 1 between two levels of faces, less inside a tall stretch. */
export interface Cut {
  z: number;
  step: number;
}
/** Shade step of an even split, against 1 for a cut between two levels of horizontal faces. */
const SPLIT_STEP = 0.35;

/** Heights between two stops; `between` when both ends are levels of horizontal faces. */
interface Stretch {
  lo: number;
  hi: number;
  between: boolean;
  cuts: number;
}

export interface Level {
  z: number;
  /** Horizontal area at this height in mm², faces up and down together. */
  area: number;
}

/** The heights of the model's horizontal faces, lowest first. */
export function flatLevels(mesh: Mesh): Level[] {
  const t = mesh.triangles;
  const found: Level[] = [];
  for (let k = 0; k < mesh.count; k++) {
    const o = k * 9;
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
    if (len === 0 || Math.abs(nz) / len < FLAT) continue;
    found.push({ z: (t[o + 2]! + t[o + 5]! + t[o + 8]!) / 3, area: len / 2 });
  }
  found.sort((a, b) => a.z - b.z);
  const levels: Level[] = [];
  for (const f of found) {
    const last = levels.at(-1);
    if (last && f.z - last.z <= LEVEL_EPS) {
      last.z = (last.z * last.area + f.z * f.area) / (last.area + f.area);
      last.area += f.area;
    } else levels.push({ ...f });
  }
  return levels;
}

/**
 * The heights at which the bands change, lowest first. Every stretch between two levels of
 * horizontal faces (the largest levels when there are too many) gets at least one cut and one full
 * shade step in all; tall stretches are split evenly while there is room, those between levels into
 * smaller steps, those at the ends of the model (a dome, a cone) in steps of SPLIT_STEP. Without a
 * mesh, or without horizontal faces, 12 even bands.
 */
export function bandCuts(minZ: number, maxZ: number, mesh?: Mesh): Cut[] {
  const height = Math.max(maxZ - minZ, 1e-3);
  const even = height / EVEN_BANDS;
  let levels = mesh ? flatLevels(mesh) : [];
  if (levels.length > MAX_BANDS) {
    levels = [...levels]
      .sort((a, b) => b.area - a.area)
      .slice(0, MAX_BANDS)
      .sort((a, b) => a.z - b.z);
  }
  const stops = [minZ, ...levels.map((l) => l.z), maxZ];
  const isLevel = (k: number) => k > 0 && k < stops.length - 1;
  const stretches: Stretch[] = [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const [lo, hi] = [stops[i]!, stops[i + 1]!];
    if (hi - lo <= LEVEL_EPS) continue;
    const between = isLevel(i) && isLevel(i + 1);
    stretches.push({ lo, hi, between, cuts: between ? 1 : 0 });
  }
  // More cuts where the bands are tallest, while there is room.
  let total = stretches.reduce((n, s) => n + s.cuts, 0);
  while (total + 1 < MAX_BANDS) {
    let widest: Stretch | undefined;
    const band = (s: Stretch) => (s.hi - s.lo) / (s.cuts + 1);
    for (const s of stretches) if (!widest || band(s) > band(widest)) widest = s;
    if (!widest || band(widest) <= even * 1.01) break;
    widest.cuts++;
    total++;
  }
  const anyLevels = stretches.some((s) => s.between);
  return stretches.flatMap((s) =>
    Array.from({ length: s.cuts }, (_, k) => ({
      z: s.lo + ((s.hi - s.lo) * (k + 1)) / (s.cuts + 1) + CUT_OFFSET,
      step: s.between ? 1 / s.cuts : anyLevels ? SPLIT_STEP : 1,
    })),
  );
}
