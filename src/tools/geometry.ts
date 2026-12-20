/** Turns a built model's measurements into what matters for printing: size, bed contact, fit. */
import type { Body, MeshCheck } from "../mesh/topology.js";
import type { Geometry } from "../openscad/engine.js";
import { checkFit, type FitResult, type PrinterProfile, parsePrinter } from "../printers.js";

/** Millimetres rounded to 0.01, without trailing zeros. */
export const mm = (n: number) => String(Math.round(n * 100) / 100);

export interface GeometryReport {
  lines: string[];
  data: Record<string, unknown>;
  fits: FitResult[];
  warnings: string[];
}

/** The line `// PRINT ORIENTATION: …` that the guidelines ask for. */
export function printOrientation(code: string): string | undefined {
  return /^[ \t]*\/\/[ \t]*PRINT ORIENTATION:[ \t]*(.+?)[ \t]*$/im.exec(code)?.[1];
}

/** The profiles to check: the one named in the call, or all configured ones. */
export function selectPrinters(
  configured: PrinterProfile[],
  requested: string | undefined,
): PrinterProfile[] {
  if (!requested?.trim()) return configured;
  const wanted = requested.trim();
  const byId = configured.find((p) => p.id === wanted.toLowerCase().replace(/[\s_-]+/g, ""));
  return [byId ?? parsePrinter(wanted)];
}

/** Tolerance for "sits on the bed": exports are exact, but a hair off is not worth a warning. */
const BED_EPS = 0.01;

/** Off the bed: what to do about it, or undefined when the lowest point is on z = 0. */
function bedWarning(minZ: number): string | undefined {
  if (minZ > BED_EPS) {
    return `The part starts at z = ${mm(minZ)} mm, above the bed. Move it down so its lowest face is on z = 0.`;
  }
  if (minZ < -BED_EPS) {
    return `The part reaches ${mm(-minZ)} mm below z = 0. Move it up so its lowest face is on z = 0.`;
  }
  return undefined;
}

const sizeText = (g: Geometry) => `${mm(g.size[0])} × ${mm(g.size[1])} × ${mm(g.size[2])} mm (X × Y × Z)`;
const boxText = (g: Geometry) =>
  `X ${mm(g.min[0])} … ${mm(g.max[0])}, Y ${mm(g.min[1])} … ${mm(g.max[1])}, Z ${mm(g.min[2])} … ${mm(g.max[2])}`;

const r2 = (n: number) => Math.round(n * 100) / 100;
const vol = (n: number) => (Math.abs(n) >= 100 ? String(Math.round(n)) : mm(n));
export const placeText = (p: { min: number[]; max: number[] }) =>
  ["X", "Y", "Z"]
    .map((a, i) => {
      const lo = p.min[i]!;
      const hi = p.max[i]!;
      return Math.abs(hi - lo) < 0.01 ? `${a} ${mm(lo)}` : `${a} ${mm(lo)} … ${mm(hi)}`;
    })
    .join(", ");

/** What touches where: the sheets (faces without volume) of a mesh. */
export function sheetSummary(check: MeshCheck): { count: number; contactArea: number; places: string[] } {
  const sheets = check.bodies.filter((b) => b.sheet);
  return {
    count: sheets.length,
    // A sheet has both sides as faces: the contact is half its surface.
    contactArea: sheets.reduce((s, b) => s + b.area / 2, 0),
    places: sheets.slice(0, 4).map(placeText),
  };
}

/**
 * Problems of the mesh as warnings with what to do. Faces without volume (sheets) are a fault in a
 * part, but the expected answer of an overlap check where parts touch: `sheetsAreContacts` leaves
 * them to the caller.
 */
