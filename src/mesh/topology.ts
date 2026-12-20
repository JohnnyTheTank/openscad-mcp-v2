/**
 * Mesh checks on the written file, independent of how OpenSCAD built it: whether the surface is
 * closed, which edges are shared by more than two faces, the volume, and the separate bodies.
 *
 * OpenSCAD reports closedness only for the result of a boolean operation (a lone polyhedron or
 * extrusion comes back unchecked), and Manifold writes an edge where two bodies only touch twice,
 * with its own vertex copies. So vertices are first welded by position, then every edge is paired:
 * a closed surface uses each edge exactly twice, in opposite directions.
 */
import { pointState } from "./probe.js";
import type { Mesh } from "./stl.js";

export type Vec3 = [number, number, number];

/** Vertices closer than this (mm) are one vertex. */
const GRID = 1e-4;
/** A body thinner than this on average (mm) is a face, not a volume: touching parts, a skin. */
export const SHEET_MM = 1e-3;
/** At most this many places are listed for non-manifold edges. */
const MAX_PLACES = 3;
/** Point-in-solid tests for hollow spaces that lie in more than one body's box; past this, the smallest box wins. */
const MAX_VOID_TESTS = 200;

export interface Body {
  /**
   * Signed volume in mm³; negative when the faces point inwards. Closed hollow spaces inside a body
   * are part of it (their inner surface counts here with its negative volume), not bodies of their own.
   */
  volume: number;
  /** Surface area in mm². */
  area: number;
  min: Vec3;
  max: Vec3;
  triangles: number;
  /** Mean thickness below SHEET_MM: two faces lying on each other, not a volume. */
  sheet: boolean;
}

export interface EdgePlace {
  /** Edges in this place. */
  edges: number;
  min: Vec3;
  max: Vec3;
}

export interface MeshCheck {
  /** Every edge is used by an even number of faces, half in each direction: no hole, no flipped face. */
  closed: boolean;
  /** Edges used by one face only: holes in the surface. */
  openEdges: number;
  /** Edges whose two faces run the same way: one of them is turned inside out. */
  flippedEdges: number;
  /** Edges used by 4, 6 … faces: bodies that touch along an edge or at a corner only. */
  nonManifoldEdges: number;
  nonManifoldPlaces: EdgePlace[];
  /** Triangles without area. */
  degenerate: number;
  /** Total signed volume in mm³. */
  volume: number;
  area: number;
  /** Connected pieces of the surface, largest volume first. */
  bodies: Body[];
  /** Index into `bodies` for every triangle. */
  bodyOf: Int32Array;
  vertices: number;
  triangles: number;
}

class UnionFind {
  parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(i: number): number {
    const p = this.parent;
    while (p[i] !== i) {
      p[i] = p[p[i]!]!;
      i = p[i]!;
    }
    return i;
  }
  join(a: number, b: number) {
    const x = this.find(a);
    const y = this.find(b);
    if (x !== y) this.parent[x] = y;
  }
}

/** Ids for vertex positions, welded on a 0.1 µm grid. */
function weld(mesh: Mesh): { ids: Int32Array; points: Float64Array; count: number } {
  const t = mesh.triangles;
  const ids = new Int32Array(mesh.count * 3);
  const index = new Map<string, number>();
  const points: number[] = [];
  for (let v = 0; v < mesh.count * 3; v++) {
    const x = t[v * 3]!;
    const y = t[v * 3 + 1]!;
    const z = t[v * 3 + 2]!;
    const key = `${Math.round(x / GRID)},${Math.round(y / GRID)},${Math.round(z / GRID)}`;
    let id = index.get(key);
    if (id === undefined) {
      id = points.length / 3;
      index.set(key, id);
      points.push(x, y, z);
    }
    ids[v] = id;
  }
  return { ids, points: Float64Array.from(points), count: points.length / 3 };
}

const emptyBox = (): { min: Vec3; max: Vec3 } => ({
  min: [Infinity, Infinity, Infinity],
  max: [-Infinity, -Infinity, -Infinity],
});

function grow(box: { min: Vec3; max: Vec3 }, p: Float64Array, id: number) {
  for (let a = 0; a < 3; a++) {
    const v = p[id * 3 + a]!;
    if (v < box.min[a]!) box.min[a] = v;
    if (v > box.max[a]!) box.max[a] = v;
  }
}

