import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { locateOpenScad, windowsExtensions } from "../../src/openscad/locate.js";

describe("locateOpenScad on Windows", () => {
  it("looks only for programs that spawn without a shell", () => {
    expect(windowsExtensions("openscad")).toEqual([".com", ".exe"]);
    expect(windowsExtensions("OpenSCAD.EXE")).toEqual([""]);
    expect(windowsExtensions("openscad.com")).toEqual([""]);
    expect(windowsExtensions("openscad.cmd")).toEqual([".com", ".exe"]);
  });

  it.runIf(process.platform === "win32")("skips .cmd and .bat wrappers on PATH", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "oscad-locate-"));
    try {
      await writeFile(path.join(dir, "openscad.cmd"), "@echo off\r\n");
      await writeFile(path.join(dir, "openscad.bat"), "@echo off\r\n");
      await expect(locateOpenScad("openscad", { PATH: dir })).rejects.toThrow(/not on PATH/);
      await writeFile(path.join(dir, "openscad.exe"), "");
      expect((await locateOpenScad("openscad", { PATH: dir }))?.bin).toBe(path.join(dir, "openscad.exe"));
      await expect(locateOpenScad(path.join(dir, "openscad.cmd"))).rejects.toThrow(/not an \.exe or \.com/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
