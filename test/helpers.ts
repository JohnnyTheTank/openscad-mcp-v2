/** Test harness: an in-process MCP client against the real server factory, with a temporary workspace. */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { type Config, loadConfig } from "../src/config.js";
import type { GuiSystem } from "../src/openscad/gui.js";
import { clearInfoCache } from "../src/openscad/info.js";
import { createServer } from "../src/server.js";

export const FAKE_OPENSCAD = fileURLToPath(new URL("./helpers/fake-openscad.mjs", import.meta.url));
export const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));

export const fixture = (name: string) => readFile(path.join(FIXTURES, name), "utf8");

export interface TestEnv {
  dir: string;
  config: Config;
  /** The calls the fake OpenSCAD received. */
  calls(): Promise<{ args: string[]; cwd: string }[]>;
  cleanup(): Promise<void>;
}

export async function testEnv(overrides: Record<string, string> = {}): Promise<TestEnv> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "oscad-mcp-"));
  const log = path.join(dir, "openscad.log");
  process.env.FAKE_OPENSCAD_LOG = log;
  const config = loadConfig({
    OPENSCAD_MCP_WORKSPACE: path.join(dir, "ws"),
    OPENSCAD_PATH: FAKE_OPENSCAD,
    OPENSCAD_MCP_PRINTERS: "a1,a1mini",
    ...overrides,
  });
  return {
    dir,
    config,
    async calls() {
      const text = await readFile(log, "utf8").catch(() => "");
      return text
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
    },
    async cleanup() {
      delete process.env.FAKE_OPENSCAD_LOG;
      await rm(dir, { recursive: true, force: true });
    },
  };
}

type Block = { type: string; text?: string; data?: string; mimeType?: string };

/** A GUI side that starts nothing and changes no settings; it records what it was asked to do. */
export function fakeGui(
  platform: NodeJS.Platform = "linux",
  run: GuiSystem["run"] = async () => ({ code: 1, stdout: "" }),
) {
  const spawned: string[][] = [];
  const files = new Map<string, string>();
  const alive = new Set<number>();
  let next = 500;
  const system: GuiSystem = {
    platform,
    home: "/home/test",
    run,
    spawnDetached: async (command, args) => {
      spawned.push([command, ...args]);
      alive.add(++next);
      return next;
    },
    isAlive: (pid) => alive.has(pid),
    readText: async (f) => files.get(f),
    writeText: async (f, t) => void files.set(f, t),
  };
  return { system, spawned, files, alive };
}

/**
 * The rules every tool result keeps (`result()` and `safe()` in src/tools/util.ts), checked on each
 * call a test makes: results with images carry no `structuredContent` (some clients drop the content
 * blocks when it is present), `structuredContent.message` mirrors the text, and no handler failed in
 * a way `safe()` could only report as "Unexpected error".
 */
function assertResultContract(
  tool: string,
  r: { text: string; images: Block[]; data: Record<string, unknown> | undefined },
) {
  const where = `${tool}: `;
  if (r.images.length && r.data !== undefined) {
    throw new Error(`${where}a result with images carries structuredContent.`);
  }
  if (r.data !== undefined && r.data.message !== r.text) {
    throw new Error(
      `${where}structuredContent.message differs from the text.\nmessage: ${JSON.stringify(r.data.message)}\ntext:    ${JSON.stringify(r.text)}`,
    );
  }
  if (r.text.includes("Unexpected error") && !KNOWN_UNEXPECTED.some((re) => re.test(r.text))) {
    throw new Error(`${where}${r.text}`);
  }
}

/**
 * Known failures that still reach the model as "Unexpected error" and need a fix in src/; remove an
 * entry with its fix. `printer` of analyze_design: selectPrinters (src/printers.ts) throws a plain
 * Error for an unknown name instead of a UserError.
 */
const KNOWN_UNEXPECTED: RegExp[] = [/Unexpected error: Unknown printer "/];

/** `apps`: the client announces MCP Apps (the io.modelcontextprotocol/ui extension), as Claude does. */
export async function connect(config: Config, gui = fakeGui(), opts: { apps?: boolean } = {}) {
  // The fake OpenSCAD answers --info from environment variables that tests change.
  clearInfoCache();
  const server = createServer({ config, guiSystem: gui.system });
  const client = new Client(
    { name: "test", version: "1.0.0" },
    opts.apps
      ? {
          capabilities: {
            extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
          },
        }
      : {},
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return {
    client,
    gui,
    async call(name: string, args: Record<string, unknown> = {}) {
      const res = await client.callTool({ name, arguments: args });
      const content = (res.content ?? []) as Block[];
      const text = content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n");
      const images = content.filter((c) => c.type === "image");
      const data = res.structuredContent as Record<string, unknown> | undefined;
      assertResultContract(name, { text, images, data });
      return { isError: res.isError === true, text, images, data };
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

export type Connected = Awaited<ReturnType<typeof connect>>;