export function meshWarnings(check: MeshCheck, opts: { sheetsAreContacts?: boolean } = {}): string[] {
  const out: string[] = [];
  const sheets = sheetSummary(check);
  if (sheets.count && !opts.sheetsAreContacts) {
    out.push(
      `${sheets.count} face${sheets.count === 1 ? "" : "s"} without thickness (two faces on top of each other, ${mm(sheets.contactArea)} mm²) at ${sheets.places.join("; ")}: a cut that ends exactly on a face leaves a skin, or a body is flat. Let cutting bodies reach 0.01–1 mm past the face, and give every body a thickness.`,
    );
  }
  if (!check.closed) {
    const what = [
      check.openEdges
        ? `${check.openEdges} edge${check.openEdges === 1 ? "" : "s"} belong to one face only (a hole in the surface)`
        : "",
      check.flippedEdges
        ? `${check.flippedEdges} edge${check.flippedEdges === 1 ? "" : "s"} join two faces that run the same way (a face turned inside out)`
        : "",
    ]
      .filter(Boolean)
      .join("; ");
    out.push(
      `The mesh is NOT a closed solid: ${what}. Usually a polyhedron() with a missing or reversed face, or an imported broken file. Slicers may repair it or print it wrong: fix the faces.`,
    );
  } else if (check.volume < 0) {
    out.push(
      "The mesh is inside out (its faces point inwards, negative volume): reverse the face order of the polyhedron().",
    );
  }
  const sheetBoxes = check.bodies.filter((b) => b.sheet);
  const inSheet = (p: { min: number[]; max: number[] }) =>
    sheetBoxes.some((b) =>
      [0, 1, 2].every((i) => p.min[i]! >= b.min[i]! - 1e-3 && p.max[i]! <= b.max[i]! + 1e-3),
    );
  const places = check.nonManifoldPlaces.filter((p) => !inSheet(p));
  if (places.length) {
    const edges = places.reduce((s, p) => s + p.edges, 0);
    out.push(
      `${edges} edge${edges === 1 ? " is" : "s are"} shared by 4 or more faces, at ${places.map(placeText).join("; ")}: solids touch there only along an edge or at a corner. Slicers usually cope, but many mesh tools count it as a defect and the joint has no strength. Move the solids apart by 0.01 mm or more, or let them overlap so they fuse.`,
    );
  }
  return out;
}

/** "closed solid, 1200 mm³" or "OPEN mesh" plus the number of bodies. */
function meshText(g: Geometry): string {
  const c = g.check;
  if (!c) {
    if (g.closed) return "closed solid";
    return g.readError
      ? `closedness not checked (the mesh could not be read: ${g.readError})`
      : "closedness not checked (the mesh was too large to read)";
  }
  const solids = c.bodies.filter((b) => !b.sheet);
  const bodies = solids.length > 1 ? `, ${solids.length} separate bodies` : "";
  // An open surface encloses nothing: its "volume" would be a meaningless number.
  return c.closed ? `closed solid, volume ${vol(c.volume)} mm³${bodies}` : `OPEN mesh${bodies}`;
}

function bodyData(b: Body) {
  return { volume_mm3: r2(b.volume), min: b.min.map(r2), max: b.max.map(r2) };
}

/** Mesh facts for structuredContent. */
export function meshData(g: Geometry): Record<string, unknown> {
  const c = g.check;
  if (!c) return { closed_solid: g.closed ?? null };
  const solids = c.bodies.filter((b) => !b.sheet);
  return {
    closed_solid: c.closed,
    ...(c.closed ? { volume_mm3: r2(c.volume) } : {}),
    bodies: solids.length,
    ...(solids.length > 1 && solids.length <= 8 ? { body_list: solids.map(bodyData) } : {}),
    ...(c.openEdges ? { open_edges: c.openEdges } : {}),
    ...(c.flippedEdges ? { flipped_edges: c.flippedEdges } : {}),
    ...(c.nonManifoldEdges ? { non_manifold_edges: c.nonManifoldEdges } : {}),
    ...(c.degenerate ? { degenerate_triangles: c.degenerate } : {}),
  };
}

