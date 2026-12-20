import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Connected, connect, type TestEnv, testEnv } from "../helpers.js";

let env: TestEnv;
let mcp: Connected;

const CODE = `// Bracket
// Width (mm)
width = 40; // [10:1:200]
// Label text
label = "A";
height = 10;

// PRINT ORIENTATION: flat side on the bed.
module body() { cube([width, 20, height]); }
body();
`;

beforeEach(async () => {
  env = await testEnv();
  mcp = await connect(env.config);
  await mcp.call("create_design", { name: "part", code: CODE, description: "A bracket", preview: false });
});
afterEach(async () => {
  await mcp.close();
  await env.cleanup();
});

describe("versions", () => {
  it("lists what happened to a design, newest first", async () => {
    await mcp.call("update_design", {
      name: "part",
      edits: [{ old_string: "height = 10;", new_string: "height = 12;" }],
      note: "taller",
      preview: false,
    });
    await writeFile(path.join(env.config.workspace, "part", "part.scad"), `${CODE}// typed by hand\n`);
    const r = await mcp.call("list_versions", { name: "part" });
    expect(r.text).toContain('Design "part": 3 versions.');
    const lines = r.text.split("\n").slice(1);
    expect(lines[0]).toMatch(
      /^- v3 \(current\) .* external-edit, 11 lines — Changed outside the MCP server \(height: 12 → 10; 1 other changed line\)$/,
    );
    expect(lines[1]).toMatch(/^- v2 .* update, 10 lines — taller$/);
    expect(lines[2]).toMatch(/^- v1 .* create, 10 lines — A bracket$/);
    expect((r.data!.versions as { version: number }[]).map((v) => v.version)).toEqual([3, 2, 1]);
  });

  it("restores an old version as a new one and keeps everything in between", async () => {
    await mcp.call("update_design", { name: "part", code: "sphere(5);", preview: false });
    const r = await mcp.call("restore_version", { name: "part", version: 1 });
    expect(r.text).toContain(
      'Restored version 1 of "part" as version 3. Version 2 and the ones before it stay available.',
    );
    expect(r.text).toContain("OpenSCAD: OK");
    expect(r.images).toHaveLength(1);
    expect((await mcp.call("get_design", { name: "part" })).data?.code).toBe(CODE);
    expect((await mcp.call("get_design", { name: "part", version: 2 })).data?.code).toBe("sphere(5);");
    expect((await mcp.call("list_versions", { name: "part" })).text).toContain("restore of v1");
    expect(
      (await readdir(path.join(env.config.workspace, "part", "versions"))).filter((f) => f.endsWith(".scad")),
    ).toHaveLength(3);
  });

  it("never overwrites a version: a design created again continues after the versions left behind", async () => {
    const dir = path.join(env.config.workspace, "part");
    await rm(path.join(dir, "part.scad"));
    await rm(path.join(dir, "design.json"));
    const r = await mcp.call("create_design", { name: "part", code: "sphere(5);", preview: false });
    expect(r.isError).toBe(false);
    expect(r.data?.version).toBe(2);
    expect(await readFile(path.join(dir, "versions", "0001.scad"), "utf8")).toBe(CODE);
    expect(await readFile(path.join(dir, "versions", "0002.scad"), "utf8")).toBe("sphere(5);");
    // A version file without its .json (a crash between the two writes) is skipped, not overwritten.
    await writeFile(path.join(dir, "versions", "0003.scad"), "orphan");
    const u = await mcp.call("update_design", { name: "part", code: "sphere(6);", preview: false });
    expect(u.data?.version).toBe(4);
    expect(await readFile(path.join(dir, "versions", "0003.scad"), "utf8")).toBe("orphan");
  });

  it("explains a version that does not exist, and a restore that changes nothing", async () => {
    const missing = await mcp.call("restore_version", { name: "part", version: 7 });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("has no version 7. Versions: 1–1.");
    const same = await mcp.call("restore_version", { name: "part", version: 1 });
    expect(same.isError).toBe(true);
    expect(same.text).toContain("already has exactly this code");
  });
});

