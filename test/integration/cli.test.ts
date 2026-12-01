import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { clearInfoCache } from "../../src/openscad/info.js";
import { connect, fakeGui, type TestEnv, testEnv } from "../helpers.js";

let env: TestEnv | undefined;
afterEach(async () => {
  await env?.cleanup();
  env = undefined;
});

async function run(args: string[], overrides: Record<string, string> = {}) {
  env ??= await testEnv(overrides);
  clearInfoCache();
  const lines: string[] = [];
  const code = await runCli(args, {
    config: env.config,
    guiSystem: fakeGui().system,
    out: (t) => lines.push(t),
  });
  return { code, out: lines.join("\n") };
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

describe("other flags", () => {
  it("prints the version and the help, and starts the server without a flag", async () => {
    expect(await run(["--version"])).toEqual({ code: 0, out: env!.config.version });
    const help = await run(["--help"]);
    expect(help.code).toBe(0);
    expect(help.out).toContain("openscad-mcp-v2 --check");
    expect((await run([])).code).toBeUndefined();
  });
});
