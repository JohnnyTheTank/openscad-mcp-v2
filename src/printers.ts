/** Printer profiles (build volumes) and the fit check against a model's bounding box. */

export interface PrinterProfile {
  /** Lower-case id used in OPENSCAD_MCP_PRINTERS and in the `printer` tool argument. */
  id: string;
  label: string;
  /** Build volume in mm: [x, y, z]. */
  size: [number, number, number];
}

const profile = (id: string, label: string, x: number, y: number, z: number): PrinterProfile => ({
  id,
  label,
  size: [x, y, z],
});

/** Build volumes as published by the manufacturers. Anything else: `name:WIDTHxDEPTHxHEIGHT`. */
export const BUILT_IN_PRINTERS: PrinterProfile[] = [
  profile("a1mini", "Bambu Lab A1 mini", 180, 180, 180),
  profile("a1", "Bambu Lab A1", 256, 256, 256),
  profile("p1p", "Bambu Lab P1P", 256, 256, 256),
  profile("p1s", "Bambu Lab P1S", 256, 256, 256),
  profile("x1c", "Bambu Lab X1 Carbon", 256, 256, 256),
  profile("x1e", "Bambu Lab X1E", 256, 256, 256),
  profile("h2s", "Bambu Lab H2S", 340, 320, 340),
  // What one nozzle reaches; with both nozzles in use the shared area is 300 mm wide.
  profile("h2d", "Bambu Lab H2D", 325, 320, 325),
  profile("mk4", "Prusa MK4", 250, 210, 220),
  profile("mini", "Prusa MINI", 180, 180, 180),
  profile("ender3", "Creality Ender-3", 220, 220, 250),
];

/** Used when OPENSCAD_MCP_PRINTERS is not set. */
export const DEFAULT_PRINTER: PrinterProfile = profile("generic", "Generic 256 mm printer", 256, 256, 256);

const CUSTOM_RE =
  /^([A-Za-z0-9][A-Za-z0-9 _.-]{0,39})\s*[:=]\s*(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/i;
const SIZE_RE = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/i;

const normalizeId = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");

function checkSize(size: [number, number, number], what: string): [number, number, number] {
  if (size.some((v) => !Number.isFinite(v) || v <= 0 || v > 10_000)) {
    throw new Error(`${what}: every side of the build volume must be between 0 and 10000 mm.`);
  }
  return size;
}

/** One profile from a built-in id ("a1"), "name:WxDxH" or a bare "WxDxH". */
export function parsePrinter(spec: string): PrinterProfile {
  const raw = spec.trim();
  const builtIn = BUILT_IN_PRINTERS.find((p) => p.id === normalizeId(raw));
  if (builtIn) return builtIn;
  const custom = CUSTOM_RE.exec(raw);
  if (custom) {
    const name = custom[1]!.trim();
    return {
      id: normalizeId(name),
      label: name,
      size: checkSize([Number(custom[2]), Number(custom[3]), Number(custom[4])], raw),
    };
  }
  const bare = SIZE_RE.exec(raw);
  if (bare) {
    const size = checkSize([Number(bare[1]), Number(bare[2]), Number(bare[3])], raw);
    return { id: `${size[0]}x${size[1]}x${size[2]}`, label: `${size.join(" × ")} mm`, size };
  }
  throw new Error(
    `Unknown printer "${raw}". Known: ${BUILT_IN_PRINTERS.map((p) => p.id).join(", ")}. Custom: name:WIDTHxDEPTHxHEIGHT in mm, e.g. voron:350x350x340.`,
  );
}

/** Comma-separated list of profiles (OPENSCAD_MCP_PRINTERS). Empty input gives an empty list. */
export function parsePrinters(raw: string | undefined): PrinterProfile[] {
  if (!raw?.trim()) return [];
  const seen = new Set<string>();
  const out: PrinterProfile[] = [];
  for (const part of raw.split(",")) {
    if (!part.trim()) continue;
    const p = parsePrinter(part);
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

export interface FitResult {
  printer: string;
  label: string;
  build_volume: [number, number, number];
  /** Fits as modelled (X along the bed's X). */
  fits: boolean;
  /** Fits only after turning the part 90° around Z. */
  fits_rotated: boolean;
  /** The sides that are too long, e.g. "X 300 mm > 256 mm"; empty when it fits. */
  exceeds: string[];
  /**
   * When the part fits neither way: the angle around Z (degrees) at which its bounding box would
   * still fit on the bed, lying diagonally. Undefined when no angle works.
   */
  diagonal_angle?: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Does a part of `size` [x, y, z] fit into the build volume, as modelled or turned around Z? */
export function checkFit(size: [number, number, number], printer: PrinterProfile): FitResult {
  const [x, y, z] = size;
  const [bx, by, bz] = printer.size;
  const fitsAsIs = x <= bx && y <= by && z <= bz;
  const fitsTurned = y <= bx && x <= by && z <= bz;
  const exceeds: string[] = [];
  if (!fitsAsIs && !fitsTurned) {
    if (z > bz) exceeds.push(`Z ${round(z)} mm > ${bz} mm`);
    // Compare the longer footprint side with the longer bed side.
    const [long, short] = x >= y ? [x, y] : [y, x];
    const [bedLong, bedShort] = bx >= by ? [bx, by] : [by, bx];
    if (long > bedLong) exceeds.push(`longest footprint side ${round(long)} mm > ${bedLong} mm`);
    if (short > bedShort) exceeds.push(`shorter footprint side ${round(short)} mm > ${bedShort} mm`);
  }
  let diagonal: number | undefined;
  if (!fitsAsIs && !fitsTurned && z <= bz) {
    for (let deg = 1; deg < 90 && diagonal === undefined; deg++) {
      const a = (deg * Math.PI) / 180;
      const w = x * Math.cos(a) + y * Math.sin(a);
      const d = x * Math.sin(a) + y * Math.cos(a);
      if (w <= bx && d <= by) diagonal = deg;
    }
  }
  return {
    printer: printer.id,
    label: printer.label,
    build_volume: printer.size,
    fits: fitsAsIs || fitsTurned,
    fits_rotated: !fitsAsIs && fitsTurned,
    exceeds,
    ...(diagonal !== undefined ? { diagonal_angle: diagonal } : {}),
  };
}
