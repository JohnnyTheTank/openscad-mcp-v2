import path from "node:path";
import { describe, expect, it } from "vitest";
import { designPaths, designSlug, inWorkspace, isInside } from "../../src/workspace/paths.js";

const config = { workspace: path.resolve("/tmp/ws") };

describe("designSlug", () => {
  it("makes a folder-safe name", () => {
    expect(designSlug("Wandhalter Besen 28mm")).toBe("wandhalter-besen-28mm");
    expect(designSlug("  Türstopper (groß)  ")).toBe("turstopper-gross");
    expect(designSlug("already-fine-1")).toBe("already-fine-1");
  });

  it("removes every way of leaving the folder", () => {
    expect(designSlug("../../etc/passwd")).toBe("etc-passwd");
    expect(designSlug("..\\..\\windows")).toBe("windows");
    expect(designSlug("/abs/path")).toBe("abs-path");
    expect(designSlug("a\u0000b")).toBe("a-b");
    expect(designSlug(".hidden")).toBe("hidden");
  });

  it("rejects names with nothing usable in them", () => {
    for (const bad of ["", "..", "///", "   ", "💥"])
      expect(() => designSlug(bad), bad).toThrow(/not usable/);
  });

  it("limits the length", () => {
    expect(designSlug("x".repeat(200))).toHaveLength(64);
  });
});

describe("workspace containment", () => {
  it("knows what is inside", () => {
    expect(isInside("/tmp/ws", "/tmp/ws/a/b")).toBe(true);
    expect(isInside("/tmp/ws", "/tmp/ws")).toBe(true);
    expect(isInside("/tmp/ws", "/tmp/ws-other")).toBe(false);
    expect(isInside("/tmp/ws", "/tmp")).toBe(false);
  });

  it("refuses paths that leave the workspace, and the workspace itself", () => {
    expect(() => inWorkspace(config, "..", "x")).toThrow(/outside/);
    expect(() => inWorkspace(config, "a", "..", "..", "x")).toThrow(/outside/);
    expect(() => inWorkspace(config, "/etc/passwd")).toThrow(/outside/);
    expect(() => inWorkspace(config)).toThrow(/outside/);
    expect(inWorkspace(config, "a", "b.scad")).toBe(path.resolve("/tmp/ws/a/b.scad"));
  });

  it("puts every file of a design under its own folder", () => {
    const p = designPaths(config, "../Evil Name");
    expect(p.slug).toBe("evil-name");
    for (const file of [p.dir, p.scad, p.meta, p.versions, p.renders, p.exports]) {
      expect(isInside(path.resolve("/tmp/ws/evil-name"), file)).toBe(true);
    }
    expect(p.scad).toBe(path.resolve("/tmp/ws/evil-name/evil-name.scad"));
  });
});
