#!/usr/bin/env node
// A stand-in for the OpenSCAD CLI. It answers like OpenSCAD does for the handful of calls the
// server makes, driven by "// FAKE:<marker>" comments in the .scad file. Every call is logged to
// FAKE_OPENSCAD_LOG as one JSON line.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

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
      parameters.push({
        name: m[1],
        initial,
        type: typeof initial === "string" ? "string" : typeof initial === "boolean" ? "boolean" : "number",
        group: "Parameters",
        ...(list ? { options: list.split(",").map((v) => ({ name: v.trim(), value: v.trim() })) } : {}),
      });
    }
    console.log(JSON.stringify({ parameters, title: name.replace(/\.scad$/, "") }));
    process.exit(0);
  }
  if (has("syntax")) {
    say(`ERROR: Parser error: syntax error in file ${name}, line 2`);
    say(`Can't parse file '${name}'!`);
    process.exit(1);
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
  if (has("assert")) {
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
  const size = /\/\/ FAKE:size=([\d.]+),([\d.]+),([\d.]+)/.exec(code)?.slice(1).map(Number) ?? [10, 20, 30];
  const minZ = Number(/\/\/ FAKE:minz=(-?[\d.]+)/.exec(code)?.[1] ?? 0);
  for (const out of outputs) {
    if (out.endsWith(".png")) {
      writeFileSync(out, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
    } else if (format === "3mf" || out.endsWith(".3mf")) {
      writeFileSync(out, Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.from("fake 3mf")]));
    } else if (format === "binstl") {
      // A real binary STL of the bounding box, so measurements have something to measure.
      writeFileSync(out, boxStl([0, 0, minZ], [size[0], size[1], minZ + size[2]]));
    } else {
      writeFileSync(out, Buffer.from("fake stl"));
    }
  }
  if (summaryFile) {
    writeFileSync(
      summaryFile,
      JSON.stringify({
        geometry: {
          bounding_box: { min: [0, 0, minZ], max: [size[0], size[1], minZ + size[2]], size },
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

function boxStl(min, max) {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const quad = (a, b, c, d) => [
    [a, b, c],
    [a, c, d],
  ];
  const tris = [
    ...quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]),
    ...quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
    ...quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]),
    ...quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
    ...quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
  ];
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    t.flat().forEach((v, j) => {
      buf.writeFloatLE(v, 84 + i * 50 + 12 + j * 4);
    });
  });
  return buf;
}