export function inspectMesh(mesh: Mesh): MeshCheck {
  const { ids, points: p, count } = weld(mesh);
  // Edge key: smaller id × 2^26 + larger id (exact up to 67 million vertices).
  const SHIFT = 0x4000000;
  const forward = new Map<number, number>();
  const backward = new Map<number, number>();
  const uf = new UnionFind(count);
  let degenerate = 0;
  const triArea = new Float64Array(mesh.count);
  const triVolume = new Float64Array(mesh.count);

  for (let k = 0; k < mesh.count; k++) {
    const a = ids[k * 3]!;
    const b = ids[k * 3 + 1]!;
    const c = ids[k * 3 + 2]!;
    uf.join(a, b);
    uf.join(b, c);
    // A triangle whose corners were welded together has no edges: its two remaining edges are the
    // same edge both ways and would turn a normal edge into one "shared by 4 faces".
    const collapsed = a === b || b === c || c === a;
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      if (collapsed) break;
      const key = u < v ? u * SHIFT + v : v * SHIFT + u;
      const map = u < v ? forward : backward;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    const ax = p[a * 3]!,
      ay = p[a * 3 + 1]!,
      az = p[a * 3 + 2]!;
    const bx = p[b * 3]! - ax,
      by = p[b * 3 + 1]! - ay,
      bz = p[b * 3 + 2]! - az;
    const cx = p[c * 3]! - ax,
      cy = p[c * 3 + 1]! - ay,
      cz = p[c * 3 + 2]! - az;
    const nx = by * cz - bz * cy;
    const ny = bz * cx - bx * cz;
    const nz = bx * cy - by * cx;
    const area = Math.hypot(nx, ny, nz) / 2;
    if (a === b || b === c || c === a || area < 1e-12) degenerate++;
    triArea[k] = area;
    // Signed volume of the tetrahedron (origin, a, b, c); the sum over a closed surface is its volume.
    triVolume[k] = (ax * nx + ay * ny + az * nz) / 6;
  }

  let openEdges = 0;
  let flippedEdges = 0;
  const odd: number[] = [];
  const keys = new Set<number>([...forward.keys(), ...backward.keys()]);
  for (const key of keys) {
    const f = forward.get(key) ?? 0;
    const b = backward.get(key) ?? 0;
    const total = f + b;
    if (total === 1) openEdges++;
    else if (total === 2) {
      if (f !== 1) flippedEdges++;
    } else if (f !== b) {
      // Three or five faces, or unbalanced directions: the surface does not close there.
      openEdges++;
    } else {
      odd.push(key);
    }
  }

  // Places of the non-manifold edges: edges that share a vertex form one place.
  const placeFind = new Map<number, number>();
  const root = (v: number): number => {
    let r = v;
    while (placeFind.get(r) !== undefined && placeFind.get(r) !== r) r = placeFind.get(r)!;
    return r;
  };
  for (const key of odd) {
    const u = Math.floor(key / SHIFT);
    const v = key % SHIFT;
    if (!placeFind.has(u)) placeFind.set(u, u);
    if (!placeFind.has(v)) placeFind.set(v, v);
    const ru = root(u);
    const rv = root(v);
    if (ru !== rv) placeFind.set(ru, rv);
  }
  const places = new Map<number, EdgePlace>();
  for (const key of odd) {
    const u = Math.floor(key / SHIFT);
    const v = key % SHIFT;
    const r = root(u);
    let place = places.get(r);
    if (!place) {
      place = { edges: 0, ...emptyBox() };
      places.set(r, place);
    }
    place.edges++;
    grow(place, p, u);
    grow(place, p, v);
  }

  const bodies = new Map<number, Body>();
  const rootOf = new Int32Array(mesh.count);
  for (let k = 0; k < mesh.count; k++) {
    const r = uf.find(ids[k * 3]!);
    rootOf[k] = r;
    let body = bodies.get(r);
    if (!body) {
      body = { volume: 0, area: 0, triangles: 0, sheet: false, ...emptyBox() };
      bodies.set(r, body);
    }
    body.volume += triVolume[k]!;
    body.area += triArea[k]!;
    body.triangles++;
    for (let i = 0; i < 3; i++) grow(body, p, ids[k * 3 + i]!);
  }
  const isSheet = (b: Body) => b.area === 0 || (2 * Math.abs(b.volume)) / b.area < SHEET_MM;
  for (const b of bodies.values()) b.sheet = isSheet(b);
  const host = mergeVoids(mesh, bodies, rootOf);
  for (const r of new Set(host.values())) bodies.get(r)!.sheet = isSheet(bodies.get(r)!);
  const sorted = [...bodies.entries()].sort((x, y) => Math.abs(y[1].volume) - Math.abs(x[1].volume));
  const indexOf = new Map(sorted.map(([r], i) => [r, i]));
  const list = sorted.map(([, b]) => b);
  const bodyOf = new Int32Array(mesh.count);
  for (let k = 0; k < mesh.count; k++) bodyOf[k] = indexOf.get(host.get(rootOf[k]!) ?? rootOf[k]!)!;

  return {
    closed: openEdges === 0 && flippedEdges === 0,
    openEdges,
    flippedEdges,
    nonManifoldEdges: odd.length,
    nonManifoldPlaces: [...places.values()].sort((a, b) => b.edges - a.edges).slice(0, MAX_PLACES),
    degenerate,
    volume: list.reduce((s, b) => s + b.volume, 0),
    area: list.reduce((s, b) => s + b.area, 0),
    bodies: list,
    bodyOf,
    vertices: count,
    triangles: mesh.count,
  };
}

