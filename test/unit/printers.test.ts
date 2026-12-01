import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { checkFit, parsePrinter, parsePrinters } from "../../src/printers.js";

describe("printer profiles", () => {
  it("knows the built-in printers, however the id is written", () => {
    expect(parsePrinter("a1").size).toEqual([256, 256, 256]);
    expect(parsePrinter("A1 mini").size).toEqual([180, 180, 180]);
    expect(parsePrinter("a1-mini").id).toBe("a1mini");
  });

  it("takes custom build volumes", () => {
    expect(parsePrinter("voron:350x350x340")).toEqual({ id: "voron", label: "voron", size: [350, 350, 340] });
    expect(parsePrinter("My Big One = 400x400x450").id).toBe("mybigone");
    expect(parsePrinter("220x220x250")).toMatchObject({ id: "220x220x250", size: [220, 220, 250] });
  });

  it("rejects what it cannot read", () => {
    expect(() => parsePrinter("nope")).toThrow(/Unknown printer "nope"/);
    expect(() => parsePrinter("x:0x10x10")).toThrow(/between 0 and 10000/);
  });

  it("reads a list in order, without duplicates", () => {
    expect(parsePrinters("a1, a1mini,a1,").map((p) => p.id)).toEqual(["a1", "a1mini"]);
    expect(parsePrinters(undefined)).toEqual([]);
  });

  it("falls back to a generic 256 mm printer in the config", () => {
    expect(loadConfig({}).printers.map((p) => p.size)).toEqual([[256, 256, 256]]);
    expect(loadConfig({ OPENSCAD_MCP_PRINTERS: "a1mini" }).printers[0]?.id).toBe("a1mini");
    expect(() => loadConfig({ OPENSCAD_MCP_PRINTERS: "bogus" })).toThrow(/OPENSCAD_MCP_PRINTERS/);
  });
});

describe("checkFit", () => {
  const mini = parsePrinter("a1mini");
  const mk4 = parsePrinter("mk4"); // 250 × 210 × 220

  it("fits as modelled", () => {
    expect(checkFit([100, 50, 20], mini)).toMatchObject({ fits: true, fits_rotated: false, exceeds: [] });
    expect(checkFit([180, 180, 180], mini).fits).toBe(true);
  });

  it("fits after a quarter turn on a bed that is not square", () => {
    expect(checkFit([200, 240, 10], mk4)).toMatchObject({ fits: true, fits_rotated: true });
  });

  it("finds a diagonal position for long, narrow parts", () => {
    const r = checkFit([200, 30, 20], mini);
    expect(r.fits).toBe(false);
    expect(r.diagonal_angle).toBeGreaterThan(20);
    expect(r.diagonal_angle).toBeLessThan(70);
    // 250 mm is longer than the bed's diagonal (254 mm) allows for a part 30 mm wide.
    expect(checkFit([250, 30, 20], mini).diagonal_angle).toBeUndefined();
    expect(checkFit([200, 30, 190], mini).diagonal_angle).toBeUndefined();
  });

  it("says which side is too long", () => {
    const r = checkFit([200, 50, 190], mini);
    expect(r.fits).toBe(false);
    expect(r.exceeds).toEqual(["Z 190 mm > 180 mm", "longest footprint side 200 mm > 180 mm"]);
  });
});
