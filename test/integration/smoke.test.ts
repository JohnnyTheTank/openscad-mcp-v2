/** Runs against the real OpenSCAD when it is installed; skipped otherwise. */
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NOTES } from "../../src/guidelines/libraries.js";
import { PRINTING_GUIDELINES } from "../../src/guidelines/printing.js";
import { OPENSCAD_REFERENCE } from "../../src/guidelines/reference.js";
import { getInfo } from "../../src/openscad/info.js";
import { locateOpenScad } from "../../src/openscad/locate.js";
import { type Connected, connect, type TestEnv, testEnv } from "../helpers.js";

const located = await locateOpenScad(process.env.OPENSCAD_PATH || undefined).catch((e: Error) => e);
const real = located instanceof Error ? undefined : located;
// CI sets OPENSCAD_SMOKE_REQUIRED: a broken installation must fail there, not skip the suite.
if (process.env.OPENSCAD_SMOKE_REQUIRED && !real) {
  const why = located instanceof Error ? located.message : "no executable";
  throw new Error(`OPENSCAD_SMOKE_REQUIRED is set, but OpenSCAD was not found: ${why}`);
}

const BRACKET = `// === MAIN PARAMETERS ===
width = 40;   // Width (mm)
depth = 20;   // Depth (mm)
height = 10;  // Height (mm)
hole_d = 4.5; // Screw hole diameter (mm)

$fn = $preview ? 24 : 64;

// PRINT ORIENTATION: flat on the bed, as modelled.
echo(volume_estimate = width * depth * height);
difference() {
  cube([width, depth, height]);
  translate([width / 2, depth / 2, -1]) cylinder(d = hole_d, h = height + 2);
}
`;