describe("set_parameters", () => {
  it("lists the parameters when called without values, and get_design shows them too", async () => {
    const r = await mcp.call("set_parameters", { name: "part" });
    expect(r.text).toContain("- width = 40 (number, 10 … 200)");
    expect(r.text).toContain('- label = "A" (string)');
    expect((r.data!.parameters as { name: string }[]).map((p) => p.name)).toEqual([
      "width",
      "label",
      "height",
    ]);
    expect((await mcp.call("get_design", { name: "part" })).text).toContain(
      "Parameters (set_parameters changes them):\n- width = 40",
    );
  });

  it("changes the values in the file as a new version, leaving the rest alone", async () => {
    const r = await mcp.call("set_parameters", {
      name: "part",
      params: { width: 55, label: "B" },
      preview: false,
    });
    expect(r.text).toContain('Saved "part" as version 2: width: 40 → 55, label: "A" → "B".');
    expect(r.data).toMatchObject({
      version: 2,
      ok: true,
      changes: [
        { name: "width", from: "40", to: "55" },
        { name: "label", from: '"A"', to: '"B"' },
      ],
    });
    const code = await readFile(path.join(env.config.workspace, "part", "part.scad"), "utf8");
    expect(code).toBe(CODE.replace("width = 40;", "width = 55;").replace('label = "A";', 'label = "B";'));
    expect((await mcp.call("list_versions", { name: "part" })).text).toContain(
      "set-parameters, 10 lines — width: 40 → 55",
    );
  });

  it("widens the slider comment when it does not reach the new value", async () => {
    const r = await mcp.call("set_parameters", { name: "part", params: { width: 250.5 }, preview: false });
    expect(r.text).toContain(
      "Note: the slider of width did not reach the new value, so its range comment changed from [10:1:200] to [10:0.1:250.5].",
    );
    expect(r.data).toMatchObject({ ranges: [{ name: "width", from: "[10:1:200]", to: "[10:0.1:250.5]" }] });
    const code = await readFile(path.join(env.config.workspace, "part", "part.scad"), "utf8");
    expect(code).toContain("width = 250.5; // [10:0.1:250.5]");
  });

  it("keeps a change that landed while it read the parameters (two sliders moved at once)", async () => {
    const [a, b] = await Promise.all([
      mcp.call("set_parameters", { name: "part", params: { width: 55 }, preview: false }),
      mcp.call("set_parameters", { name: "part", params: { label: "B" }, preview: false }),
    ]);
    expect([a.isError, b.isError]).toEqual([false, false]);
    const code = await readFile(path.join(env.config.workspace, "part", "part.scad"), "utf8");
    expect(code).toBe(CODE.replace("width = 40;", "width = 55;").replace('label = "A";', 'label = "B";'));
    expect((await mcp.call("get_design", { name: "part" })).data?.version).toBe(3);
  });

  it("reports a syntax error instead of saying the parameter does not exist", async () => {
    await writeFile(path.join(env.config.workspace, "part", "part.scad"), `${CODE}// FAKE:syntax\n`);
    const r = await mcp.call("set_parameters", { name: "part", params: { width: 50 } });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('OpenSCAD could not read the parameters of "part"');
    expect(r.text).toContain("Parser error");
    expect(r.text).not.toContain("is not a parameter");
  });

  it("refuses unknown parameters, wrong types and unchanged values", async () => {
    const unknown = await mcp.call("set_parameters", { name: "part", params: { depth: 5 } });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('"depth" is not a parameter of "part"');
    expect(unknown.text).toContain("- width = 40");
    const wrong = await mcp.call("set_parameters", { name: "part", params: { width: "wide" } });
    expect(wrong.text).toContain('Parameter "width" is a number, but the new value is a string.');
    const same = await mcp.call("set_parameters", { name: "part", params: { width: 40 } });
    expect(same.text).toContain("already have these values");
    expect((await mcp.call("get_design", { name: "part" })).data?.version).toBe(1);
  });
});

