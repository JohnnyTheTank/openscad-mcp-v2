/**
 * The files that describe the package by hand stay in step with the code: environment variables
 * (src/config.ts, server.json, .env.example, the README table, manifest.json), versions (package.json,
 * server.json twice, manifest.json) and the MCPB user_config defaults.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const json = (file: string) => JSON.parse(read(file));
const sorted = (names: Iterable<string>) => [...new Set(names)].sort();

/** Every `env.NAME` that src/config.ts reads. */
function configVariables(): string[] {
  return sorted([...read("src/config.ts").matchAll(/\benv\.([A-Z][A-Z0-9_]*)\b/g)].map((m) => m[1]!));
}

/** The variable names of the README table whose header is "| Variable | Default | Meaning |". */
function readmeVariables(): string[] {
  const lines = read("README.md").split(/\r?\n/);
  const start = lines.findIndex((l) => /^\|\s*Variable\s*\|/.test(l));
  expect(start, "README has a table of environment variables").toBeGreaterThanOrEqual(0);
  const names: string[] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    const m = /^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/.exec(line);
    if (m) names.push(m[1]!);
  }
  return sorted(names);
}

describe("package metadata", () => {
  it("documents every environment variable that src/config.ts reads, and no other", () => {
    const vars = configVariables();
    expect(vars).toContain("OPENSCAD_PATH");
    const server = json("server.json").packages[0].environmentVariables.map((v: { name: string }) => v.name);
    expect(sorted(server), "server.json packages[0].environmentVariables").toEqual(vars);
    const example = [...read(".env.example").matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]!);
    expect(sorted(example), ".env.example").toEqual(vars);
    expect(readmeVariables(), "README table").toEqual(vars);
  });

  it("sets only known variables from the MCPB user_config", () => {
    const env = Object.keys(json("manifest.json").server.mcp_config.env ?? {});
    expect(env.filter((name) => !configVariables().includes(name))).toEqual([]);
  });

  it("carries one version in package.json, server.json and manifest.json", () => {
    const version = json("package.json").version;
    const server = json("server.json");
    expect(server.version, "server.json version").toBe(version);
    expect(server.packages[0].version, "server.json packages[0].version").toBe(version);
    expect(json("manifest.json").version, "manifest.json version").toBe(version);
  });

  it('gives every optional MCPB user_config field the default ""', () => {
    // Without a default, the mcpb loader passes the literal ${user_config.…} as the variable.
    const fields = Object.entries(json("manifest.json").user_config ?? {}) as [
      string,
      Record<string, unknown>,
    ][];
    expect(fields.length).toBeGreaterThan(0);
    const wrong = fields.filter(([, f]) => f.required !== true && f.default !== "").map(([name]) => name);
    expect(wrong).toEqual([]);
  });
});