describe.skipIf(!real)("with the real OpenSCAD", () => {
  let env: TestEnv;
  let mcp: Connected;

  beforeAll(async () => {
    env = await testEnv({ OPENSCAD_PATH: real!.bin });
    mcp = await connect(env.config);
  });
  afterAll(async () => {
    await mcp.close();
    await env.cleanup();
  });

  it("reports the installation", async () => {
    const r = await mcp.call("check_setup");
    expect(r.text).toContain("Setup is complete.");
    expect(r.text).toMatch(/OpenSCAD \d{4}\.\d{2}/);
  });

  it("creates a design, validates it and renders a real PNG", async () => {
    const r = await mcp.call("create_design", { name: "smoke bracket", code: BRACKET });
    expect(r.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    expect(r.text).toContain("volume_estimate = 8000");
    expect(r.images).toHaveLength(1);
    const png = Buffer.from(r.images[0]!.data!, "base64");
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    // IHDR: width and height as configured.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual(env.config.imageSize);
    expect(png.length).toBeGreaterThan(2000);
  });

  it("measures the model, checks the printers and exports a real 3MF and STL", async () => {
    const analysis = await mcp.call("analyze_design", { name: "smoke-bracket" });
    expect(analysis.text).toContain("Size: 40 × 20 × 10 mm (X × Y × Z).");
    expect(analysis.text).toContain("Mesh: closed solid");
    expect(analysis.text).toContain("Bed contact: the lowest point is on z = 0.");
    expect(analysis.text).toContain("Bambu Lab A1 mini [a1mini] 180 × 180 × 180 mm: fits.");

    const exported = await mcp.call("export_design", { name: "smoke-bracket" });
    const file = String(exported.data?.path);
    expect(file).toMatch(/smoke-bracket-v0001\.3mf$/);
    const zip = await readFile(file);
    expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    expect(zip.includes("3D/3dmodel.model")).toBe(true);
    expect(exported.data).toMatchObject({ size_mm: [40, 20, 10], closed_solid: true, fits_all: true });

    const variant = await mcp.call("export_design", {
      name: "smoke-bracket",
      format: "stl",
      params: { width: 300 },
    });
    expect(variant.text).toContain("Size: 300 × 20 × 10 mm");
    expect(variant.text).toContain("DOES NOT FIT");
    const stl = await readFile(String(variant.data?.path));
    // Binary STL: 80 byte header, then the triangle count, 50 bytes per triangle.
    expect(stl.length).toBe(84 + stl.readUInt32LE(80) * 50);
  });

  it("reads and changes parameters", async () => {
    const listed = await mcp.call("set_parameters", { name: "smoke-bracket" });
    expect(listed.text).toContain("- width = 40 (number)");
    const changed = await mcp.call("set_parameters", {
      name: "smoke-bracket",
      params: { width: 50 },
      preview: false,
    });
    expect(changed.text).toContain("width: 40 → 50");
    expect((await mcp.call("analyze_design", { name: "smoke-bracket" })).text).toContain(
      "Size: 50 × 20 × 10 mm",
    );
    await mcp.call("restore_version", { name: "smoke-bracket", version: 1, preview: false });
  });

  it("renders several views", async () => {
    const r = await mcp.call("render_views", { name: "smoke-bracket", views: ["front", "top"] });
    expect(r.images).toHaveLength(2);
    expect(r.text).toContain("2 of 2 views rendered (render");
  });

  it("finds a syntax error with its line", async () => {
    const r = await mcp.call("update_design", {
      name: "smoke-bracket",
      edits: [{ old_string: "cube([width, depth, height]);", new_string: "cube([width, depth, height];" }],
    });
    expect(r.text).toContain("OpenSCAD: FAILED");
    expect(r.text).toMatch(/smoke-bracket\.scad:\d+: Parser error/);
    expect(r.images).toHaveLength(0);
  });

  it("treats a failed assert as an error", async () => {
    const r = await mcp.call("update_design", {
      name: "smoke-bracket",
      code: `${BRACKET}\nassert(hole_d < 3, "hole too large");\n`,
    });
    expect(r.text).toContain("OpenSCAD: FAILED");
    expect(r.text).toContain('"hole too large"');
    expect(r.data).toBeDefined();
  });

  it("treats a missing import() file as an error, and a sealed cavity as part of its body", async () => {
    // Validation does not evaluate import(); every run that builds geometry does.
    await mcp.call("create_design", {
      name: "smoke import",
      code: 'cube(5);\nimport("missing.stl");\n',
      preview: false,
    });
    const missing = await mcp.call("analyze_design", { name: "smoke-import" });
    expect(missing.text).toContain("OpenSCAD: FAILED");
    expect(missing.text).toContain("Can't open import file");
    await mcp.call("create_design", {
      name: "smoke cavity",
      code: "difference() { cube(20); translate([5, 5, 5]) cube(10); }\n",
      preview: false,
    });
    const r = await mcp.call("analyze_design", { name: "smoke-cavity" });
    expect(r.text).toContain("closed solid, volume 7000 mm³");
    expect(r.text).not.toContain("separate bodies");
  });

  it("renders the helper modules of the reference as closed solids", async () => {
    const helpers = /## Rounded and chamfered bodies without a library\n\n```scad\n([\s\S]*?)```/.exec(
      OPENSCAD_REFERENCE,
    )?.[1];
    expect(helpers).toContain("module rounded_extrude(");
    const code = `${helpers}
$fn = $preview ? 24 : 64;
// PRINT ORIENTATION: flat on the bed, as modelled.
difference() {
  union() {
    rounded_box([40, 20, 10], 3);
    // a C-ring that is not convex, every outer edge rounded
    translate([0, 30, 0]) rounded_extrude(12, 1.5) offset(r = 1.5) offset(delta = -1.5)
      difference() { circle(d = 20); circle(d = 12); translate([-4, -12]) square([8, 8]); }
    translate([30, 0, 0]) chamfered_cylinder(10, 12, 1);
  }
  translate([0, 0, 10]) countersunk_hole(4.5, 8.4, 10);
}
`;
    const created = await mcp.call("create_design", { name: "smoke helpers", code, preview: false });
    expect(created.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    const analysis = await mcp.call("analyze_design", { name: "smoke-helpers" });
    expect(analysis.text).toContain("Size: 55 × 50 × 12 mm (X × Y × Z).");
    expect(analysis.text).toContain("Mesh: closed solid");
    expect(analysis.data?.duration_ms).toBeLessThan(10_000);
  });

  it("validates, renders and measures a linked file with a relative include in its own folder", async () => {
    const folder = path.join(await realpath(env.dir), "elsewhere", "shelf");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "sizes.scad"), "plate = [30, 15, 4];\n");
    const file = path.join(folder, "plate.scad");
    await writeFile(file, "include <sizes.scad>\ncube(plate);\n");
    const linked = await mcp.call("link_file", { path: file });
    expect(linked.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    expect(linked.images).toHaveLength(1);
    const analysis = await mcp.call("analyze_design", { name: "plate" });
    expect(analysis.text).toContain("Size: 30 × 15 × 4 mm (X × Y × Z).");
    await mcp.call("update_design", {
      name: "plate",
      edits: [{ old_string: "cube(plate);", new_string: "cube(plate * 2);" }],
      preview: false,
    });
    expect(await readFile(file, "utf8")).toContain("cube(plate * 2);");
    expect((await mcp.call("analyze_design", { name: "plate" })).text).toContain("Size: 60 × 30 × 8 mm");
  });

  it("renders the fit-check pattern of the guidelines in every mode", async () => {
    const code = /## Parts that fit or move together\n[\s\S]*?```scad\n([\s\S]*?)```/.exec(
      PRINTING_GUIDELINES,
    )?.[1];
    expect(code).toContain('part = "all"; // [all, socket, peg, asm_socket, asm_peg, assembled]');
    const created = await mcp.call("create_design", { name: "smoke fit", code: code!, preview: false });
    expect(created.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    const layout = await mcp.call("analyze_design", { name: "smoke-fit" });
    expect(layout.text).toContain("Size: 50 × 30 × 12 mm (X × Y × Z). Bounding box: X -25 … 25");
    // The pattern prints without supports, and the analysis says so.
    expect(layout.text).toContain(
      "Overhangs (faces more than 45° from vertical that point down and are not on the bed): none.",
    );
    // The assembly the guidelines describe: the peg stands on the floor of its hole, 0.2 mm all around.
    const fits = await mcp.call("check_assembly", { name: "smoke-fit" });
    expect(fits.text).toMatch(
      /- asm_socket × asm_peg: touching, 78\.\d+ mm² of contact at X -5 … 5, Y -5 … 5, Z 2/,
    );
    expect(fits.data?.ok).toBe(true);
    const tight = await mcp.call("check_assembly", {
      name: "smoke-fit",
      variants: [
        { label: "as designed", params: {} },
        { label: "too tight", params: { clearance: -0.5 } },
      ],
    });
    expect(tight.text).toMatch(/Pose "too tight"[\s\S]*- asm_socket × asm_peg: OVERLAP, \d+(\.\d+)? mm³/);
    expect(tight.data?.ok).toBe(false);
    // Lifted 0.5 mm: apart, with the gap below the peg.
    await mcp.call("update_design", {
      name: "smoke-fit",
      edits: [{ old_string: "translate([0, 0, 2]) peg();", new_string: "translate([0, 0, 2.5]) peg();" }],
      preview: false,
    });
    const lifted = await mcp.call("check_assembly", { name: "smoke-fit" });
    expect(lifted.text).toContain("- asm_socket × asm_peg: apart, nearest 0.2 mm");
    await mcp.call("update_design", {
      name: "smoke-fit",
      edits: [{ old_string: "translate([0, 0, 2.5]) peg();", new_string: "translate([0, 0, 2]) peg();" }],
      preview: false,
    });
    const section = await mcp.call("render_views", {
      name: "smoke-fit",
      section: { axis: "y" },
      assembly: true,
    });
    expect(section.text).toContain("Cut open at y = 0 mm");
    expect(section.text).toContain("Colours: asm_socket blue, asm_peg orange.");
    expect(section.text).toContain("OpenSCAD: OK");
    expect(section.images).toHaveLength(2);
    // The line the guidelines give: socket wall, clearance, peg, clearance, socket wall.
    const fit = await mcp.call("measure_design", {
      name: "smoke-fit",
      lines: [{ through: [0, 0, 6], axis: "x" }],
      params: { part: "assembled" },
    });
    expect(fit.text).toContain(
      "solid 9.8 (-15 … -5.2), empty 0.2 (-5.2 … -5), solid 10 (-5 … 5), empty 0.2 (5 … 5.2), solid 9.8 (5.2 … 15)",
    );
    const missed = await mcp.call("render_views", { name: "smoke-fit", section: { axis: "z", at: -5 } });
    expect(missed.text).toContain("leaves nothing of the model (the model spans z = 0 … 12 mm)");
    const views = await mcp.call("update_design", {
      name: "smoke-fit",
      edits: [{ old_string: "clearance = 0.2;", new_string: "clearance = 0.25;" }],
      views: ["iso", "bottom"],
    });
    expect(views.text).toContain("Images attached (iso, bottom; rendered geometry");
    expect(views.images).toHaveLength(2);
    // The guidelines' `part` parameter: the layout, each part alone on the bed, each asm_ part in place.
    const parts = await mcp.call("export_design", { name: "smoke-fit", parts: true, format: "stl" });
    expect(parts.text).toContain('Exported 5 of 5 parts of "smoke-fit"');
    expect(parts.text).toMatch(/Part "socket": .*-socket\.stl[\s\S]*Size: 30 × 30 × 10 mm/);
    expect(parts.text).toMatch(/Part "peg": .*-peg\.stl[\s\S]*Size: 10 × 10 × 12 mm/);
    expect(parts.text).toMatch(/Part "asm_peg": .*-asm-peg\.stl .*\n {2}Position of use/);
    expect(parts.text).not.toContain("above the bed");
  });

  it("checks a clamp against the desk it grips", async () => {
    const code = `// Which part to draw
part = "all"; // [all, clamp, asm_clamp, ref_desk]
// Desk thickness (mm)
desk = 25;
// Opening of the clamp (mm)
opening = 24;
module clamp() difference() {
  cube([30, 20, opening + 10]);
  translate([10, -1, 5]) cube([21, 22, opening]);
}
// PRINT ORIENTATION: on its side, no supports.
if (part == "ref_desk") translate([20, -20, 5]) cube([60, 60, desk]);
else clamp();
`;
    await mcp.call("create_design", { name: "smoke clamp", code, preview: false });
    const narrow = await mcp.call("check_assembly", { name: "smoke-clamp" });
    expect(narrow.text).toContain(
      "- asm_clamp × ref_desk: OVERLAP, 200 mm³ (200 mm³ at X 20 … 30, Y 0 … 20, Z 29 … 30): the part runs into ref_desk: it does not fit there, unless that is a deliberate press fit or grip.",
    );
    const fits = await mcp.call("check_assembly", {
      name: "smoke-clamp",
      variants: [
        { label: "exact", params: { opening: 25 } },
        { label: "loose", params: { opening: 25.5 } },
      ],
    });
    expect(fits.text).toContain(
      "- asm_clamp × ref_desk: touching, 400 mm² of contact at X 20 … 30, Y 0 … 20, Z 5; X 20 … 30, Y 0 … 20, Z 30",
    );
    expect(fits.text).toContain(
      "- asm_clamp × ref_desk: touching, 200 mm² of contact at X 20 … 30, Y 0 … 20, Z 5,",
    );
  });

  it("finds the overhangs of a mushroom and lets a 45° chamfer pass", async () => {
    const code = `// PRINT ORIENTATION: stem down, no supports needed
$fn = 64;
difference() {
  union() {
    cylinder(d = 10, h = 20);
    translate([0, 0, 20]) cylinder(d = 40, h = 5);
    translate([30, -10, 0]) cube([20, 20, 15]);
    // A ledge under the block's right side with a 45° underside
    translate([50, -10, 5]) rotate([-90, 0, 0]) linear_extrude(20) polygon([[0, 0], [0, -10], [10, -10]]);
  }
  // A horizontal hole through block and ledge
  translate([25, 0, 7]) rotate([0, 90, 0]) cylinder(d = 5, h = 40);
}
`;
    await mcp.call("create_design", { name: "smoke mushroom", code, preview: false });
    const r = await mcp.call("analyze_design", { name: "smoke-mushroom" });
    // The cap's underside, a ring of π (20² − 5²) mm², and the top of the hole; not the chamfer.
    // Mushroom and block are separate bodies, so each region names its body.
    expect(r.text).toContain("2 regions");
    expect(r.text).toMatch(
      /- body 1: 117\d\.\d+ mm², flat \(a ceiling\), z = 20, X -20 … 20, Y -20 … 20, narrowest 40 mm/,
    );
    expect(r.text).toMatch(
      /- body 2: \d+(\.\d+)? mm², sloped, up to \d+° from vertical, z [\d.]+ … [\d.]+, X 30 … [\d.]+, Y -1\.77 … 1\.77, narrowest 3\.54 mm/,
    );
    expect(r.text).toContain("The print orientation in the code says no supports");
  });

  it("stops the hinge recipe's filled knuckles a few degrees past flat", async () => {
    // The stop of the print-in-place hinge recipe in the guidelines, without the pin.
    const code = `// Size of each leaf (mm)
leaf = [40, 30, 3];
// Gap between moving surfaces (mm)
gap = 0.4;
// Knuckle radius; the axis is at z = r (mm)
r = 3;
// Number of knuckles
knuckles = 3;
// Degrees past flat: positive opens beyond 180°, negative folds closed
pose = 0;
// Only the overlap of the two leaves
show_overlap = false;

$fn = 48;
seg = (leaf[0] - (knuckles - 1) * gap) / knuckles;
function x0(i) = -leaf[0] / 2 + i * (seg + gap);

// s = -1: leaf at -Y with the even knuckles; s = 1: leaf at +Y with the odd ones
module leaf(s) {
  translate([-leaf[0] / 2, s > 0 ? r + gap : -leaf[1], 0]) cube([leaf[0], leaf[1] - r - gap, leaf[2]]);
  for (i = [s < 0 ? 0 : 1 : 2 : knuckles - 1]) translate([x0(i), 0, 0]) {
    translate([0, 0, r]) rotate([0, 90, 0]) cylinder(r = r, h = seg);
    translate([0, -r, 0]) cube([seg, 2 * r, r]); // the stop: lower half filled to the bed
    translate([0, s > 0 ? 0 : -r - gap - 0.01, 0]) cube([seg, r + gap + 0.01, leaf[2]]);
  }
}
module moving() translate([0, 0, r]) rotate([-pose, 0, 0]) translate([0, 0, -r]) leaf(1);

if (show_overlap) intersection() { leaf(-1); moving(); }
else { leaf(-1); moving(); }
`;
    const created = await mcp.call("create_design", { name: "smoke hinge stop", code, preview: false });
    expect(created.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    const at = (pose: number) =>
      mcp.call("analyze_design", { name: "smoke-hinge-stop", params: { show_overlap: true, pose } });
    for (const pose of [0, 8, -90, -179]) expect((await at(pose)).text, `pose ${pose}`).toContain("Empty:");
    expect((await at(15)).text).toMatch(/Size: 40 × [\d.]+ × [\d.]+ mm/);
    // The guidelines say a line along the axis shows each gap between the knuckles.
    const axis = await mcp.call("measure_design", {
      name: "smoke-hinge-stop",
      lines: [{ through: [0, 0, 3], axis: "x" }],
    });
    expect(axis.text).toContain(
      "solid 13.07 (-20 … -6.93), empty 0.4 (-6.93 … -6.53), solid 13.07 (-6.53 … 6.53), empty 0.4 (6.53 … 6.93), solid 13.07 (6.93 … 20)",
    );
  });

  it("measures the cone-pin knuckle gaps where the hinge recipe says", async () => {
    // Two knuckles of the print-in-place hinge recipe: a 45° cone in a socket moved back by gap × √2.
    const code = `// Knuckle radius; the axis is at z = r (mm)
r = 3;
// Gap between moving surfaces (mm)
gap = 0.4;
// Radius of the cone pin (mm)
cone_r = 2;

$fn = 64;
shift = gap * sqrt(2);

module knuckle_a() {
  translate([-10, 0, r]) rotate([0, 90, 0]) cylinder(r = r, h = 10 - gap / 2);
  translate([-gap / 2, 0, r]) rotate([0, 90, 0]) cylinder(r1 = cone_r, r2 = 0, h = cone_r);
}
module knuckle_b() difference() {
  translate([gap / 2, 0, r]) rotate([0, 90, 0]) cylinder(r = r, h = 10 - gap / 2);
  translate([-gap / 2 + shift, 0, r]) rotate([0, 90, 0]) cylinder(r1 = cone_r, r2 = 0, h = cone_r);
  // the socket's mouth, continuing the 45° face out of the knuckle
  translate([-gap / 2 + shift - 1, 0, r]) rotate([0, 90, 0]) cylinder(r1 = cone_r + 1, r2 = cone_r, h = 1);
}
knuckle_a();
knuckle_b();
`;
    const created = await mcp.call("create_design", { name: "smoke cone knuckles", code, preview: false });
    expect(created.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    // The lines the guidelines name: beside the cones (r - 0.5, r + 0.5) and on the axis.
    const r = await mcp.call("measure_design", {
      name: "smoke-cone-knuckles",
      lines: [
        { through: [0, 2.5, 3.5], axis: "x", label: "beside" },
        { through: [0, 0, 3], axis: "x", label: "axis" },
      ],
    });
    expect(r.text).toContain(
      '"beside" along X through (0, 2.5, 3.5): solid 9.8 (-10 … -0.2), empty 0.4 (-0.2 … 0.2), solid 9.8 (0.2 … 10)',
    );
    expect(r.text).toContain(
      '"axis" along X through (0, 0, 3): solid 11.8 (-10 … 1.8), empty 0.57 (1.8 … 2.37), solid 7.63 (2.37 … 10)',
    );
  });

  // The faults found in the A/B test of December 2026, with the designs it reproduced them with.
  it("checks the mesh itself: a lone polyhedron, open or closed, and a rotate_extrude", async () => {
    const code = `size = 10;
open_top = false;
shape = "poly"; // [poly, ring]
faces = open_top
  ? [[0,1,2,3],[4,5,1,0],[5,6,2,1],[6,7,3,2],[7,4,0,3]]
  : [[0,1,2,3],[4,5,1,0],[7,6,5,4],[5,6,2,1],[6,7,3,2],[7,4,0,3]];
if (shape == "ring") rotate_extrude($fn = 48) translate([20, 0]) square([3, 5]);
else polyhedron([[0,0,0],[size,0,0],[size,size,0],[0,size,0],[0,0,size],[size,0,size],[size,size,size],[0,size,size]], faces);
`;
    await mcp.call("create_design", { name: "smoke closed", code, preview: false });
    const r = await mcp.call("analyze_design", {
      name: "smoke-closed",
      variants: [
        { label: "closed", params: {} },
        { label: "open", params: { open_top: true } },
        { label: "ring", params: { shape: "ring" } },
      ],
    });
    const [closed, open, ring] = r.data!.variants as Record<string, unknown>[];
    expect(closed).toMatchObject({ closed_solid: true, volume_mm3: 1000 });
    expect(open).toMatchObject({ closed_solid: false, open_edges: 4 });
    expect(ring).toMatchObject({ closed_solid: true });
    expect(r.text).toContain("The mesh is NOT a closed solid: 4 edges belong to one face only");
    const exported = await mcp.call("export_design", { name: "smoke-closed", params: { open_top: true } });
    expect(exported.data).toMatchObject({ closed_solid: false });
  });

  it("warns about solids that touch along an edge only, in STL and 3MF", async () => {
    const code =
      "block_size = 10;\nunion() {\n  cube(block_size);\n  translate([block_size, block_size, 0]) cube(block_size);\n}\n";
    await mcp.call("create_design", { name: "smoke edge contact", code, preview: false });
    for (const format of ["stl", "3mf"]) {
      const r = await mcp.call("export_design", { name: "smoke-edge-contact", format });
      expect(r.text, format).toContain("1 edge is shared by 4 or more faces, at X 10, Y 10, Z 0 … 10");
      expect(r.data, format).toMatchObject({ closed_solid: true, non_manifold_edges: 1, volume_mm3: 2000 });
    }
  });

  it("calls touching faces touching, at two heights and tilted, by their volume", async () => {
    const code = `mode = "one"; // [one, two, tilted, overlap]
module touching_pair() intersection() { cube([20, 20, 10]); translate([0, 0, 10]) cube([20, 20, 10]); }
if (mode == "one") touching_pair();
else if (mode == "two") union() { touching_pair(); translate([0, 0, 20]) touching_pair(); }
else if (mode == "tilted") rotate([30, 0, 0]) touching_pair();
else union() { touching_pair(); translate([40, 0, 0]) intersection() { cube(20); translate([18, 0, 0]) cube(20); } }
`;
    await mcp.call("create_design", { name: "smoke touching", code, preview: false });
    const r = await mcp.call("analyze_design", {
      name: "smoke-touching",
      variants: [
        { label: "one", params: { mode: "one" } },
        { label: "two", params: { mode: "two" } },
        { label: "tilted", params: { mode: "tilted" } },
        { label: "overlap", params: { mode: "overlap" } },
      ],
    });
    const [one, two, tilted, overlap] = r.data!.variants as Record<string, unknown>[];
    expect(one).toMatchObject({ touching_only: true, contact_area_mm2: 400 });
    expect(two).toMatchObject({ touching_only: true, contact_area_mm2: 800 });
    expect(tilted).toMatchObject({ touching_only: true });
    // A 2 mm overlap beside the contact face shows with its volume. (Where a contact face runs
    // into a solid, Manifold drops it from the union: verified with 2026.10.)
    expect(overlap).toMatchObject({ overlap_volume_mm3: 800, touching_faces: 1 });
    expect(overlap).not.toHaveProperty("touching_only");
  });

  it("does not count the stairs of the reference's rounded_extrude chamfer as overhangs", async () => {
    const module = /module rounded_extrude[\s\S]*?\n}\n/.exec(OPENSCAD_REFERENCE)![0];
    const code = `${module}rounded_extrude(20, 1.5) offset(r = 1.5) offset(delta = -1.5) difference() { square([60, 30], center = true); square([40, 10], center = true); }\n`;
    await mcp.call("create_design", { name: "smoke stairs", code, preview: false });
    const r = await mcp.call("analyze_design", { name: "smoke-stairs" });
    expect(r.text).toContain(
      "Overhangs (faces more than 45° from vertical that point down and are not on the bed): none.",
    );
    expect(r.text).toMatch(/Not counted: \d+ small ledges/);
  });

  it("finds a function that replaces one of BOSL2", async () => {
    const { libraries } = await getInfo(real!.bin);
    if (!libraries.some((l) => l.name === "BOSL2")) return;
    const code =
      "include <BOSL2/std.scad>\n\n// Running total\nfunction cumsum(v) = [for (x = v) x];\ncuboid([20, 20, 10], rounding = 2);\n";
    const r = await mcp.call("create_design", { name: "smoke shadow", code, preview: false });
    expect(r.text).toContain(
      "- line 4: function cumsum() is also defined in BOSL2/math.scad (included through BOSL2/std.scad).",
    );
  });

  it("confirms the gear table of the BOSL2 notes", async () => {
    const { libraries } = await getInfo(real!.bin);
    if (!libraries.some((l) => l.name === "BOSL2")) return;
    expect(NOTES.BOSL2).toContain("a spur gear has a tooth centred on +Y, a ring gear a tooth centred on +X");
    const code = `include <BOSL2/std.scad>
include <BOSL2/gears.scad>
// Which gear to draw
part = "spur13"; // [spur13, ring42, spin, rack, asm_a, asm_b]
// Helix angle of the second gear (degrees)
helix_b = -20;
$fn = 32;
module gear(teeth, helical = 0, spin = 0, t = 2)
  spur_gear(mod = 1, teeth = teeth, thickness = t, helical = helical, gear_spin = spin, profile_shift = 0, backlash = 0.1, anchor = BOTTOM);
if (part == "spur13") gear(13);
else if (part == "ring42") ring_gear(mod = 1, teeth = 42, backing = 3, thickness = 2, profile_shift = 0, anchor = BOTTOM);
else if (part == "spin") gear(20, spin = 5);
else if (part == "rack") rack(mod = 1, teeth = 5, thickness = 2, profile_shift = 0, anchor = BOTTOM);
else if (part == "asm_a") gear(20, helical = 20, t = 8);
else if (part == "asm_b")
  right(gear_dist(mod = 1, teeth1 = 20, teeth2 = 20, helical = 20, profile_shift1 = 0, profile_shift2 = 0))
    gear(20, helical = helix_b, spin = 180 / 20, t = 8);
`;
    const created = await mcp.call("create_design", { name: "smoke gears", code, preview: false });
    expect(created.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    expect(created.text).not.toContain("Code checks");
    const at = (deg: number, r: number) => [
      r * Math.cos((deg * Math.PI) / 180),
      r * Math.sin((deg * Math.PI) / 180),
      1,
    ];
    const states = async (part: string, points: number[][]) =>
      (
        (
          await mcp.call("measure_design", {
            name: "smoke-gears",
            params: { part },
            points: points.map((p) => ({ at: p })),
          })
        ).data!.points as { state: string }[]
      ).map((p) => p.state);
    // 13 teeth, tip radius 7.5: a tooth on +Y, a gap on +X.
    expect(await states("spur13", [at(90, 7.3), at(0, 7.3)])).toEqual(["solid", "empty"]);
    // 42 teeth inside, tips at radius 20: a tooth on +X, a gap half a tooth (4.29°) away.
    expect(await states("ring42", [at(0, 20.2), at(180 / 42, 20.2)])).toEqual(["solid", "empty"]);
    // gear_spin = 5 turns the +Y tooth counterclockwise to 95°.
    expect(await states("spin", [at(95, 10.8), at(85, 10.8)])).toEqual(["solid", "empty"]);
    // The rack's teeth point up; one is centred on x = 0, the gap half a pitch (π / 2) away.
    expect(
      await states("rack", [
        [0, 0, 4.3],
        [Math.PI / 2, 0, 4.3],
      ]),
    ).toEqual(["solid", "empty"]);
    // Helical gears on parallel axes: opposite signs mesh, the same sign collides.
    const helix = await mcp.call("check_assembly", {
      name: "smoke-gears",
      variants: [
        { label: "opposite", params: { helix_b: -20 } },
        { label: "same", params: { helix_b: 20 } },
      ],
    });
    expect(helix.text).toMatch(/Pose "opposite"[^\n]*\n[\s\S]*?Pairs \(1; no overlap\)/);
    expect(helix.text).toMatch(/Pose "same"[^\n]*\n[\s\S]*?asm_a × asm_b: OVERLAP/);
  });

  it("finds a parameter the code ignores, an assert at a range end and walls that get too thin", async () => {
    // Like round 3's tube adapter: the bore follows the wall, not tube_id.
    const code = `// Outer diameter (mm)
hose_od = 20; // [12:40]
// Inner diameter of the tube (mm)
tube_id = 14; // [8:30]
// Wall thickness (mm)
wall = 2; // [0.4:0.1:4]
// Length (mm)
length = 20; // [10:60]

assert(hose_od - 2 * wall > 10, "bore narrower than 10 mm");

$fn = 64;
difference() {
  cylinder(d = hose_od, h = length);
  translate([0, 0, -1]) cylinder(d = hose_od - 2 * wall, h = length + 2);
}
`;
    await mcp.call("create_design", { name: "smoke adapter", code, preview: false });
    const r = await mcp.call("check_parameters", { name: "smoke-adapter" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("As it is: 20 × 20 × 20 mm, thinnest wall about 2 mm.");
    expect(r.text).toContain("- tube_id (range: 8 and 30; now 14): no effect");
    expect(r.text).toContain(
      `- hose_od = 12 (range: 12 and 40; now 20): Assertion '((hose_od - (2 * wall)) > 10)' failed: "bore narrower than 10 mm" (line 10).`,
    );
    expect(r.text).toMatch(/- wall = 0\.4 \(range: 0\.4 and 4; now 2\): thinnest wall about 0\.4 mm at/);
    expect(r.text).toContain(
      "- length (range: 10 and 60; now 20): 10 → 20 × 20 × 10 mm, 60 → 20 × 20 × 60 mm",
    );
  });

  it("does not call a parameter unused that only moves holes, and still finds the unused one", async () => {
    // Both designs keep volume, bounding box, facet count and centre of mass; the second one, a
    // bolt circle that turns, keeps the second moments too.
    const design = (param: string, holes: string) => `${param}
// Not used
unused = 5; // [1:9]
difference() {
  translate([-30, -20, 0]) cube([60, 40, 6]);
  ${holes} translate([0, 0, -1]) cylinder(h = 8, d = 5, $fn = 64);
}
`;
    const cases = [
      {
        name: "smoke-pitch",
        found: "pitch",
        code: design(
          "// Hole spacing (mm)\npitch = 40; // [20:1:48]",
          "for (x = [-pitch / 2, pitch / 2]) translate([x, 0, 0])",
        ),
      },
      {
        name: "smoke-turn",
        found: "turn",
        code: design(
          "// Angle of the bolt circle (degrees)\nturn = 0; // [-45:45]",
          "for (a = [0:90:270]) rotate(a + turn) translate([12, 0, 0]) rotate(-a - turn)",
        ),
      },
    ];
    for (const { name, found, code } of cases) {
      await mcp.call("create_design", { name, code, preview: false });
      const r = await mcp.call("check_parameters", { name });
      expect(r.isError).toBe(false);
      const params = r.data!.parameters as { name: string; no_effect: boolean }[];
      expect(params.map((p) => [p.name, p.no_effect])).toEqual([
        [found, false],
        ["unused", true],
      ]);
    }
  });

  it("finds the orientation without overhangs, with the rotate() OpenSCAD turns the same way", async () => {
    const body = "cube([10, 20, 40]);\ntranslate([0, 0, 32]) cube([40, 20, 8]);";
    await mcp.call("create_design", { name: "smoke gamma", code: `${body}\n`, preview: false });
    const r = await mcp.call("analyze_design", { name: "smoke-gamma", orientations: true });
    expect(r.text).toContain(
      "- as written (bottom on the bed): overhangs 600 mm² in 1 region, bed contact 200 mm², 40 × 20 × 40 mm",
    );
    expect(r.text).toContain("Least overhang: ");
    const rows = r.data!.orientations as {
      id: string;
      rotate: number[];
      overhang_area_mm2: number;
      bed_contact_mm2: number;
    }[];
    expect(rows[0]!.overhang_area_mm2).toBe(0);
    // Every row agrees with OpenSCAD's own rotate() of the model.
    for (const row of rows) {
      const name = `smoke gamma ${row.id}`;
      await mcp.call("create_design", {
        name,
        code: `rotate([${row.rotate.join(", ")}]) {\n${body}\n}\n`,
        preview: false,
      });
      const turned = await mcp.call("analyze_design", { name: name.replace(/ /g, "-") });
      const overhangs = turned.data!.overhangs as { total_area_mm2: number };
      expect(overhangs.total_area_mm2, row.id).toBeCloseTo(row.overhang_area_mm2, 1);
    }
  });

  it("renders every BOSL2 snippet of the library notes as a valid solid", async () => {
    const { libraries } = await getInfo(real!.bin);
    if (!libraries.some((l) => l.name === "BOSL2")) return;
    const snippets = [...NOTES.BOSL2!.matchAll(/```scad\n([\s\S]*?)```/g)].map((m) => m[1]!);
    expect(snippets.length).toBeGreaterThanOrEqual(2);
    for (const [i, snippet] of snippets.entries()) {
      const name = `smoke bosl2 ${i}`;
      const created = await mcp.call("create_design", { name, code: snippet, preview: false });
      expect(created.text, name).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
      expect(created.text, name).not.toContain("Code checks");
      const analysis = await mcp.call("analyze_design", { name: `smoke-bosl2-${i}` });
      expect(analysis.text, name).toContain("Mesh: closed solid");
      expect(analysis.data?.duration_ms, name).toBeLessThan(10_000);
      if (snippet.includes("asm_")) {
        // The snippet's own assembly: the parts fit when screwed together or meshed.
        const assembly = await mcp.call("check_assembly", { name: `smoke-bosl2-${i}` });
        expect(assembly.text, name).not.toContain("OVERLAP");
        expect(assembly.text, name).toContain("no overlap");
        expect(assembly.data?.ok, name).toBe(true);
      }
    }
  });
});
