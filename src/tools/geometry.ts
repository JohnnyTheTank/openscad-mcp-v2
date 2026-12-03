/** Turns a built model's measurements into what matters for printing: size, bed contact, fit. */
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

/** Size, bounding box, closedness and bed contact in one line: one variant of analyze_design. */
export function briefGeometry(geometry: Geometry): { line: string; data: Record<string, unknown> } {
  const bed = bedWarning(geometry.min[2]);
  const closed = geometry.closed
    ? "closed solid"
    : "closedness not checked (one object without boolean operations)";
  return {
    line: `Size: ${sizeText(geometry)}; bounding box ${boxText(geometry)}; ${closed}; ${bed ? `not on the bed. ${bed}` : "lowest point on z = 0."}`,
    data: {
      size_mm: geometry.size,
      bounding_box: { min: geometry.min, max: geometry.max },
      closed_solid: geometry.closed ?? null,
      on_bed: bed === undefined,
    },
  };
}

export function describeGeometry(
  geometry: Geometry,
  printers: PrinterProfile[],
  code: string,
): GeometryReport {
  const [x, y, z] = geometry.size;
  const warnings: string[] = [];
  const lines: string[] = [];
  lines.push(`Size: ${sizeText(geometry)}. Bounding box: ${boxText(geometry)}.`);
  const counts = `${geometry.facets !== undefined ? `, ${geometry.facets} facets` : ""}${geometry.vertices !== undefined ? `, ${geometry.vertices} vertices` : ""}`;
  if (geometry.closed) {
    lines.push(`Mesh: closed solid${counts}.`);
  } else {
    // A single object that never went through a boolean operation: OpenSCAD does not check it.
    lines.push(
      `Mesh: one object without boolean operations${counts}; OpenSCAD checks closedness only for the result of union, difference or intersection. Primitives and extrusions are closed; a polyhedron() with a missing or flipped face is not caught here.`,
    );
  }
  const bed = bedWarning(geometry.min[2]);
  if (bed) warnings.push(bed);
  else lines.push("Bed contact: the lowest point is on z = 0.");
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
      // null: not checked (a single object without boolean operations).
      closed_solid: geometry.closed ?? null,
      fits,
      fits_all: fits.every((f) => f.fits),
      print_orientation: orientation,
      geometry_warnings: warnings,
    },
  };
}
