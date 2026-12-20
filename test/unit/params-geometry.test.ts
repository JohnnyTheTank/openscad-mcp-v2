import { describe, expect, it } from "vitest";
import { parseSummary } from "../../src/openscad/engine.js";
import { parsePrinters } from "../../src/printers.js";
import { describeGeometry, printOrientation, selectPrinters } from "../../src/tools/geometry.js";
import { fitSlider, rewriteParameters } from "../../src/workspace/params.js";

const CODE = `// Holder
// === MAIN PARAMETERS ===
// Diameter of the handle (mm)
handle_diameter = 28; // [15:0.5:50]
label = "A;B"; // text with a semicolon
with_label = true;
plate = [84, 5];
$fn = $preview ? 32 : 96;

module body() {
  handle_diameter = 99;
  cube(handle_diameter);
}
`;

describe("rewriteParameters", () => {
  it("changes only the values and keeps comments and layout", () => {
    const r = rewriteParameters(CODE, { handle_diameter: 32.5, with_label: false });
    expect(r.code).toContain("handle_diameter = 32.5; // [15:0.5:50]");
    expect(r.code).toContain("with_label = false;");
    expect(r.code).toContain("  handle_diameter = 99;");
    expect(r.changes).toEqual([
      { name: "handle_diameter", from: "28", to: "32.5" },
      { name: "with_label", from: "true", to: "false" },
    ]);
    // Everything else is untouched.
    expect(r.code.split("\n").length).toBe(CODE.split("\n").length);
  });

  it("handles strings with semicolons and quotes, and lists", () => {
    const r = rewriteParameters(CODE, { label: 'say "hi"; ok', plate: [90, 6] });
    expect(r.code).toContain('label = "say \\"hi\\"; ok"; // text with a semicolon');
    expect(r.code).toContain("plate = [90, 6];");
    expect(r.changes[0]).toEqual({ name: "label", from: '"A;B"', to: '"say \\"hi\\"; ok"' });
  });

  it("fits the slider comment when it does not reach the new value", () => {
    // 2.5 lies between the 0.2 steps from 1.6 (the benchmark's pi4-case wall).
    const code = "wall = 2; // [1.6:0.2:3]\nh = 4; // [1:10]\nd = 1.5; // [0:0.5:5]\n";
    const r = rewriteParameters(code, { wall: 2.5, h: 12, d: 2 });
    expect(r.code).toBe("wall = 2.5; // [1.6:0.1:3]\nh = 12; // [1:12]\nd = 2; // [0:0.5:5]\n");
    expect(r.ranges).toEqual([
      { name: "wall", from: "[1.6:0.2:3]", to: "[1.6:0.1:3]" },
      { name: "h", from: "[1:10]", to: "[1:12]" },
    ]);
    // A two-number range has a step of 1 in OpenSCAD: a decimal value needs a step.
    expect(fitSlider(0, undefined, 10, 2.5)).toBe("[0:0.1:10]");
    expect(fitSlider(1, 0.5, 5, 0.25)).toBe("[0.25:0.01:5]");
    expect(fitSlider(0, 0.2, 3, 0.4)).toBeUndefined();
    expect(CODE).toContain("// [15:0.5:50]");
    expect(rewriteParameters(CODE, { handle_diameter: 32.5 }).ranges).toEqual([]);
  });

  it("reports no change for equal values", () => {
    expect(rewriteParameters(CODE, { handle_diameter: 28 }).changes).toEqual([]);
  });

  it("does not touch assignments inside or after modules", () => {
    expect(() => rewriteParameters("module m() {}\nwidth = 3;\n", { width: 4 })).toThrow(
      /No top-level assignment/,
    );
    expect(() => rewriteParameters("a = 1;\na = 2;\n", { a: 3 })).toThrow(/assigned 2 times/);
    expect(() => rewriteParameters(CODE, { missing: 1 })).toThrow(/"missing = …;"/);
  });

  it("skips comments like OpenSCAD and finds indented assignments", () => {
    const header = "/*\n function: holds a broom\n width = 5;\n*/\n";
    const code = `${header}width = 20;\n  depth = 8; // [1:20]\n// height = 1;\nheight = 3;\nmodule m() {}\n`;
    const r = rewriteParameters(code, { width: 30, depth: 9, height: 4 });
    expect(r.code).toBe(
      `${header}width = 30;\n  depth = 9; // [1:20]\n// height = 1;\nheight = 4;\nmodule m() {}\n`,
    );
  });

  it("never writes a step of 0 and leaves reversed sliders alone", () => {
    const fitted = fitSlider(0, 1, 10, 1 / 3);
    expect(fitted).toBe("[0:0.000001:10]");
    expect(fitSlider(10, -1, 0, 5)).toBeUndefined();
    expect(fitSlider(0, 0, 10, 5.5)).toBeUndefined();
  });

  it("does not treat a name as a pattern", () => {
    expect(() => rewriteParameters("ab = 1;\n", { "a.": 2 })).toThrow(/No top-level assignment/);
  });
});