describe("analyze_design", () => {
  it("measures the model and checks every configured printer", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: `${CODE}// FAKE:size=200,84,24\n`,
      preview: false,
    });
    const r = await mcp.call("analyze_design", { name: "part" });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Size: 200 × 84 × 24 mm (X × Y × Z).");
    expect(r.text).toContain("Bambu Lab A1 [a1] 256 × 256 × 256 mm: fits.");
    expect(r.text).toContain("Bambu Lab A1 mini [a1mini] 180 × 180 × 180 mm: DOES NOT FIT");
    expect(r.text).toContain("Print orientation (from the code): flat side on the bed.");
    expect(r.data).toMatchObject({ size_mm: [200, 84, 24], fits_all: false, closed_solid: true, ok: true });

    // A full render into a temporary file; nothing is left in the design's folder.
    const call = (await env.calls()).at(-1)!;
    // A binary STL, which the server reads for the overhangs.
    expect(call.args.slice(2, 4)).toEqual(["--export-format", "binstl"]);
    expect(call.args).toContain("--summary-file");
    expect(r.text).toContain(
      "Overhangs (faces more than 45° from vertical that point down and are not on the bed): none.",
    );
    expect(r.data).toMatchObject({ overhangs: { region_count: 0, total_area_mm2: 0 } });
    expect(await readdir(path.join(env.config.workspace, "part"))).not.toContain("exports");
  });

  it("checks one named printer and analyzes a variant", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: `${CODE}// FAKE:size=200,84,24\n`,
      preview: false,
    });
    const r = await mcp.call("analyze_design", {
      name: "part",
      printer: "300x300x300",
      params: { width: 250 },
    });
    expect(r.text).toContain("300 × 300 × 300 mm [300x300x300] 300 × 300 × 300 mm: fits.");
    expect(r.text).not.toContain("A1 mini");
    expect(r.text).toContain("Analyzed with parameter overrides: width.");
    expect((await env.calls()).at(-1)!.args.join(" ")).toContain("-D width=250");
    const bad = await mcp.call("analyze_design", { name: "part", printer: "nope" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('Unknown printer "nope"');
  });

  it("warns about a floating part and an open mesh, checked on the mesh itself", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: `${CODE}// FAKE:minz=3\n// FAKE:open\n// FAKE:nonmanifold\n`,
      preview: false,
    });
    const r = await mcp.call("analyze_design", { name: "part" });
    // OpenSCAD's summary has no "simple" flag here; the mesh says it is open.
    expect(r.text).toContain("Mesh: OPEN mesh");
    expect(r.text).toContain("The mesh is NOT a closed solid: 4 edges belong to one face only");
    expect(r.text).toContain("The part starts at z = 3 mm, above the bed.");
    expect(r.data).toMatchObject({
      closed_solid: false,
      open_edges: 4,
      geometry_warnings: [
        expect.stringContaining("NOT a closed solid"),
        expect.stringContaining("above the bed"),
      ],
    });
  });

  it("checks a single object without boolean operations as a closed solid", async () => {
    await mcp.call("update_design", { name: "part", code: `${CODE}// FAKE:nonmanifold\n`, preview: false });
    const r = await mcp.call("analyze_design", { name: "part" });
    expect(r.text).toContain("Mesh: closed solid, volume 6000 mm³");
    expect(r.data).toMatchObject({ closed_solid: true, volume_mm3: 6000, bodies: 1 });
  });

  it("warns about solids that touch along an edge only, also in a 3MF export", async () => {
    await mcp.call("update_design", { name: "part", code: `${CODE}// FAKE:edgecontact\n`, preview: false });
    const r = await mcp.call("export_design", { name: "part" });
    expect(r.text).toContain("1 edge is shared by 4 or more faces, at X 10, Y 10, Z 0 … 10");
    expect(r.data).toMatchObject({
      closed_solid: true,
      non_manifold_edges: 1,
      geometry_warnings: [expect.stringContaining("shared by 4 or more faces")],
    });
  });

  it("returns the errors when the model cannot be built", async () => {
    await mcp.call("update_design", { name: "part", code: "x = 1; // FAKE:empty\n", preview: false });
    const r = await mcp.call("analyze_design", { name: "part" });
    expect(r.text).toContain("Current top level object is empty.");
    expect(r.text).toContain("No geometry to analyze.");
    expect(r.data).toMatchObject({ ok: false });
  });

  it("calls a variant without volume touching, not overlapping", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: "show_overlap = false; // FAKE:size=61,61,0\n",
      preview: false,
    });
    const r = await mcp.call("analyze_design", { name: "part", params: { show_overlap: true } });
    expect(r.text).toContain(
      "Touching only: the result has no volume, 1 face where parts meet (3721 mm² of contact)",
    );
    expect(r.text).not.toContain("above the bed");
    expect(r.data).toMatchObject({ touching_only: true, overlap_volume_mm3: 0, contact_area_mm2: 3721 });
    // Without overrides a flat model is a fault: a face without thickness.
    const plain = await mcp.call("analyze_design", { name: "part" });
    expect(plain.text).not.toContain("Touching only");
    expect(plain.text).toContain("1 face without thickness");
  });

  it("decides touching by volume, not by the bounding box: faces at two heights still only touch", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: "show_overlap = false;\n// FAKE:touching2\n// FAKE:size=20,20,20\n",
      preview: false,
    });
    const r = await mcp.call("analyze_design", {
      name: "part",
      variants: [{ label: "two contact faces", params: { show_overlap: true } }],
    });
    expect(r.text).toContain(
      "Touching only: the result has no volume, 2 faces where parts meet (800 mm² of contact)",
    );
    expect(r.data!.variants).toMatchObject([{ touching_only: true, overlap_volume_mm3: 0 }]);
  });

  it("shows a real overlap next to contact faces with its volume", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: "show_overlap = false;\n// FAKE:overlapmix\n",
      preview: false,
    });
    const r = await mcp.call("analyze_design", { name: "part", params: { show_overlap: true } });
    expect(r.text).toContain(
      "Volume and contact faces: 1 body with volume, 8 mm³ in total (8 mm³ at X 0 … 2, Y 0 … 2, Z 0 … 2)",
    );
    expect(r.data).toMatchObject({ overlap_volume_mm3: 8, touching_faces: 1, contact_area_mm2: 400 });
    expect(r.data).not.toHaveProperty("touching_only");
  });

  it("reports a variant without geometry as empty: an overlap check that finds nothing", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: "show_overlap = false; // FAKE:empty\n",
      preview: false,
    });
    const r = await mcp.call("analyze_design", { name: "part", params: { show_overlap: true } });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Empty: with these parameter overrides the model has no geometry.");
    expect(r.text).toContain("OpenSCAD: OK (0 errors, 0 warnings).");
    expect(r.text).not.toContain("FAILED");
    expect(r.data).toMatchObject({ empty: true, ok: true, errors: [] });
  });
});

