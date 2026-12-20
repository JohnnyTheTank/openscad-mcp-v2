/**
 * The mesh inside a 3MF file, as OpenSCAD writes it: a zip with `3D/3dmodel.model`, one object per
 * model with indexed vertices and triangles (checked with OpenSCAD 2026.10: deflated entries, no
 * build transforms). Every object of the file is read; transforms of build items are not applied.
 */
import { inflateRawSync } from "node:zlib";
import type { Mesh } from "./stl.js";

export class ThreeMfError extends Error {
  override name = "ThreeMfError";
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const EOCD64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const MAX32 = 0xffffffff;

/** A 64-bit little-endian count or offset; exact for the sizes a model file can have. */
const u64 = (buf: Buffer, at: number) => Number(buf.readBigUInt64LE(at));

interface Entry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  offset: number;
}

function entries(buf: Buffer): Entry[] {
  // The end-of-central-directory record sits in the last 64 kB (its comment is at most 65535 bytes).
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ThreeMfError("The 3MF file is not a zip archive.");
  let total = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  // OpenSCAD writes Zip64 (verified with 2026.10): the real values sit in the Zip64 end record.
  if (at === MAX32 || total === 0xffff) {
    const locator = end - 20;
    if (locator < 0 || buf.readUInt32LE(locator) !== LOCATOR64) {
      throw new ThreeMfError("The 3MF file has a damaged Zip64 directory.");
    }
    const record = u64(buf, locator + 8);
    if (record + 56 > buf.length || buf.readUInt32LE(record) !== EOCD64) {
      throw new ThreeMfError("The 3MF file has a damaged Zip64 directory.");
    }
    total = u64(buf, record + 32);
    at = u64(buf, record + 48);
  }
  const out: Entry[] = [];
  for (let n = 0; n < total; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== CENTRAL) {
      throw new ThreeMfError("The 3MF file has a damaged zip directory.");
    }
    const nameLength = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const entry: Entry = {
      method: buf.readUInt16LE(at + 10),
      compressedSize: buf.readUInt32LE(at + 20),
      size: buf.readUInt32LE(at + 24),
      offset: buf.readUInt32LE(at + 42),
      name: buf.toString("utf8", at + 46, at + 46 + nameLength),
    };
    // Zip64 extra field (id 1): 8-byte values for exactly the fields set to 0xFFFFFFFF, in this order.
    let x = at + 46 + nameLength;
    const xEnd = x + extra;
    while (x + 4 <= xEnd) {
      const id = buf.readUInt16LE(x);
      const len = buf.readUInt16LE(x + 2);
      if (id === 1) {
        let v = x + 4;
        for (const field of ["size", "compressedSize", "offset"] as const) {
          if (entry[field] === MAX32 && v + 8 <= x + 4 + len) {
            entry[field] = u64(buf, v);
            v += 8;
          }
        }
      }
      x += 4 + len;
    }
    out.push(entry);
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

function contents(buf: Buffer, e: Entry, maxBytes: number): Buffer {
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== LOCAL) {
    throw new ThreeMfError(`The 3MF file has a damaged entry ${e.name}.`);
  }
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  if (start + e.compressedSize > buf.length) {
    throw new ThreeMfError(`The 3MF file ends inside entry ${e.name}.`);
  }
  const data = buf.subarray(start, start + e.compressedSize);
  if (e.method === 0) return data;
  if (e.method === 8) {
    try {
      return inflateRawSync(data, { maxOutputLength: maxBytes });
    } catch (err) {
      throw new ThreeMfError(`The 3MF entry ${e.name} could not be unpacked: ${(err as Error).message}`);
    }
  }
  throw new ThreeMfError(`The 3MF entry ${e.name} uses an unsupported compression (${e.method}).`);
}

const ATTR = /\b([xyz]|v[123])="([^"]*)"/g;

/** Reads every object's mesh into one triangle list. */
export function parseThreeMf(buf: Buffer, maxBytes = 1024 * 1024 * 1024): Mesh {
  const models = entries(buf).filter((e) => /^3D\/.+\.model$/i.test(e.name));
  if (models.length === 0) throw new ThreeMfError("The 3MF file contains no 3D model.");
  const out: number[] = [];
  for (const entry of models) {
    if (entry.size > maxBytes) throw new ThreeMfError("The 3MF model is too large to read.");
    const xml = contents(buf, entry, maxBytes).toString("utf8");
    for (const mesh of xml.matchAll(/<mesh\b[\s\S]*?<\/mesh>/g)) {
      const verts: number[] = [];
      for (const tag of mesh[0].matchAll(/<vertex\b[^>]*>/g)) {
        const v: Record<string, number> = {};
        for (const m of tag[0].matchAll(ATTR)) v[m[1]!] = Number(m[2]);
        verts.push(v.x ?? Number.NaN, v.y ?? Number.NaN, v.z ?? Number.NaN);
      }
      const n = verts.length / 3;
      for (const tag of mesh[0].matchAll(/<triangle\b[^>]*>/g)) {
        const v: Record<string, number> = {};
        for (const m of tag[0].matchAll(ATTR)) v[m[1]!] = Number(m[2]);
        for (const i of [v.v1, v.v2, v.v3]) {
          if (i === undefined || !Number.isInteger(i) || i < 0 || i >= n) {
            throw new ThreeMfError("The 3MF model has a triangle with an invalid vertex index.");
          }
          out.push(verts[i * 3]!, verts[i * 3 + 1]!, verts[i * 3 + 2]!);
        }
      }
    }
  }
  if (out.some((v) => !Number.isFinite(v))) throw new ThreeMfError("The 3MF model has an invalid vertex.");
  return { triangles: Float32Array.from(out), count: out.length / 9 };
}