describe("parseSummary", () => {
  it("reads the bounding box and the mesh facts", () => {
    const g = parseSummary(
      '{"geometry":{"bounding_box":{"max":[0,17,20],"min":[-17,-17,0],"size":[17,34,20]},"dimensions":3,"facets":388,"simple":true,"vertices":196}}',
    );
    expect(g).toEqual({
      size: [17, 34, 20],
      min: [-17, -17, 0],
      max: [0, 17, 20],
      facets: 388,
      vertices: 196,
      closed: true,
    });
  });

  it("leaves closedness open for a single object: OpenSCAD then reports no 'simple' flag", () => {
    // Real summary of a lone `cube(10);` (OpenSCAD 2026.10): no boolean operation, no check.
    const g = parseSummary(
      '{"geometry":{"bounding_box":{"max":[10,10,10],"min":[0,0,0],"size":[10,10,10]},"convex":true,"dimensions":3,"facets":6,"triangular":false}}',
    );
    expect(g).toBeDefined();
    expect(g?.closed).toBeUndefined();
  });

  it("returns nothing without geometry", () => {
    expect(parseSummary('{"time":{}}')).toBeUndefined();
    expect(parseSummary("not json")).toBeUndefined();
    expect(parseSummary("")).toBeUndefined();
  });
});

describe("describeGeometry", () => {
  const printers = parsePrinters("a1,a1mini");
  const geo = (size: [number, number, number], minZ = 0, closed = true) => ({
    size,
    min: [0, 0, minZ] as [number, number, number],
    max: [size[0], size[1], minZ + size[2]] as [number, number, number],
    facets: 12,
    vertices: 8,
    // Like parseSummary: closed is set only when the boolean engine checked the mesh.
    ...(closed ? { closed: true } : {}),
  });

  it("reports size, bed contact and the fit per printer", () => {
    const r = describeGeometry(
      geo([200, 84, 24]),
      printers,
      "// PRINT ORIENTATION: plate on the bed.\ncube(1);",
    );
    const text = r.lines.join("\n");
    expect(text).toContain("Size: 200 × 84 × 24 mm (X × Y × Z).");
    expect(text).toContain("Mesh: closed solid, 12 facets, 8 vertices.");
    expect(text).toContain("Bed contact: the lowest point is on z = 0.");
    expect(text).toContain("- Bambu Lab A1 [a1] 256 × 256 × 256 mm: fits.");
    expect(text).toContain(
      "- Bambu Lab A1 mini [a1mini] 180 × 180 × 180 mm: DOES NOT FIT (longest footprint side 200 mm > 180 mm).",
    );
    expect(text).toContain("Print orientation (from the code): plate on the bed.");
    expect(r.data).toMatchObject({
      fits_all: false,
      closed_solid: true,
      print_orientation: "plate on the bed.",
    });
    expect(r.warnings).toEqual([]);
  });

  it("warns about floating, sunken and tiny parts; an unchecked mesh is a note, not a warning", () => {
    expect(describeGeometry(geo([10, 10, 10], 3.2), printers, "").warnings[0]).toContain(
      "starts at z = 3.2 mm",
    );
    expect(describeGeometry(geo([10, 10, 10], -2), printers, "").warnings[0]).toContain(
      "reaches 2 mm below z = 0",
    );
    const single = describeGeometry(geo([10, 10, 10], 0, false), printers, "");
    expect(single.warnings).toEqual([]);
    expect(single.lines.join("\n")).toContain(
      "Mesh: closedness not checked (the mesh was too large to read)",
    );
    expect(single.data.closed_solid).toBeNull();
    expect(describeGeometry(geo([0.5, 0.5, 0.2]), printers, "").warnings[0]).toContain("smaller than 2 mm");
    expect(describeGeometry(geo([10, 10, 10]), printers, "").lines.join("\n")).toContain(
      "Print orientation: not stated.",
    );
  });

  it("finds the orientation line however it is indented or cased", () => {
    expect(printOrientation("x = 1;\n  // print orientation:  flat on the bed  \n")).toBe("flat on the bed");
    expect(printOrientation("// orientation: none")).toBeUndefined();
  });

  it("checks the named printer only, configured or not", () => {
    expect(selectPrinters(printers, undefined).map((p) => p.id)).toEqual(["a1", "a1mini"]);
    expect(selectPrinters(printers, "A1 mini").map((p) => p.id)).toEqual(["a1mini"]);
    expect(selectPrinters(printers, "x1c")[0]?.label).toBe("Bambu Lab X1 Carbon");
    expect(selectPrinters(printers, "300x300x400")[0]?.size).toEqual([300, 300, 400]);
    expect(() => selectPrinters(printers, "nope")).toThrow(/Unknown printer/);
  });
});
