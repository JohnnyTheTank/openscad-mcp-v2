#!/usr/bin/env node
// A stand-in for the OpenSCAD CLI. It answers like OpenSCAD does for the handful of calls the
// server makes, driven by "// FAKE:<marker>" comments in the .scad file. Every call is logged to
// FAKE_OPENSCAD_LOG as one JSON line.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { crc32 } from "node:zlib";

const args = process.argv.slice(2);
if (process.env.FAKE_OPENSCAD_LOG) {
  appendFileSync(process.env.FAKE_OPENSCAD_LOG, `${JSON.stringify({ args, cwd: process.cwd() })}\n`);
}

if (args.includes("--version")) {
  console.error("OpenSCAD version 2099.01.01");
  process.exit(0);
}
if (args.includes("--info")) {
  const lib = process.env.FAKE_OPENSCAD_LIBS ?? "/nonexistent/libraries";
  console.log(
    [
      "OpenSCAD Version: 2099.01.01 (git fake)",
      ...(process.env.FAKE_OPENSCAD_NO_MANIFOLD ? [] : ["Manifold version: 9.9.9"]),
      `User Library Path: ${lib}`,
      "OpenSCAD library path:",
      `  ${lib}`,
      "",
      "OPENSCAD_FONT_PATH: <not set>",
    ].join("\n"),
  );
  process.exit(0);
}

// The real OpenSCAD exits 1 on an option it does not know; so does the fake, so a typo in
// src/openscad/args.ts fails `npm test`, not only the smoke job. Options with a value take the next argument.
const WITH_VALUE = new Set(["-o", "-D", "-O", "--export-format", "--summary", "--summary-file"]);
const FLAGS = [
  /^--render=true$/,
  /^--imgsize=\d+,\d+$/,
  /^--camera=[-\d.,]+$/,
  /^--autocenter$/,
  /^--viewall$/,
  /^--projection=[po]$/,
  /^--colorscheme=.+$/,
  /^--view=[a-z,]+$/,
];
for (let i = 0; i < args.length - 1; i++) {
  if (WITH_VALUE.has(args[i])) i++;
  else if (!FLAGS.some((re) => re.test(args[i]))) {
    console.error(`Unknown option: ${args[i]}`);
    process.exit(1);
  }
}

const outputs = [];
const defines = {};
let format;
let summaryFile;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "-o") outputs.push(args[++i]);
  else if (args[i] === "--export-format") format = args[++i];
  else if (args[i] === "--summary-file") summaryFile = args[++i];
  else if (args[i] === "-D") {
    const [k, ...v] = args[++i].split("=");
    defines[k] = v.join("=");
  } else if (args[i] === "-O" || args[i] === "--summary") i++;
}
const file = args[args.length - 1];
const code = readFileSync(file, "utf8");
const has = (marker) => code.includes(`// FAKE:${marker}`);
const name = path.basename(file);

const toStdout = format === "echo" && outputs[0] === "-";
const say = (line) => (toStdout ? console.log(line) : console.error(line));

if (has("hang") || (has("slowrender") && args.includes("--render=true"))) {
  setInterval(() => {}, 1000);
} else {
  run();
}

