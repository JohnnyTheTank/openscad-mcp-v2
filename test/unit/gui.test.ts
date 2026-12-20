import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type GuiSystem,
  iniAutoReload,
  iniEnableAutoReload,
  iniRecentFiles,
  markOpened,
  openInGui,
  plistRecentFiles,
  qtIniList,
  readAutoReload,
  readRecentFiles,
  runningPids,
} from "../../src/openscad/gui.js";

const APP = "/Applications/OpenSCAD.app";
const location = {
  bin: `${APP}/Contents/MacOS/OpenSCAD`,
  appBundle: APP,
  source: "default location" as const,
};
const FILE = "/ws/part/part.scad";
const STATE = "/ws/.openscad-mcp/gui.json";

/** A scripted macOS: OpenSCAD starts when `open` is called, and settings live in a map. */
function fakeMac(init: { running?: boolean; autoReload?: boolean; recent?: string[] } = {}) {
  const calls: string[][] = [];
  const files = new Map<string, string>();
  let running = init.running ?? false;
  let autoReload = init.autoReload;
  const sys: GuiSystem = {
    platform: "darwin",
    home: "/Users/me",
    async run(command, args) {
      calls.push([command, ...args]);
      if (command === "pgrep") return running ? { code: 0, stdout: "4242\n" } : { code: 1, stdout: "" };
      if (command === "defaults" && args[0] === "read") {
        return autoReload === undefined
          ? { code: 1, stdout: "" }
          : { code: 0, stdout: autoReload ? "1\n" : "0\n" };
      }
      if (command === "defaults" && args[0] === "export") {
        const list = (init.recent ?? []).map((f) => `\t\t<string>${f.replace(/&/g, "&amp;")}</string>`);
        return {
          code: 0,
          stdout: plist(
            list.length ? `\t<key>recentFileList</key>\n\t<array>\n${list.join("\n")}\n\t</array>\n` : "",
          ),
        };
      }
      if (command === "defaults" && args[0] === "write") {
        autoReload = true;
        return { code: 0, stdout: "" };
      }
      if (command === "open") {
        running = true;
        return { code: 0, stdout: "" };
      }
      return { code: 127, stdout: "" };
    },
    spawnDetached: async () => undefined,
    isAlive: () => running,
    readText: async (f) => files.get(f),
    writeText: async (f, t) => void files.set(f, t),
  };
  const opens = () => calls.filter((c) => c[0] === "open").map((c) => c.slice(1));
  return {
    sys,
    calls,
    opens,
    files,
    quit: () => {
      running = false;
    },
  };
}

