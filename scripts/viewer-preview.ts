/**
 * The 3D viewer of show_model in a plain browser, for working on viewer/: a minimal MCP Apps host
 * (AppBridge from @modelcontextprotocol/ext-apps) around the viewer page, with tool calls going to
 * the real server in-process and the installed OpenSCAD.
 *
 *   npx tsx scripts/viewer-preview.ts [port]   →   http://localhost:5178/?design=<name>&theme=dark
 *
 * `&hang=1` drops the viewer's viewer_mesh requests, like a host that does not pass them on to the
 * server: the viewer must give up after its timeout and say so.
 *
 * The viewer is rebuilt on every page load. Parameter changes in the viewer are saved as versions
 * of the design, as in a real client.
 */
import { createServer as createHttpServer } from "node:http";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { build } from "esbuild";
import { loadConfig } from "../src/config.js";
import { createServer } from "../src/server.js";
import { buildViewerHtml } from "./build-viewer.js";

const port = Number(process.argv[2] ?? 5178);

const HOST_SCRIPT = `
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
const q = new URLSearchParams(location.search);
const design = q.get("design");
const theme = q.get("theme") === "dark" ? "dark" : "light";
document.body.className = theme;
const log = (m) => { const li = document.createElement("li"); li.textContent = m; document.getElementById("log").prepend(li); };
const call = async (name, args) => (await fetch("/call", { method: "POST", body: JSON.stringify({ name, arguments: args }) })).json();
const frame = document.getElementById("frame");
frame.addEventListener("load", async () => {
  const bridge = new AppBridge(null, { name: "preview", version: "1" },
    { serverTools: {}, updateModelContext: { text: {} }, openLinks: {} },
    { hostContext: { theme, displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"], platform: "web" } });
  bridge.oncalltool = async (params) => {
    log("tools/call " + params.name + " " + JSON.stringify(params.arguments));
    if (q.get("hang") && params.name === "viewer_mesh") return new Promise(() => {});
    return call(params.name, params.arguments);
  };
  bridge.onupdatemodelcontext = async (p) => { log("model context: " + p.content?.map((c) => c.text).join(" ")); return {}; };
  bridge.onrequestdisplaymode = async ({ mode }) => { document.body.classList.toggle("full", mode === "fullscreen"); bridge.setHostContext({ theme, displayMode: mode }); return { mode }; };
  bridge.onsizechange = ({ height }) => { if (height && !document.body.classList.contains("full")) frame.style.height = height + "px"; };
  bridge.oninitialized = async () => {
    if (!design) return log("Add ?design=<name> to the address.");
    bridge.sendToolInput({ arguments: { name: design } });
    const result = await call("show_model", { name: design });
    log("show_model: " + (result.content?.[0]?.text ?? "").split("\\n")[0]);
    bridge.sendToolResult(result);
  };
  await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow));
});
frame.src = "/viewer.html";
`;

const HOST_PAGE = (
  script: string,
) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Viewer preview</title>
<style>
body { margin: 24px auto; max-width: 760px; font: 13px system-ui; }
body.dark { background: #1a1a18; color: #ddd; }
body.full { margin: 0; max-width: none; } body.full iframe { position: fixed; inset: 0; width: 100vw; height: 100vh !important; }
iframe { width: 100%; height: 600px; border: 0; display: block; }
ul { color: #888; font: 11px ui-monospace, monospace; padding-left: 16px; }
</style>
<iframe id="frame" sandbox="allow-scripts allow-same-origin"></iframe><ul id="log"></ul>
<script type="module">${script}</script>`;

const config = loadConfig();
const server = createServer({ config });
const client = new Client(
  { name: "viewer-preview", version: "1" },
  {
    capabilities: {
      extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
    },
  },
);
const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(b);
await client.connect(a);

const hostScript = (
  await build({
    stdin: { contents: HOST_SCRIPT, resolveDir: process.cwd(), loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
  })
).outputFiles[0]!.text;

createHttpServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html" }).end(HOST_PAGE(hostScript));
    } else if (url.pathname === "/viewer.html") {
      res.writeHead(200, { "content-type": "text/html" }).end(await buildViewerHtml());
    } else if (url.pathname === "/call" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { name, arguments: args } = JSON.parse(body);
      const result = await client.callTool({ name, arguments: args });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    } else {
      res.writeHead(404).end();
    }
  } catch (e) {
    res.writeHead(500).end(String(e));
  }
}).listen(port, () =>
  console.log(`Viewer preview: http://localhost:${port}/?design=<name> (workspace ${config.workspace})`),
);