function run() {
  // Like OpenSCAD: a file that does not parse fails every call, the parameter export included.
  if (has("syntax")) {
    say(`ERROR: Parser error: syntax error in file ${name}, line 2`);
    say(`Can't parse file '${name}'!`);
    process.exit(1);
  }
  if (format === "param") {
    const parameters = [];
    for (const line of code.split("\n")) {
      if (/^\s*module\b/.test(line)) break;
      const m = /^([A-Za-z_]\w*)\s*=\s*([^;]+);/.exec(line);
      if (!m) continue;
      const raw = m[2].trim();
      const initial =
        raw === "true" ? true : raw === "false" ? false : /^".*"$/.test(raw) ? JSON.parse(raw) : Number(raw);
      if (typeof initial === "number" && Number.isNaN(initial)) continue;
      // A Customizer list in the trailing comment, e.g. `// [all, box, lid]` (ranges have colons).
      const list = /\/\/\s*\[([^\]:]+)\]/.exec(line)?.[1];
      // A slider range, `// [min:max]` or `// [min:step:max]`.
      const range = /\/\/\s*\[(-?[\d.]+)(?::(-?[\d.]+))?:(-?[\d.]+)\]/.exec(line);
      parameters.push({
        name: m[1],
        initial,
        type: typeof initial === "string" ? "string" : typeof initial === "boolean" ? "boolean" : "number",
        group: "Parameters",
        ...(list ? { options: list.split(",").map((v) => ({ name: v.trim(), value: v.trim() })) } : {}),
        ...(range ? { min: Number(range[1]), max: Number(range[3]), step: Number(range[2] ?? 1) } : {}),
      });
    }
    console.log(JSON.stringify({ parameters, title: name.replace(/\.scad$/, "") }));
    process.exit(0);
  }
  if (has("warn")) say(`WARNING: undefined operation (undefined + number) in file ${name}, line 1`);
  if (has("libwarn")) {
    say(
      'DEPRECATED: Variable names starting with digits ("7_segment_size") will be removed in future releases. in file ../../../Documents/OpenSCAD/libraries/NopSCADlib/vitamins/7_segment.scad, line 112',
    );
  }
  if (has("unknown")) say(`WARNING: Ignoring unknown module 'nope' in file ${name}, line 1`);
  for (const [k, v] of Object.entries(defines)) say(`ECHO: "${k}", ${v}`);
  say('ECHO: "fake", 1');
  // `// FAKE:failabove=wall=3`: the assert fails when -D sets `wall` above 3.
  const above = /\/\/ FAKE:failabove=(\w+)=([\d.]+)/.exec(code);
  if (
    has("assert") ||
    (above && defines[above[1]] !== undefined && Number(defines[above[1]]) > Number(above[2]))
  ) {
    // Like the real thing: the message is an ERROR, the exit code stays 0 and files are written.
    say(`ERROR: Assertion '(wall >= 1.2)' failed: "wall too thin" in file ${name}, line 3`);
    say(`TRACE: called by 'assert' in file ${name}, line 3`);
  }
  if (toStdout) process.exit(0);
  const emptyPart = /\/\/ FAKE:nopart=(\w+)/.exec(code)?.[1];
  if (has("empty") || (emptyPart && defines.part === `"${emptyPart}"`)) {
    say("Current top level object is empty.");
    process.exit(1);
  }
  let size = /\/\/ FAKE:size=([\d.]+),([\d.]+),([\d.]+)/.exec(code)?.slice(1).map(Number) ?? [10, 20, 30];
  let minZ = Number(/\/\/ FAKE:minz=(-?[\d.]+)/.exec(code)?.[1] ?? 0);
  // `// FAKE:widthfrom=w`: the box is as wide in X as -D sets `w`.
  const widthFrom = /\/\/ FAKE:widthfrom=(\w+)/.exec(code)?.[1];
  if (widthFrom && defines[widthFrom] !== undefined) size = [Number(defines[widthFrom]), size[1], size[2]];
  let lo = [0, 0, minZ];
  let tris;
  // `// FAKE:holesfrom=pitch`: two closed 2 mm hollows in the box, `pitch` apart around its middle.
  const holesFrom = /\/\/ FAKE:holesfrom=(\w+)/.exec(code)?.[1];
  const pitch =
    holesFrom &&
    Number(defines[holesFrom] ?? new RegExp(`^${holesFrom}\\s*=\\s*([\\d.]+)`, "m").exec(code)[1]);
  // A part value placed as a box: `// FAKE:box:asm_lid=x0,y0,z0,x1,y1,z1`.
  const part = defines.part ? JSON.parse(defines.part) : undefined;
  const placed = part && new RegExp(`// FAKE:box:${part}=([-\\d.,]+)`).exec(code)?.[1].split(",").map(Number);
  // The intersection of two imported box meshes, as check_assembly writes it.
  const imports = [...code.matchAll(/import\("([^"]+)"/g)].map((m) => readBoxStl(m[1]));
  let box6 = placed;
  if (/^intersection\(\)/.test(code) && imports.length === 2) {
    const [a, b] = imports;
    const min = [0, 1, 2].map((i) => Math.max(a.min[i], b.min[i]));
    const max = [0, 1, 2].map((i) => Math.min(a.max[i], b.max[i]));
    // Like Manifold with faces that only partly cover each other: contact leaves nothing.
    if (min.some((v, i) => v >= max[i])) {
      say("Current top level object is empty.");
      process.exit(1);
    }
    box6 = [...min, ...max];
  }
  if (box6) {
    lo = box6.slice(0, 3);
    size = [0, 1, 2].map((i) => box6[i + 3] - box6[i]);
    minZ = lo[2];
    tris = box(lo, box6.slice(3));
  } else {
    tris = meshFor([0, 0, minZ], [size[0], size[1], minZ + size[2]]);
    if (pitch) {
      const [mx, my, mz] = [size[0] / 2, size[1] / 2, minZ + size[2] / 2];
      for (const x of [mx - pitch / 2, mx + pitch / 2]) {
        // Turned inside out: the faces of a hollow point into it.
        tris.push(...box([x - 1, my - 1, mz - 1], [x + 1, my + 1, mz + 1]).map(([a, b, c]) => [a, c, b]));
      }
    }
  }
  for (const out of outputs) {
    if (out.endsWith(".png")) {
      writeFileSync(out, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
    } else if (format === "3mf" || out.endsWith(".3mf")) {
      // A real 3MF (stored zip) with the same mesh, so the server's mesh checks have something to read.
      writeFileSync(out, threeMf(tris));
    } else if (format === "binstl") {
      // A real binary STL, so measurements have something to measure.
      writeFileSync(out, stl(tris));
    } else {
      writeFileSync(out, Buffer.from("fake stl"));
    }
  }
  if (summaryFile) {
    writeFileSync(
      summaryFile,
      JSON.stringify({
        geometry: {
          bounding_box: { min: lo, max: [lo[0] + size[0], lo[1] + size[1], minZ + size[2]], size },
          dimensions: 3,
          facets: 12,
          // Like the real thing: a single object without boolean operations comes back unchecked,
          // without "simple" and "vertices".
          ...(has("nonmanifold") ? { convex: false } : { vertices: 8, simple: true }),
        },
        time: { total: 5 },
      }),
    );
  }
  say("   Top level object is a 3D object (manifold):");
  process.exit(0);
}

/** The bounding box of a binary STL (the boxes this fake writes). */
function readBoxStl(file) {
  const buf = readFileSync(file);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const count = buf.readUInt32LE(80);
  for (let t = 0; t < count; t++) {
    for (let v = 0; v < 3; v++) {
      for (let a = 0; a < 3; a++) {
        const x = buf.readFloatLE(84 + t * 50 + 12 + v * 12 + a * 4);
        if (x < min[a]) min[a] = x;
        if (x > max[a]) max[a] = x;
      }
    }
  }
  return { min, max };
}

function box(min, max) {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const quad = (a, b, c, d) => [
    [a, b, c],
    [a, c, d],
  ];
  return [
    ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]),
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
    ...quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]),
    ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
    ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
  ];
}