/** The shape of `defaults export org.openscad.OpenSCAD -`, checked with OpenSCAD 2026.10.11. */
const plist = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n\t<key>design.autoReload</key>\n\t<true/>\n${body}\t<key>view.showAxes</key>\n\t<true/>\n</dict>\n</plist>\n`;

const open = (sys: GuiSystem, extra: Partial<Parameters<typeof openInGui>[0]> = {}) =>
  openInGui({ location, file: FILE, stateFile: STATE, managePrefs: true, system: sys, ...extra });

describe("openInGui on macOS", () => {
  it("cold start: switches automatic reload on and passes the file with --args", async () => {
    const mac = fakeMac();
    const r = await open(mac.sys);
    expect(r).toMatchObject({
      status: "opened",
      started_openscad: true,
      auto_reload: "on",
      enabled_auto_reload: true,
    });
    expect(r.hint).toBeUndefined();
    expect(mac.calls).toContainEqual([
      "defaults",
      "write",
      "org.openscad.OpenSCAD",
      "design.autoReload",
      "-bool",
      "true",
    ]);
    // Without --args a cold start shows the welcome dialog and drops the file.
    expect(mac.opens()).toEqual([["-a", APP, "--args", FILE]]);
    expect(JSON.parse(mac.files.get(STATE)!).opened[FILE].pid).toBe(4242);
  });

  it("running OpenSCAD: opens the file as a document and leaves the settings alone", async () => {
    const mac = fakeMac({ running: true, autoReload: false });
    const r = await open(mac.sys);
    expect(r).toMatchObject({
      status: "opened",
      started_openscad: false,
      auto_reload: "off",
      enabled_auto_reload: false,
    });
    expect(r.hint).toContain("Design → Automatic Reload and Preview");
    expect(mac.opens()).toEqual([["-a", APP, FILE]]);
    expect(mac.calls.some((c) => c[0] === "defaults" && c[1] === "write")).toBe(false);
  });

  it("does not open the same file twice; it brings OpenSCAD to the front", async () => {
    const mac = fakeMac({ autoReload: true });
    await open(mac.sys);
    const again = await open(mac.sys);
    expect(again.status).toBe("already_open");
    expect(mac.opens()).toEqual([
      ["-a", APP, "--args", FILE],
      ["-a", APP],
    ]);
    const other = await open(mac.sys, { file: "/ws/other/other.scad" });
    expect(other).toMatchObject({ status: "opened", started_openscad: false });
    expect(mac.opens().at(-1)).toEqual(["-a", APP, "/ws/other/other.scad"]);
  });

  it("opens again on request, and after OpenSCAD was quit", async () => {
    const mac = fakeMac({ autoReload: true });
    await open(mac.sys);
    expect((await open(mac.sys, { reopen: true })).status).toBe("opened");
    mac.quit();
    const afterQuit = await open(mac.sys);
    expect(afterQuit).toMatchObject({ status: "opened", started_openscad: true });
    expect(mac.opens().at(-1)).toEqual(["-a", APP, "--args", FILE]);
  });

  it("leaves the setting alone when it may not manage it", async () => {
    const mac = fakeMac();
    const r = await open(mac.sys, { managePrefs: false });
    expect(r).toMatchObject({ status: "opened", auto_reload: "off", enabled_auto_reload: false });
    expect(r.hint).toContain("Automatic reload is off");
  });

  it("reads the setting", async () => {
    expect(await readAutoReload(fakeMac().sys)).toBe("off");
    expect(await readAutoReload(fakeMac({ autoReload: true }).sys)).toBe("on");
    expect(await readAutoReload(fakeMac({ autoReload: false }).sys)).toBe("off");
  });
});

describe("runningPids", () => {
  it("does not take the server's own command-line renders for an OpenSCAD window", async () => {
    const sys = {
      platform: "darwin",
      async run(command: string) {
        if (command === "pgrep") return { code: 0, stdout: "101\n202\n" };
        if (command === "ps") {
          return {
            code: 0,
            stdout: `  101 ${location.bin} -o /ws/p/renders/iso.png --render=true p.scad\n  202 ${location.bin}\n`,
          };
        }
        return { code: 1, stdout: "" };
      },
    } as unknown as GuiSystem;
    expect(await runningPids(sys, location)).toEqual([202]);
  });
});

describe("openInGui elsewhere", () => {
  function fakeLinux() {
    const spawned: string[][] = [];
    const files = new Map<string, string>();
    const alive = new Set<number>();
    let next = 100;
    const sys: GuiSystem = {
      platform: "linux",
      home: "/home/me",
      run: async () => ({ code: 1, stdout: "" }),
      spawnDetached: async (command, args) => {
        spawned.push([command, ...args]);
        alive.add(++next);
        return next;
      },
      isAlive: (pid) => alive.has(pid),
      readText: async (f) => files.get(f),
      writeText: async (f, t) => void files.set(f, t),
    };
    return { sys, spawned, files, alive };
  }
  const linuxLocation = { bin: "/usr/bin/openscad", source: "PATH" as const };

  it("starts one OpenSCAD per file and writes the setting into OpenSCAD.conf", async () => {
    const linux = fakeLinux();
    const first = await openInGui({
      location: linuxLocation,
      file: FILE,
      stateFile: STATE,
      managePrefs: true,
      system: linux.sys,
    });
    expect(first).toMatchObject({
      status: "opened",
      started_openscad: true,
      auto_reload: "on",
      enabled_auto_reload: true,
    });
    expect(linux.spawned).toEqual([["/usr/bin/openscad", FILE]]);
    expect(linux.files.get(path.join("/home/me", ".config", "OpenSCAD", "OpenSCAD.conf"))).toBe(
      "[design]\nautoReload=true\n",
    );

    const again = await openInGui({
      location: linuxLocation,
      file: FILE,
      stateFile: STATE,
      managePrefs: true,
      system: linux.sys,
    });
    expect(again.status).toBe("already_open");
    expect(linux.spawned).toHaveLength(1);

    // The window was closed: its process is gone, so the file is opened again.
    linux.alive.clear();
    const reopened = await openInGui({
      location: linuxLocation,
      file: FILE,
      stateFile: STATE,
      managePrefs: true,
      system: linux.sys,
    });
    expect(reopened.status).toBe("opened");
    expect(linux.spawned).toHaveLength(2);
  });

  it("starts the .exe on Windows and asks the user to check the setting", async () => {
    const linux = fakeLinux();
    const sys = { ...linux.sys, platform: "win32" as const };
    const r = await openInGui({
      location: { bin: "C:\\Program Files\\OpenSCAD\\openscad.com", source: "default location" },
      file: "C:\\ws\\part\\part.scad",
      stateFile: STATE,
      managePrefs: true,
      system: sys,
    });
    expect(r).toMatchObject({ status: "opened", auto_reload: "unknown" });
    expect(r.hint).toContain("Make sure");
    expect(linux.spawned[0]?.[0]).toBe("C:\\Program Files\\OpenSCAD\\openscad.exe");
  });
});

describe("OpenSCAD.conf", () => {
  it("reads autoReload from the design section only", () => {
    expect(iniAutoReload("[design]\nautoReload=true\n")).toBe("on");
    expect(iniAutoReload("[design]\nautoReload=false\n")).toBe("off");
    expect(iniAutoReload("[view]\nautoReload=true\n")).toBe("off");
    expect(iniAutoReload("")).toBe("off");
  });

  it("switches it on without touching other settings", () => {
    expect(
      iniEnableAutoReload(
        "[3dview]\ncolorscheme=Cornfield\n\n[design]\nautoReload=false\n\n[editor]\nfontsize=12\n",
      ),
    ).toBe("[3dview]\ncolorscheme=Cornfield\n\n[design]\nautoReload=true\n\n[editor]\nfontsize=12\n");
    expect(iniEnableAutoReload("[design]\nother=1\n[view]\nx=1")).toBe(
      "[design]\nautoReload=true\nother=1\n[view]\nx=1",
    );
    expect(iniEnableAutoReload("[view]\nx=1\n")).toBe("[view]\nx=1\n\n[design]\nautoReload=true\n");
  });
});

describe("OpenSCAD's recent files", () => {
  it("reads them from the exported macOS preferences, newest first", async () => {
    const mac = fakeMac({ recent: ["/Users/me/Möbel/Griff & Knauf.scad", "/Users/me/b.scad"] });
    expect(await readRecentFiles(mac.sys)).toEqual([
      "/Users/me/Möbel/Griff & Knauf.scad",
      "/Users/me/b.scad",
    ]);
    expect(mac.calls).toContainEqual(["defaults", "export", "org.openscad.OpenSCAD", "-"]);
    expect(await readRecentFiles(fakeMac().sys)).toEqual([]);
    expect(
      plistRecentFiles("<key>recentFileList</key><array><string>/a&#228;.scad</string></array>"),
    ).toEqual(["/aä.scad"]);
  });

  it("reads Qt's list format from OpenSCAD.conf", () => {
    expect(qtIniList("/a.scad, /b.scad")).toEqual(["/a.scad", "/b.scad"]);
    expect(qtIniList('"/x/a, b.scad", /c.scad')).toEqual(["/x/a, b.scad", "/c.scad"]);
    // Qt escapes a hex digit that follows an escape, so the value stays unambiguous.
    expect(qtIniList("/home/me/M\\xf6\\x62\\x65l.scad")).toEqual(["/home/me/Möbel.scad"]);
    expect(qtIniList("@Invalid()")).toEqual([]);
    expect(qtIniList("/only.scad")).toEqual(["/only.scad"]);
    const conf =
      "[General]\nrecentFileList=/a.scad, /b.scad\n\n[design]\nautoReload=true\nrecentFileList=/nope.scad\n";
    expect(iniRecentFiles(conf)).toEqual(["/a.scad", "/b.scad"]);
    expect(iniRecentFiles("[design]\nautoReload=true\n")).toEqual([]);
  });

  it("has no list on Windows", async () => {
    const sys: GuiSystem = { ...fakeMac().sys, platform: "win32" };
    expect(await readRecentFiles(sys)).toBeUndefined();
  });

  it("a file the user opened is brought forward instead of opened a second time", async () => {
    const mac = fakeMac({ running: true, autoReload: true });
    await markOpened(mac.sys, STATE, FILE, 4242);
    const r = await open(mac.sys);
    expect(r.status).toBe("already_open");
    expect(mac.opens()).toEqual([["-a", APP]]);
  });
});
