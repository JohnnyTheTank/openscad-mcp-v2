/**
 * Builds the 3D viewer of show_model into one self-contained HTML file: viewer/main.ts with
 * three.js and the MCP Apps bridge bundled by esbuild and inlined into viewer/index.html. Hosts run
 * the page in a sandboxed iframe that blocks scripts from other origins, so nothing is loaded from
 * a CDN.
 *
 *   tsx scripts/build-viewer.ts <out.html>
 *
 * `npm run build` writes dist/viewer.html, `npm run bundle` build/mcpb/dist/viewer.html; the server
 * reads the file next to its own module. Run from the sources, src/tools/viewer.ts calls
 * buildViewerHtml() itself.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLACEHOLDER = "/*__VIEWER_SCRIPT__*/";

export async function buildViewerHtml(): Promise<string> {
  const out = await build({
    entryPoints: [path.join(root, "viewer", "main.ts")],
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
    platform: "browser",
    minify: true,
    legalComments: "none",
    logLevel: "silent",
  });
  // An inline script ends at the first "</script", wherever it stands.
  const script = out.outputFiles[0]!.text.replaceAll("</script", "<\\/script");
  const template = await readFile(path.join(root, "viewer", "index.html"), "utf8");
  if (!template.includes(PLACEHOLDER)) throw new Error(`viewer/index.html lacks ${PLACEHOLDER}`);
  // A replacer function: the minified code contains "$&" and similar sequences.
  return template.replace(PLACEHOLDER, () => script);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2];
  if (!target) {
    console.error("Usage: tsx scripts/build-viewer.ts <out.html>");
    process.exit(1);
  }
  const html = await buildViewerHtml();
  await writeFile(target, html);
  console.log(`Viewer: ${target} (${Math.round(html.length / 1024)} KB)`);
}
