import { CLIENT_CAPABILITIES_META_KEY, type ServerContext } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { MAX_PARAMS, paramsArg } from "../../src/tools/util.js";
import { requestCapabilities } from "../../src/tools/viewer.js";

describe("paramsArg", () => {
  it("accepts typed values up to the limits of toScadLiteral", () => {
    const ok = {
      width: 40,
      label: "x".repeat(2000),
      on: true,
      points: Array.from({ length: 500 }, () => Array.from({ length: 500 }, () => 1)),
    };
    expect(paramsArg.safeParse(ok).success).toBe(true);
    expect(paramsArg.safeParse(undefined).success).toBe(true);
  });

  it("refuses oversized strings, lists and override counts in the schema", () => {
    expect(paramsArg.safeParse({ label: "x".repeat(2001) }).success).toBe(false);
    expect(paramsArg.safeParse({ list: Array.from({ length: 501 }, () => 1) }).success).toBe(false);
    expect(paramsArg.safeParse({ list: [Array.from({ length: 501 }, () => 1)] }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: MAX_PARAMS + 1 }, (_, i) => [`p${i}`, i]));
    expect(paramsArg.safeParse(many).success).toBe(false);
    delete many[`p${MAX_PARAMS}`];
    expect(paramsArg.safeParse(many).success).toBe(true);
  });
});

describe("requestCapabilities", () => {
  const ctx = (envelope?: Record<string, unknown>) => ({ mcpReq: { envelope } }) as unknown as ServerContext;

  it("reads the client's capabilities from the per-request envelope", () => {
    const caps = {
      extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
    };
    expect(requestCapabilities(ctx({ [CLIENT_CAPABILITIES_META_KEY]: caps }))).toEqual(caps);
  });

  it("gives undefined without an envelope, so the caller falls back to initialize", () => {
    expect(requestCapabilities(ctx())).toBeUndefined();
    expect(requestCapabilities(undefined)).toBeUndefined();
  });
});