/** Size, bounding box, closedness and bed contact in one line: one variant of analyze_design. */
export function briefGeometry(
  geometry: Geometry,
  opts: { touching?: boolean; skipBed?: boolean } = {},
): { line: string; data: Record<string, unknown> } {
  const skipBed = opts.touching || opts.skipBed;
  const bed = skipBed ? undefined : bedWarning(geometry.min[2]);
  const problems = geometry.check ? meshWarnings(geometry.check, { sheetsAreContacts: true }) : [];
  return {
    line: `Size: ${sizeText(geometry)}; bounding box ${boxText(geometry)}; ${opts.touching ? "faces without volume." : `${meshText(geometry)}${opts.skipBed ? "." : `; ${bed ? `not on the bed. ${bed}` : "lowest point on z = 0."}`}`}${problems.map((p) => ` ${p}`).join("")}`,
    data: {
      size_mm: geometry.size,
      bounding_box: { min: geometry.min, max: geometry.max },
      ...meshData(geometry),
      ...(skipBed ? {} : { on_bed: bed === undefined }),
    },
  };
}

/** Bodies listed one per line when there are several: overhang regions refer to them by number. */
export function bodyLines(check: MeshCheck): string[] {
  const solids = check.bodies.filter((b) => !b.sheet);
  if (solids.length < 2) return [];
  const shown = solids.slice(0, 8);
  return [
    `Bodies (separate solids, largest first): ${shown.map((b, i) => `${i + 1}) ${vol(b.volume)} mm³ at ${placeText(b)}`).join("; ")}${solids.length > shown.length ? `; … ${solids.length - shown.length} more` : ""}.`,
  ];
}

export function describeGeometry(
  geometry: Geometry,
  printers: PrinterProfile[],
  code: string,
  opts: { skipBed?: boolean; sheetsAreContacts?: boolean } = {},
): GeometryReport {
  const [x, y, z] = geometry.size;
  const warnings: string[] = [];
  const lines: string[] = [];
  lines.push(`Size: ${sizeText(geometry)}. Bounding box: ${boxText(geometry)}.`);
  const counts = `${geometry.facets !== undefined ? `, ${geometry.facets} facets` : ""}${geometry.vertices !== undefined ? `, ${geometry.vertices} vertices` : ""}`;
  lines.push(`Mesh: ${meshText(geometry)}${counts}.`);
  if (geometry.check) {
    lines.push(...bodyLines(geometry.check));
    warnings.push(...meshWarnings(geometry.check, opts));
  }
  const bed = opts.skipBed ? undefined : bedWarning(geometry.min[2]);
  if (bed) warnings.push(bed);
  else if (!opts.skipBed) lines.push("Bed contact: the lowest point is on z = 0.");
  if (Math.max(x, y, z) < 2) {
    warnings.push("The whole part is smaller than 2 mm. Check the units: dimensions are millimetres.");
  }
  const fits = printers.map((p) => checkFit(geometry.size, p));
  lines.push("Fit:");
  for (const f of fits) {
    const volume = f.build_volume.join(" × ");
    lines.push(
      f.fits
        ? `- ${f.label} [${f.printer}] ${volume} mm: fits${f.fits_rotated ? " when turned 90° around Z" : ""}.`
        : `- ${f.label} [${f.printer}] ${volume} mm: DOES NOT FIT (${f.exceeds.join("; ")}).${f.diagonal_angle !== undefined ? ` It would fit lying diagonally, turned about ${f.diagonal_angle}° around Z in the slicer.` : ""}`,
    );
  }
  const orientation = printOrientation(code);
  lines.push(
    orientation
      ? `Print orientation (from the code): ${orientation}`
      : "Print orientation: not stated. Add a line `// PRINT ORIENTATION: …` to the code.",
  );
  if (warnings.length) lines.push("Warnings:", ...warnings.map((w) => `- ${w}`));
  return {
    lines,
    fits,
    warnings,
    data: {
      size_mm: geometry.size,
      bounding_box: { min: geometry.min, max: geometry.max },
      facets: geometry.facets,
      vertices: geometry.vertices,
      ...meshData(geometry),
      fits,
      fits_all: fits.every((f) => f.fits),
      print_orientation: orientation,
      geometry_warnings: warnings,
    },
  };
}
