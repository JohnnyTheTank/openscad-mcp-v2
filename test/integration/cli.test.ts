import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type CliDeps, runCli } from "../../src/cli.js";
import { clearInfoCache } from "../../src/openscad/info.js";
import { installHint, oldOpenScadHint } from "../../src/openscad/install.js";
import { connect, fakeGui, type TestEnv, testEnv } from "../helpers.js";

let env: TestEnv | undefined;
afterEach(async () => {
  await env?.cleanup();
  env = undefined;
  delete process.env.FAKE_OPENSCAD_LIBS;
  delete process.env.FAKE_OPENSCAD_NO_MANIFOLD;
});

async function run(
  args: string[],
  overrides: Record<string, string> = {},
  { platform = "linux", ...deps }: Partial<CliDeps> & { platform?: NodeJS.Platform } = {},
) {
  env ??= await testEnv(overrides);
  clearInfoCache();
  const lines: string[] = [];
  const code = await runCli(args, {
    config: env.config,
    guiSystem: fakeGui(platform).system,
    out: (t) => lines.push(t),
    ...deps,
  });
  return { code, out: lines.join("\n") };
}

/** An empty library folder the fake OpenSCAD reports as its user library path. */
async function libraryDir() {
  env ??= await testEnv();
  const lib = path.join(env.dir, "libraries");
  await mkdir(lib, { recursive: true });
  process.env.FAKE_OPENSCAD_LIBS = lib;
  return lib;
}

/** A git that "clones" by writing BOSL2's entry file; records its arguments. */
function fakeGit(code = 0) {
  const calls: string[][] = [];
  const git: CliDeps["git"] = async (args) => {
    calls.push(args);
    if (code === 0) {
      const target = args.at(-1)!;
      await mkdir(target, { recursive: true });
      await writeFile(path.join(target, "std.scad"), "// BOSL2\n");
    }
    return { code, output: code ? "fatal: unable to access 'https://github.com/'" : "" };
  };
  return { git, calls };
}

describe("openscad-mcp-v2 --check", () => {
  it("prints the check_setup report and exits with 0 when the setup is complete", async () => {
    const { code, out } = await run(["--check"]);
    expect(code).toBe(0);
    expect(out).toContain("Setup is complete.");
    expect(out).toContain("OpenSCAD 2099.01.01");

    // the same text as the tool
    const mcp = await connect(env!.config);
    try {
      expect((await mcp.call("check_setup")).text).toBe(out);
    } finally {
      await mcp.close();
    }
  });

  it("exits with 1 and says what to fix when OpenSCAD is missing", async () => {
    const { code, out } = await run(["--check"], { OPENSCAD_PATH: "/nonexistent/openscad" });
    expect(code).toBe(1);
    expect(out).toContain("Setup has 1 problem(s):");
    expect(out).toContain('OPENSCAD_PATH points to "/nonexistent/openscad"');
  });
});

describe("install hints in the setup report", () => {
  it("names the snapshot download for a missing OpenSCAD on each operating system", () => {
    expect(installHint("darwin")).toContain("`brew install --cask openscad@snapshot`");
    expect(installHint("win32")).toContain("installer from https://openscad.org/downloads.html#snapshots");
    expect(installHint("linux")).toContain("AppImage from https://openscad.org/downloads.html#snapshots");
    for (const p of ["darwin", "win32", "linux"] as const) expect(installHint(p)).toContain("OPENSCAD_PATH");
  });

  it("calls an OpenSCAD without Manifold a problem and says how to replace it", async () => {
    process.env.FAKE_OPENSCAD_NO_MANIFOLD = "1";
    const { code, out } = await run(["--check"]);
    expect(code).toBe(1);
    expect(out).toContain("Setup has 1 problem(s):");
    expect(out).toContain("OpenSCAD 2099.01.01 has no Manifold backend");
    expect(out).toContain("Then point OPENSCAD_PATH at the snapshot.");
    expect(out).toContain("AppImage from https://openscad.org/downloads.html#snapshots");
  });

  it("on macOS names the brew command and an old OpenSCAD.app that is in the way", () => {
    const hint = oldOpenScadHint(
      "darwin",
      {
        bin: "/opt/homebrew/bin/openscad",
        appBundle: "/Applications/OpenSCAD.app",
        source: "PATH",
      },
      "2021.01",
    );
    expect(hint).toContain("OpenSCAD 2021.01 has no Manifold backend");
    expect(hint).toContain("`brew install --cask openscad@snapshot`");
    expect(hint).toContain("The old /Applications/OpenSCAD.app is in the way");
    expect(hint).toContain("`brew uninstall --cask openscad`");

    const other = oldOpenScadHint(
      "linux",
      { bin: "/usr/bin/openscad", source: "default location" },
      "2021.01",
    );
    expect(other).toContain("If /usr/bin/openscad stays installed, set OPENSCAD_PATH");
  });

  it("mentions a missing BOSL2 as optional, with the library folder, and stays ok", async () => {
    const lib = await libraryDir();
    const { code, out } = await run(["--check"]);
    expect(code).toBe(0);
    expect(out).toContain("Setup is complete.");
    expect(out).toContain(
      `Optional: BOSL2 is not installed (optional; designs use it for rounded edges, screw holes and threads). Install it with \`npx -y openscad-mcp-v2 --install-bosl2\`, or: git clone --depth 1 https://github.com/BelfrySCAD/BOSL2.git "${path.join(lib, "BOSL2")}".`,
    );

    await mkdir(path.join(lib, "BOSL2"));
    await writeFile(path.join(lib, "BOSL2", "std.scad"), "");
    const again = await run(["--check"]);
    expect(again.out).not.toContain("BOSL2 is not installed");
    expect(again.out).toContain("BOSL2 (include <BOSL2/std.scad>)");
  });
});

