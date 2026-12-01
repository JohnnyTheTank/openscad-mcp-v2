/** Runs against the real OpenSCAD when it is installed; skipped otherwise. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { locateOpenScad } from "../../src/openscad/locate.js";
import { type Connected, connect, type TestEnv, testEnv } from "../helpers.js";

const real = await locateOpenScad(process.env.OPENSCAD_PATH || undefined).catch(() => undefined);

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
});