describe("analyze_design with variants", () => {
  it("analyzes several variants in one call, base params applying to all", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: 'part = "all"; // [all, box, lid]\nshow_overlap = false; // FAKE:size=40,20,8\n// FAKE:nopart=lid\n',
      preview: false,
    });
    const r = await mcp.call("analyze_design", {
      name: "part",
      params: { show_overlap: true },
      variants: [
        { label: "box", params: { part: "box" } },
        { label: "lid", params: { part: "lid" } },
      ],
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("2 variants, each a full render.");
    expect(r.text).toContain('Variant "box" (show_overlap = true, part = "box";');
    expect(r.text).toContain("- Size: 40 × 20 × 8 mm (X × Y × Z);");
    expect(r.text).toContain('Variant "lid" (show_overlap = true, part = "lid";');
    expect(r.text).toContain("- Empty: with these parameter overrides the model has no geometry.");
    expect(r.text).not.toContain("Fit:");
    expect(r.data).toMatchObject({
      ok: true,
      variants: [
        { label: "box", size_mm: [40, 20, 8], params: { show_overlap: true, part: "box" } },
        { label: "lid", empty: true },
      ],
    });
    const renders = (await env.calls()).filter((c) => c.args.includes("binstl"));
    expect(renders.map((c) => c.args.filter((a) => a.startsWith("part=")))).toEqual(
      expect.arrayContaining([['part="box"'], ['part="lid"']]),
    );
  });

  it("refuses more than four variants and a printer with variants", async () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ label: `v${i}`, params: { width: i + 1 } }));
    expect((await mcp.call("analyze_design", { name: "part", variants: five })).isError).toBe(true);
    const r = await mcp.call("analyze_design", {
      name: "part",
      printer: "a1",
      variants: [{ label: "a", params: { width: 1 } }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("leave it out with `variants`");
  });
});

