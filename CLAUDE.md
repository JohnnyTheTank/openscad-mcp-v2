# openscad-mcp-v2 — notes for coding agents

Local MCP server for OpenSCAD on `@modelcontextprotocol/server` v2, Zod 4 (`import * as z from "zod/v4"`), Node ≥ 22, ESM, stdio only. The server calls no language model: the MCP client writes the SCAD code, the server stores, validates, renders, versions and exports it. Successor of the web app vibecad.

## Commands
- `npm test` — unit tests plus integration tests through a real MCP client; OpenSCAD is replaced by `test/helpers/fake-openscad.mjs`. `test/integration/smoke.test.ts` runs against the installed OpenSCAD and is skipped without one.
- `npm run typecheck`, `npm run lint`, `npm run format`, `npm run build`
- `npx tsx scripts/call.ts <tool> '<json>' [--images <dir>]` — call one tool in-process with the real OpenSCAD (`--list` shows the tools).

## Rules
- SDK v2 APIs only: `registerTool/registerResource/registerPrompt`, `serveStdio`. Tools without arguments declare `inputSchema: z.object({})`.
- Every tool: description starts with "OpenSCAD:" and states facts only (workflow guidance belongs in `INSTRUCTIONS` in `src/server.ts`), all four annotations (`READ`/`WRITE` in `src/tools/util.ts`), handler wrapped in `safe()`, errors as `isError` results with a fix hint (`UserError`).
- Results go through `result()`: text for the model, the same facts as `structuredContent` with the text mirrored in `message`. Results with images carry no `structuredContent`, because some clients drop content blocks when it is present.
- OpenSCAD's exit code is not the truth: a failed `assert()` exits with 0 and still writes files. Success is "exit 0 and no ERROR line" (`toReport` in `src/openscad/run.ts`). Warnings that mean a piece is missing (unknown variable/module/function, missing include or library) are promoted to errors in `src/openscad/parse.ts`.
- OpenSCAD is started with an argument array, never through a shell, inside the design's folder with the bare file name. `--render` takes an optional value, so it is always written `--render=true`. `--export-format` applies to every `-o` of a call: one output file per call.
- Parameter overrides are typed values (`toScadLiteral` in `src/openscad/args.ts`), never raw expressions.
- Design names become slugs (`designSlug`); every path is built with `designPaths`/`inWorkspace` and stays inside the workspace.
- Every saved state is a version (append-only, `src/workspace/designs.ts`). Nothing overwrites a version; restoring adds a new one. A .scad file that differs from the latest version is saved as an `external-edit` version before the next write.
- Verify CLI behaviour against the installed OpenSCAD, not from memory; console fixtures in `test/fixtures/console/` are real outputs (regenerate them when the OpenSCAD version changes behaviour).
- Verify visually: after changing rendering, look at the PNGs (`scripts/call.ts … --images`).
- Images for the model are full renders (`--render=true`) when OpenSCAD has Manifold: the OpenCSG quick preview draws holes that are not in the model when a concave extrusion lacks `convexity`. Camera presets in `VIEWS` were checked against a block with a label on every side; check again when touching them.
- The OpenSCAD window (`src/openscad/gui.ts`): no remote control exists, so it is "start with the file" plus the setting `design.autoReload`. The header comment of that file lists what was verified on macOS (cold start needs `open -a … --args file`; opening a file twice makes two windows, hence `.openscad-mcp/gui.json`). Tests never touch the real settings: the server takes a `guiSystem`, and `test/helpers.ts` passes a fake one.
- Parameters are what OpenSCAD's own `--export-format param` reports; `set_parameters` rewrites only those values (`src/workspace/params.ts`). The Customizer wants the description on the line above a parameter and nothing but the range in the trailing comment; the guidelines teach that, keep examples in that form.
- Helper modules in the reference (`src/guidelines/reference.ts`) are rendered by the smoke test with the real OpenSCAD. Techniques the guidelines recommend are checked for a valid solid and render time, not only for syntax: `minkowski()` on a non-convex body and BOSL2 `offset_sweep` on a many-point profile looked right in code and failed in practice.
- `analyze_design` and `export_design` share `buildModel` (one full render with `--summary-file`) and `describeGeometry` (`src/tools/geometry.ts`). An open mesh shows as a summary without the `simple` flag.
- Learnings (`src/workspace/learnings.ts`) are append-only like versions: forgetting or replacing marks an entry, nothing is removed from `learnings.json`. They reach the model through `get_guidelines`, so they are guidance text: one line, capped in length and count, and the caps are applied again when they are shown, because `learnings.json` can be changed by hand. A file with entries of another shape is refused, never rewritten. An external-edit version stores `changes` (changed top-level values and changed lines, `src/workspace/changes.ts`), and `externalNote` shows them, so the model can learn from what the user typed in OpenSCAD. Lines quoted from a file are data: say so wherever a result shows them. Reading the design resource does not create a version, so the change is still reported by the next tool.
- README lists tools, environment variables and built-in printer profiles by hand: update it with them (`.env.example` too).
- This repo does not talk to printers. `export_design` ends with a file path; printing is another MCP server's job and needs the user's explicit go-ahead.