describe("openscad-mcp-v2 --install-bosl2", () => {
  it("clones BOSL2 into the user library folder with --yes, without a shell", async () => {
    const lib = await libraryDir();
    const { git, calls } = fakeGit();
    const confirm = async () => {
      throw new Error("must not ask with --yes");
    };
    const { code, out } = await run(["--install-bosl2", "--yes"], {}, { git, confirm });
    expect(code).toBe(0);
    expect(calls).toEqual([
      [
        "clone",
        "--depth",
        "1",
        "--quiet",
        "https://github.com/BelfrySCAD/BOSL2.git",
        path.join(lib, "BOSL2"),
      ],
    ]);
    expect(out).toContain(`BOSL2 is installed in ${path.join(lib, "BOSL2")}.`);

    // a second run finds it and writes nothing
    const second = await run(["--install-bosl2", "--yes"], {}, { git, confirm });
    expect(second).toEqual({
      code: 0,
      out: `BOSL2 is already installed in ${path.join(lib, "BOSL2")}. Nothing to do.`,
    });
    expect(calls).toHaveLength(1);
  });

  it("asks first and writes nothing without a yes", async () => {
    const lib = await libraryDir();
    const { git, calls } = fakeGit();
    const questions: string[] = [];
    const no = await run(
      ["--install-bosl2"],
      {},
      {
        git,
        confirm: async (q) => {
          questions.push(q);
          return false;
        },
      },
    );
    expect(no.code).toBe(1);
    expect(questions).toEqual(["Install it there? [y/N] "]);
    expect(no.out).toContain(`goes into ${path.join(lib, "BOSL2")}`);
    expect(no.out).toContain("Nothing installed. To install without the question, run it with --yes.");
    expect(calls).toEqual([]);
    expect(await readdir(lib)).toEqual([]);

    const yes = await run(["--install-bosl2"], {}, { git, confirm: async () => true });
    expect(yes.code).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("refuses a BOSL2 folder that is not BOSL2, and reports git failures", async () => {
    const lib = await libraryDir();
    const { git, calls } = fakeGit(128);
    const failed = await run(["--install-bosl2", "--yes"], {}, { git });
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("git clone failed (exit code 128):\nfatal: unable to access");

    const missing = await run(
      ["--install-bosl2", "--yes"],
      {},
      { git: async () => ({ output: "spawn git ENOENT" }) },
    );
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("git could not be started (spawn git ENOENT)");
    expect(missing.out).toContain("https://github.com/BelfrySCAD/BOSL2/archive/refs/heads/master.zip");

    await mkdir(path.join(lib, "BOSL2"));
    const blocked = await run(["--install-bosl2", "--yes"], {}, { git });
    expect(blocked.code).toBe(1);
    expect(blocked.out).toContain("exists but has no std.scad");
    expect(calls).toHaveLength(1);
  });

  it("needs OpenSCAD first", async () => {
    const { git, calls } = fakeGit();
    const { code, out } = await run(
      ["--install-bosl2", "--yes"],
      { OPENSCAD_PATH: "/nonexistent/openscad" },
      { git },
    );
    expect(code).toBe(1);
    expect(out).toContain("so OpenSCAD comes first");
    expect(calls).toEqual([]);
  });
});

describe("other flags", () => {
  it("prints the version and the help, and starts the server without a flag", async () => {
    expect(await run(["--version"])).toEqual({ code: 0, out: env!.config.version });
    const help = await run(["--help"]);
    expect(help.code).toBe(0);
    expect(help.out).toContain("openscad-mcp-v2 --check");
    expect(help.out).toContain("openscad-mcp-v2 --install-bosl2 [--yes]");
    expect((await run([])).code).toBeUndefined();
  });
});