describe("export_design", () => {
  it("writes a 3MF named after the version and reports path, size, fit and orientation", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: `${CODE}// FAKE:size=200,84,24\n`,
      preview: false,
    });
    const r = await mcp.call("export_design", { name: "part" });
    expect(r.isError).toBe(false);
    const file = path.join(env.config.workspace, "part", "exports", "part-v0002.3mf");
    expect(r.text).toContain('Exported "part" version 2 as 3MF');
    expect(r.text).toContain(file);
    expect(r.text).toContain("Size: 200 × 84 × 24 mm");
    expect(r.text).toContain("A1 mini [a1mini] 180 × 180 × 180 mm: DOES NOT FIT");
    expect(r.text).toContain("Print orientation (from the code): flat side on the bed.");
    expect(r.text).toContain("Start a print only after the user asked for it in this conversation.");
    expect(r.data).toMatchObject({
      exported: true,
      path: file,
      format: "3mf",
      version: 2,
      fits_all: false,
      size_mm: [200, 84, 24],
    });
    expect(path.isAbsolute(String(r.data?.path))).toBe(true);
    expect((await readFile(file)).subarray(0, 2).toString()).toBe("PK");

    const call = (await env.calls()).at(-1)!;
    expect(call.args.slice(0, 4)).toEqual([
      "-o",
      expect.stringContaining("part-v0002.3mf"),
      "--export-format",
      "3mf",
    ]);
    expect(call.args).toContain("export-3mf/meta-data-title=part");
    // Only the finished file is left behind.
    expect(await readdir(path.join(env.config.workspace, "part", "exports"))).toEqual(["part-v0002.3mf"]);
  });

  it("exports binary STL and variants under their own name", async () => {
    const r = await mcp.call("export_design", {
      name: "part",
      format: "stl",
      params: { width: 60 },
      printer: "a1mini",
    });
    expect(r.text).toContain("as STL");
    expect(r.text).toContain("Exported with parameter overrides: width.");
    expect(String(r.data?.path)).toMatch(/part-v0001-[0-9a-f]{6}\.stl$/);
    const call = (await env.calls()).at(-1)!;
    expect(call.args.slice(2, 4)).toEqual(["--export-format", "binstl"]);
    expect(call.args.join(" ")).toContain("-D width=60");
    expect(r.text).not.toContain("[a1] 256");
    // The design itself is unchanged.
    expect((await mcp.call("get_design", { name: "part" })).data).toMatchObject({ version: 1, code: CODE });
  });

  it.each(["3mf", "stl"] as const)(
    "never replaces an existing %s export with a different model",
    async (format) => {
      await mcp.call("update_design", {
        name: "part",
        code: `${CODE}// FAKE:widthfrom=width\n`,
        preview: false,
      });
      const exports = path.join(env.config.workspace, "part", "exports");
      const wide = { name: "part", format, file_name: "wide", params: { width: 60 } };
      const first = await mcp.call("export_design", wide);
      expect(first.isError).toBe(false);
      const file = String(first.data?.path);
      expect(file).toMatch(new RegExp(`part-v0002-wide\\.${format}$`));
      const before = await readFile(file);

      // The same model again: the file stays (3MF bytes would differ by their creation time).
      const again = await mcp.call("export_design", wide);
      expect(again.isError).toBe(false);
      expect(again.data).toMatchObject({ exported: true, path: file, size_mm: [60, 20, 30] });

      // Another model under the same name: refused, and the earlier export is untouched.
      const other = await mcp.call("export_design", { ...wide, params: { width: 80 } });
      expect(other.isError).toBe(true);
      expect(other.text).toContain(`${file} already exists with a different model`);
      expect(other.text).toContain("`file_name`");
      expect((await readFile(file)).equals(before)).toBe(true);
      expect(await readdir(exports)).toEqual([path.basename(file)]);

      const renamed = await mcp.call("export_design", { ...wide, params: { width: 80 }, file_name: "wider" });
      expect(renamed.data).toMatchObject({ exported: true, size_mm: [80, 20, 30] });
    },
  );

  it("includes changes typed in OpenSCAD's editor", async () => {
    await writeFile(path.join(env.config.workspace, "part", "part.scad"), `${CODE}// by hand\n`);
    const r = await mcp.call("export_design", { name: "part" });
    expect(r.text).toContain("kept as version 2");
    expect(String(r.data?.path)).toContain("part-v0002.3mf");
  });

  describe("one file per part", () => {
    const PARTS = `// Box and lid
width = 40;
// all: both side by side; box or lid: that part alone
part = "all"; // [all, box, lid]

// PRINT ORIENTATION: open side up.
cube([width, 20, 10]);
`;

    it("renders the plate and every part value into its own file", async () => {
      await mcp.call("update_design", { name: "part", code: PARTS, preview: false });
      const r = await mcp.call("export_design", { name: "part", parts: true, params: { width: 50 } });
      expect(r.isError).toBe(false);
      const dir = path.join(env.config.workspace, "part", "exports");
      expect(r.text).toContain('Exported 3 of 3 parts of "part" version 2 as 3MF, one file per part:');
      expect(r.text).toContain("Exported with parameter overrides: width.");
      expect(r.text).toMatch(/Part "all": .*part-v0002-[0-9a-f]{6}-all\.3mf \(/);
      expect(r.text).toMatch(/Part "box": .*part-v0002-[0-9a-f]{6}-box\.3mf \(/);
      expect(r.text).toMatch(/Part "lid": .*part-v0002-[0-9a-f]{6}-lid\.3mf \(/);
      expect(r.text).toContain("  Size: 10 × 20 × 30 mm");
      expect((await readdir(dir)).sort()).toEqual([
        expect.stringMatching(/-all\.3mf$/),
        expect.stringMatching(/-box\.3mf$/),
        expect.stringMatching(/-lid\.3mf$/),
      ]);
      const parts = r.data!.parts as { part: string; exported: boolean; path: string }[];
      expect(parts.map((p) => [p.part, p.exported])).toEqual([
        ["all", true],
        ["box", true],
        ["lid", true],
      ]);
      // The parts render in parallel, so the calls arrive in either order.
      const exports = (await env.calls())
        .filter((c) => c.args.includes("--summary-file"))
        .map((c) => c.args.join(" "))
        .sort();
      expect(exports).toEqual([
        expect.stringContaining('meta-data-title=part all -D width=50 -D part="all"'),
        expect.stringContaining('meta-data-title=part box -D width=50 -D part="box"'),
        expect.stringContaining('meta-data-title=part lid -D width=50 -D part="lid"'),
      ]);
    });

    it("exports the values a list names, asm_ parts in their position of use, never ref_ objects", async () => {
      const ASM = PARTS.replace("[all, box, lid]", "[all, box, lid, asm_lid, ref_jar]").replace(
        "cube(",
        "// FAKE:minz=12\ncube(",
      );
      await mcp.call("update_design", { name: "part", code: ASM, preview: false });
      const r = await mcp.call("export_design", { name: "part", parts: ["lid", "asm_lid"] });
      expect(r.text).toContain('Exported 2 of 2 parts of "part" version 2');
      expect(r.text).toMatch(/Part "asm_lid": .*part-v0002-asm-lid\.3mf/);
      expect(r.text).toContain(
        "  Position of use: an asm_ value draws the part where it sits when assembled",
      );
      // The plain part is still checked against the bed, the asm_ part is not.
      expect(r.text.match(/above the bed/g)).toHaveLength(1);
      expect((r.data!.parts as { position_of_use?: boolean }[]).map((p) => p.position_of_use)).toEqual([
        undefined,
        true,
      ]);
      const ref = await mcp.call("export_design", { name: "part", parts: ["lid", "ref_jar"] });
      expect(ref.isError).toBe(true);
      expect(ref.text).toContain("is never exported");
      const single = await mcp.call("export_design", { name: "part", params: { part: "ref_jar" } });
      expect(single.isError).toBe(true);
      const all = await mcp.call("export_design", { name: "part", parts: true });
      expect((all.data!.parts as { part: string }[]).map((p) => p.part)).toEqual([
        "all",
        "box",
        "lid",
        "asm_lid",
      ]);
    });

    it("names a single export after its part, and after `file_name` instead of the hash", async () => {
      await mcp.call("update_design", { name: "part", code: PARTS, preview: false });
      const lid = await mcp.call("export_design", { name: "part", params: { part: "lid" } });
      expect(String(lid.data?.path)).toMatch(/part-v0002-lid\.3mf$/);
      const tall = await mcp.call("export_design", {
        name: "part",
        params: { part: "lid", width: 80 },
        file_name: "Extra Wide",
      });
      expect(String(tall.data?.path)).toMatch(/part-v0002-extra-wide-lid\.3mf$/);
    });

    it("names a part the code does not draw", async () => {
      await mcp.call("update_design", { name: "part", code: `${PARTS}// FAKE:nopart=lid\n`, preview: false });
      const r = await mcp.call("export_design", { name: "part", parts: true });
      expect(r.text).toContain('Exported 2 of 3 parts of "part" version 2');
      expect(r.text).toContain('Part "lid": not exported, the model is empty with part = "lid".');
      expect(r.data).toMatchObject({ exported: false });
    });

    it("explains the `part` parameter when the design has none", async () => {
      const r = await mcp.call("export_design", { name: "part", parts: true });
      expect(r.isError).toBe(true);
      expect(r.text).toContain('`part = "all"; // [all, box, lid, asm_box, asm_lid]`');
    });

    it("leaves `part` to the export", async () => {
      await mcp.call("update_design", { name: "part", code: PARTS, preview: false });
      const r = await mcp.call("export_design", { name: "part", parts: true, params: { part: "box" } });
      expect(r.isError).toBe(true);
      expect(r.text).toContain("leave `part` out of `params`");
    });
  });

  it("writes no file when the model has errors", async () => {
    await mcp.call("update_design", {
      name: "part",
      code: "wall = 0.5;\n\nassert(wall >= 1.2); // FAKE:assert\n",
      preview: false,
    });
    const r = await mcp.call("export_design", { name: "part" });
    expect(r.text).toContain('Not exported: "part" version 2 could not be built.');
    expect(r.text).toContain('"wall too thin"');
    expect(r.data).toMatchObject({ exported: false, ok: false });
    expect(await readdir(path.join(env.config.workspace, "part", "exports"))).toEqual([]);
  });
});