/** Both sides of a horizontal rectangle: what Manifold writes for two faces that only touch. */
function sheet(x0, y0, x1, y1, z) {
  return [
    [
      [x0, y0, z],
      [x1, y0, z],
      [x0, y1, z],
    ],
    [
      [x0, y1, z],
      [x1, y0, z],
      [x1, y1, z],
    ],
    [
      [x0, y0, z],
      [x0, y1, z],
      [x1, y1, z],
    ],
    [
      [x1, y0, z],
      [x0, y0, z],
      [x1, y1, z],
    ],
  ];
}

/** The mesh the markers ask for; by default the bounding box. */
function meshFor(min, max) {
  // An open box: the top face is missing.
  if (has("open")) return box(min, max).filter((_, i) => i !== 2 && i !== 3);
  // Two cubes that share only one edge.
  if (has("edgecontact")) return [...box([0, 0, 0], [10, 10, 10]), ...box([10, 10, 0], [20, 20, 10])];
  // Two touching faces at different heights: an overlap check where parts only touch.
  if (has("touching2")) return [...sheet(0, 0, 20, 20, 10), ...sheet(0, 0, 20, 20, 30)];
  // One touching face next to a real overlap.
  if (has("overlapmix")) return [...box([0, 0, 0], [2, 2, 2]), ...sheet(10, 0, 30, 20, 5)];
  if (max[2] - min[2] === 0) return sheet(min[0], min[1], max[0], max[1], min[2]);
  return box(min, max);
}

function stl(tris) {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    t.flat().forEach((v, j) => {
      buf.writeFloatLE(v, 84 + i * 50 + 12 + j * 4);
    });
  });
  return buf;
}

/** A 3MF as a zip with stored (uncompressed) entries and indexed vertices. */
function threeMf(tris) {
  const index = new Map();
  const verts = [];
  const faces = tris.map((t) =>
    t.map((p) => {
      const key = p.join(",");
      if (!index.has(key)) {
        index.set(key, verts.length);
        verts.push(p);
      }
      return index.get(key);
    }),
  );
  const model = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    '<resources><object id="1" type="model"><mesh><vertices>',
    ...verts.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}" />`),
    "</vertices><triangles>",
    ...faces.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}" />`),
    '</triangles></mesh></object></resources><build><item objectid="1"/></build></model>',
  ].join("\n");
  return zip([
    ["[Content_Types].xml", '<?xml version="1.0"?><Types/>'],
    ["3D/3dmodel.model", model],
  ]);
}

function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text);
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}