const encloses = (outer: Body, inner: Body) =>
  [0, 1, 2].every((a) => outer.min[a]! <= inner.min[a]! + GRID && inner.max[a]! <= outer.max[a]! + GRID);
const boxVolume = (b: Body) => (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]);

/**
 * Closed hollow spaces (a cube with a sealed cavity): their inner surface is a connected piece of
 * its own with negative volume. Each is merged into the body around it, so it neither counts as a
 * body nor adds to an overlap volume. Returns the host body's root for every merged space.
 */
function mergeVoids(mesh: Mesh, bodies: Map<number, Body>, rootOf: Int32Array): Map<number, number> {
  const host = new Map<number, number>();
  const voids = [...bodies].filter(([, b]) => !b.sheet && b.volume < 0);
  const solids = [...bodies]
    .filter(([, b]) => !b.sheet && b.volume > 0)
    .sort((x, y) => boxVolume(x[1]) - boxVolume(y[1]));
  if (voids.length === 0 || solids.length === 0) return host;
  const shells = new Map<number, Mesh>();
  const shell = (root: number): Mesh => {
    let m = shells.get(root);
    if (!m) {
      const keep: number[] = [];
      for (let k = 0; k < mesh.count; k++) if (rootOf[k] === root) keep.push(k);
      const triangles = new Float32Array(keep.length * 9);
      keep.forEach((k, i) => {
        triangles.set(mesh.triangles.subarray(k * 9, k * 9 + 9), i * 9);
      });
      m = { triangles, count: keep.length };
      shells.set(root, m);
    }
    return m;
  };
  const corner = (root: number): [number, number, number] => {
    for (let k = 0; k < mesh.count; k++) {
      if (rootOf[k] === root) {
        const t = mesh.triangles;
        return [t[k * 9]!, t[k * 9 + 1]!, t[k * 9 + 2]!];
      }
    }
    return [0, 0, 0];
  };
  let tests = 0;
  for (const [vr, v] of voids) {
    const around = solids.filter(([, s]) => encloses(s, v));
    let found = around[0];
    if (around.length > 1 && tests < MAX_VOID_TESTS) {
      tests++;
      const at = corner(vr);
      found = around.find(([r]) => pointState(shell(r), at) !== "empty") ?? found;
    }
    if (!found) continue;
    const [hr, h] = found;
    h.volume += v.volume;
    h.area += v.area;
    h.triangles += v.triangles;
    bodies.delete(vr);
    host.set(vr, hr);
  }
  return host;
}

/** The bodies that have a volume (not sheets). */
export const solidBodies = (check: MeshCheck) => check.bodies.filter((b) => !b.sheet);

/** The mesh without the triangles of sheet bodies (faces where parts only touch). */
export function withoutSheets(mesh: Mesh, check: MeshCheck): Mesh {
  if (!check.bodies.some((b) => b.sheet)) return mesh;
  const keep: number[] = [];
  for (let k = 0; k < mesh.count; k++) if (!check.bodies[check.bodyOf[k]!]!.sheet) keep.push(k);
  const triangles = new Float32Array(keep.length * 9);
  keep.forEach((k, i) => {
    triangles.set(mesh.triangles.subarray(k * 9, k * 9 + 9), i * 9);
  });
  return { triangles, count: keep.length };
}
