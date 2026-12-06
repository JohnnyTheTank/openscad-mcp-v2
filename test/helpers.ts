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
      return {
        isError: res.isError === true,
        text: content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("\n"),
        images: content.filter((c) => c.type === "image"),
        data: res.structuredContent as Record<string, unknown> | undefined,
      };
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

export type Connected = Awaited<ReturnType<typeof connect>>;
