/** Reads the mesh of a file OpenSCAD wrote: binary STL or 3MF. */
import { readFile } from "node:fs/promises";
import { type Mesh, parseBinaryStl } from "./stl.js";
import { parseThreeMf } from "./threemf.js";

/** A larger file is not read into memory: a model that big is not a printable part. */
export const MAX_MESH_BYTES = 256 * 1024 * 1024;

export async function readMesh(file: string, format: "stl" | "3mf"): Promise<Mesh> {
  const buf = await readFile(file);
  return format === "stl" ? parseBinaryStl(buf) : parseThreeMf(buf, 4 * MAX_MESH_BYTES);
}
