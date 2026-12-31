# Changelog — openscad-mcp-v2

## 1.7.2 — 2026-12-31

### Changed

- Updated dependencies that ship inside the package: the 3D viewer is built with three.js 0.188 and `@modelcontextprotocol/ext-apps` 2.2.0, and the `.mcpb` bundle contains `@modelcontextprotocol/server` 2.6.0.
- A mounting plate example in the README and in `docs/examples/`, contributed in #48.

## 1.7.1 — 2026-12-30

### Fixed

- `check_parameters` no longer reports "no effect" for a parameter that only moves a feature, such as the spacing of two holes in a plate: volume, bounding box and facet count stay the same then, so it also compares where the vertices are.

## 1.7.0 — 2026-12-20

### Fixed

- `set_parameters` applies its values to the file as it is when it saves, not as it was before the parameter run: two slider changes in the viewer at once, or a save in OpenSCAD's editor during the call, are no longer reverted.
- A failed `assert()` after more than 2 MB of console output (an `echo()` in a loop) counted as success, because the `ERROR` line came after the output cap. Past the cap, diagnostic lines are still read.
- A missing `import()` or `surface()` file is an error, not a warning: OpenSCAD exits with 0 and leaves that piece out. Validation does not evaluate `import()`; every run that builds geometry (images, analysis, export) reports it.
- Version files are created exclusively at the next free number: a design created again under a name whose `versions/` folder is still there, or a second server process on the same workspace, no longer overwrites a version.
- A sealed cavity is part of the body around it: `analyze_design` reported a cube with a closed hollow inside as two bodies, one with negative volume, and overlap volumes added the cavity instead of subtracting it.
- Wall thickness, gaps and contact areas on tall parts are much faster: the triangle grid lost its Z index to rounding and searched whole columns (102 400 triangles: 6.8 s → 0.4 s).
- A triangle whose corners weld together no longer makes a normal edge look "shared by 4 faces".
- `set_parameters` skips comments like OpenSCAD does: a header comment with a line starting with "module" or "function", or a commented-out assignment, no longer breaks it, and indented assignments are found. A slider is never given a step of 0 (values like 1/3), and reversed or zero-step sliders are left alone.
- `set_parameters` on a file that does not parse reports OpenSCAD's error instead of "is not a parameter".
- `open_in_openscad` on macOS no longer takes the server's own command-line renders for a running OpenSCAD window (which dropped the file on a cold start).
- `list_learnings` caps text, reason and count like `get_guidelines`, also for a hand-edited `learnings.json`; `list_versions` caps notes and names and says that values quoted from the file are data.
- Echo, trace and other console lines are cut at 500 characters, messages at 1000, and `structuredContent` holds the same number of errors, warnings and echo lines as the text (with `*_total` counts when cut).
- Images are rendered into a scratch file and moved into place, so two renders of the same view at once do not read each other's half-written PNG.
- `analyze_design` `orientations` leaves contact sheets out; a mesh that fails to parse is reported as such, not as "too large"; a 3MF entry that runs past the end of the file is refused instead of read in part.
- The code checks skip included files larger than 2 MB; writing a linked file whose folder is not writable gives a hint instead of a raw EACCES.
- Tool schemas cap `code` and `edits` at the 1 MB the server accepts. `analyze_design`, `measure_design`, `check_assembly` and `check_parameters` say "Writes no export or image" (a file changed outside the server is still kept as a version first).
- `export_design` no longer replaces an existing export with a different model: it builds the new file next to it, keeps the old one when the model is the same (meshes are compared, since 3MF bytes differ on every export) and otherwise fails with a hint to choose another `file_name`.
- `open_in_openscad` reports a failed start as an error with a hint to `check_setup` and `OPENSCAD_PATH`, and is no longer marked idempotent (`reopen: true` opens another window each call).
- Parameter overrides in tool arguments are capped like OpenSCAD's arguments: strings up to 2000 characters, lists up to 500 entries, at most 200 overrides.
- On Windows only `.exe` and `.com` files count as OpenSCAD (a `.cmd` or `.bat` wrapper found first on PATH cannot be started without a shell); `openscad.com` comes before `openscad.exe`.
- `check_setup` names every tool that attaches an image.

### Changed

- The server instructions are shorter (3820 characters) and start with the rule on exporting and printing: Claude Code cut the previous text off before that rule.
- The viewer reads the client's capabilities from the request (with the older connection-wide value as fallback), and builds its page from the sources only when the server itself runs from them.
- README, `.env.example` and `server.json` list every tool that `OPENSCAD_MCP_PREVIEW` and `OPENSCAD_MCP_RENDER_TIMEOUT_MS` affect.
- Releases build and check the npm package once and publish that file without running install scripts; CI runs on Linux, macOS and Windows (unit tests only) with Node 22 and 24 and checks the bundle and the package contents.

## 1.6.0 — 2026-12-07

### Changed

- The 3D viewer opens on its own whenever a model is created or changed: `create_design`, `update_design`, `set_parameters` and `restore_version` carry the viewer link (`_meta.ui.resourceUri`) like `show_model`. Their results are unchanged, images included, so clients without MCP Apps behave as before; results with images still carry no `structuredContent`, and the viewer takes the design name from the tool input. A failed call or code that does not render shows its message in the viewer, and no mesh is requested.
- The Customizer parameters in the viewer sit in a "Parameters (N)" box that starts closed; the side-by-side layout applies only while it is open. Errors stay visible below it.
- `viewer_mesh` shares one render among viewers asking for the same state of a design (the last three, keyed by file, version and code); the reload button renders again.

### Fixed

- A viewer whose mesh request never reaches the server (seen in Claude Desktop's Code tab) no longer shows "Loading…" for good: after 60 s it says that the model did not arrive and points to the reload button. Every `viewer_mesh` call is logged to stderr (`[openscad-mcp-v2] viewer_mesh <name> v<version>: ok/err, <ms> ms`), so the host's MCP log shows whether it arrived.

## 1.5.0 — 2026-12-06

### Added

- `show_model`: an interactive 3D viewer in the chat for clients that render MCP Apps (`@modelcontextprotocol/ext-apps`; Claude Desktop and claude.ai, VS Code, Goose). The rendered model can be turned and zoomed, and the Customizer parameters are sliders, checkboxes and lists; a change is saved with `set_parameters` as a new version, the model renders again, and the viewer tells the model what the user changed. The mesh comes from the app-only tool `viewer_mesh` (welded, 16-bit coordinates, about 12 bytes per triangle), hidden from the model by `visibility: ["app"]`. Clients that do not announce MCP Apps get an image from `show_model` as well; the viewer still works where the host renders it anyway, as Claude Desktop's Code tab does. The viewer page is one HTML file with three.js inlined (`dist/viewer.html`, also in the `.mcpb`); nothing is loaded from a CDN.
- `openscad-mcp-v2 --install-bosl2`: clones BOSL2 (`git clone --depth 1`, no shell) into the user library folder that OpenSCAD reports. It shows the folder and asks first; `--yes` installs without the question, and without a terminal and without `--yes` it writes nothing. An existing `BOSL2` folder is never written over. A CLI command only, not a tool: the library folder lies outside the server's workspace.

### Changed

- `check_setup` and `--check` name the install command or download page for the operating system when OpenSCAD is missing: `brew install --cask openscad@snapshot` on macOS, the snapshot installer or AppImage on Windows and Linux.
- An OpenSCAD without the Manifold backend (2021.01 or an old build) is a problem in the setup report (exit code 1 for `--check`), with the same install hint; on macOS an old `OpenSCAD.app` that the snapshot would replace is named, with how to remove it.
- A missing BOSL2 is mentioned as optional, with `--install-bosl2` and the `git clone` line for the library folder. It is not a problem.
- CI: the smoke job against the real OpenSCAD is no longer allowed to fail (green in its last 24 runs), and it runs `--check` on Linux.

## 1.4.0 — 2026-12-06

### Fixed

- `set_parameters` with a number its Customizer slider cannot reach (outside the range, or between two steps, like 2.5 on a 0.2 step from 1.6) also fits the slider comment: the range is widened or the step made finer, and the result says so. Agents changed such values through `update_design` to fix the slider themselves.
- Closedness is checked on the written mesh (STL or 3MF), no longer taken from OpenSCAD's summary. A lone `polyhedron()`, extrusion, `rotate_extrude` or BOSL2 gear was "not checked" before and an open one passed; now every result is a closed solid or an "OPEN mesh" with the number of open and inside-out edges.
- Edges shared by 4 or more faces, where two solids touch along an edge or at a corner only, are a geometry warning with their place. They were reported as a closed solid, because Manifold writes such an edge with its own vertex copies; vertices are now welded by position first. In the A/B test this was a quarter of the printability points lost on assemblies.
- "Touching only" is decided per body by volume, not by a bounding box that is flat on one axis. Contact faces at two heights or a tilted one were reported as an overlapping volume; a real overlap next to contact faces is now reported with its volume in mm³ and the contact area apart.
- The stairs of a chamfer built from stacked offsets (the reference's `rounded_extrude`) and ledges within 0.3 mm of the bed no longer count as overhangs. They are summed up in one line instead. Measured on the A/B test's designs: the cable holder's 210 mm² and the spice insert's 741 mm² of "overhangs" were all such ledges.
- The rendered `top` and `bottom` views showed a part standing on a plate in the plate's shade: every horizontal face looks the same from straight above. They are now drawn from the rendered mesh in height bands, lighter towards the viewer, and the caption says so. The bands change between any two heights of horizontal faces, so a 2 mm recess in a tall part gets its own shade.

### Added

- Volume, separate bodies (with volume and position) and, on plates with several bodies, the body of every overhang region.
- `export_design` and `analyze_design` read 3MF files themselves (Zip64, as OpenSCAD writes them), so a 3MF export is checked without a second render.
- Code checks on every save, for mistakes OpenSCAD does not report: a function or module with the name of one in an `include`d library (it replaces the library's own, also inside the library: a `cumsum` of the design broke BOSL2's `cuboid(rounding = …)`), and BOSL2 gears without `profile_shift` in a design with several gears.
- `check_assembly`: the parts of a design in their position of use (`asm_<name>` values of `part`) and the user's object (`ref_<name>`, e.g. a desk top a clamp grips) are rendered one by one and checked pair by pair: overlap with volume and place, touching with the contact area, or apart with the nearest gap (up to 5 mm, at facet resolution). Poses through `variants`. In the A/B test every agent built `show`/`show_overlap` switches into its designs by hand, and a clamp narrower than its desk went unnoticed.
- `render_views` with `assembly: true`: every asm_ part and ref_ object in one image, each in its own colour and named in the caption; with `section` each part's cut faces get a lighter shade of its colour. A section of the assembled parts and the user's object no longer needs a hand-built pose, and ref_ objects show in rendered images, which `%` placeholders do not.
- `export_design` `parts` takes a list of `part` values; `parts: true` also writes the print plate and every asm_ part (not checked against the bed: it is in its position of use). Files are named after the `part` value (`-v0003-lid.3mf`); `file_name` replaces the hash of other overrides. ref_ values are never exported.
- `check_parameters`: the design rendered with each number parameter at the ends of its Customizer range (the first and last entry of a dropdown, ±10 % without a range), one at a time. Reports failed `assert()`s with their message, empty and open models, walls thinner than `min_wall` (0.8 mm by default, sampled with rays from 400 points on the surface into the material, `src/mesh/thickness.ts`), and parameters whose values leave the geometry identical. In the A/B test a tube adapter's `tube_id` changed nothing and a range end fired an assert, and nobody tried them.
- `analyze_design` with `orientations: true`: the rendered mesh turned in memory so each of its six sides lies on the bed, with overhang area and regions, the area lying flat on the bed and the size in each, least overhang first, and the `rotate()` that gives it. No extra render; the rotations are checked against OpenSCAD's own `rotate()` in the smoke test.

### Guidelines

- Two short checklists before a part is done: finishing (broken edges, elephant-foot chamfer, a collar where a pin meets a plate, lead-ins) and everyday use (what holds the content, grip, where dirt goes). In the A/B test the blind judge took the most points in every round.
- BOSL2 gears: where the teeth are at `gear_spin = 0` (spur +Y, ring +X, rack x = 0), which way `gear_spin` turns and which `helical` sign is which hand; every row is checked by the smoke test against the installed BOSL2.
- `rounded_extrude` keeps its stepped bottom chamfer: a true 45° cone swept by `minkowski()` took 5.7 s instead of 0.3 s on the A/B test's cable holder, and `roof()` is experimental. The guidelines say that `analyze_design` counts the steps apart.
- "Parts that fit or move together" teaches `asm_` and `ref_` values with `check_assembly` instead of `show`/`show_overlap` switches; the BOSL2 thread and planetary examples use them too. The section and measuring advice stay, on `assembly: true` and `part: "assembled"`.
- The overhang rule mentions `analyze_design` `orientations: true` and says to model the part in the orientation it prints in; the finishing checklist sends parts with Customizer ranges through `check_parameters`.

## 1.3.0 — 2026-12-03

### Added

- `analyze_design` lists the overhangs: faces more than 45° from vertical that point down and are not on the bed, joined into regions with area, height, X/Y extent and narrowest width, largest first. When the `PRINT ORIENTATION` line says no supports and there are overhangs, the result says so. The server reads the rendered mesh for this (a binary STL now, instead of a 3MF).
- `analyze_design` with `variants` checks up to four variants in one call (each a full render, two at a time), with size, closedness, bed contact, "Empty" and "Touching only" per variant: the poses of an overlap check no longer take one call each. In the benchmark, back-to-back `analyze_design` calls dropped from 22 to 10 over the five tasks compared, and the hinge task from 9.7 to 5.3 analyses per run.

### Guidelines

- The overhang rule points to the overhang list of `analyze_design`; the fit-check pattern runs its three poses in one call with `variants`.

### Development

- Benchmark: a seventh task, `edit-file`, changes a wall hook the user already has in a folder outside the workspace. It checks that the file was linked and edited in place and still has at least 70 % of its lines. Tasks can bring such files (`files`, `{dir}` in the prompts).
- Benchmark: the planetary task is version 2: the follow-up says the carrier is stacked above the planets. In version 1 two of three runs laid it beside the gears.
- Benchmark: a task can give the judge more images than the six views of the print layout, rendered with parameter overrides and optionally cut open, each with a caption (`judgeViews`). The pi4-case task is version 2: its prompt names a `show` parameter ("print", "assembled"), and the judge also sees the case assembled from the iso and right sides and cut open across the long walls. In version 1 it saw only the print layout, where slots that the lid closes look like thin pillars and a snap fit is a line; all three 1.2.0 cases snapped correctly by measurement and scored 3 of 5.
- Parameter checks in benchmark tasks also compare string values.

## 1.2.1 — 2026-12-01

### Security

Hardening after a security audit of the local server (no critical or high findings):

- A design's file is read only when it is a regular file of at most 1 MB; a workspace design whose file is a symlink out of the workspace, and a linked design whose file now points to something other than a `.scad` file, are refused instead of being shown to the model.
- Files are written through a temporary file with a random name that is created exclusively, so a symlink placed next to a linked file in a shared folder is not followed. The same for the partial file of an export.
- `link_file` refuses files whose name starts with `-`: OpenSCAD read such a name as an option.
- Results name the files a design reads from outside its folder with `include`, `use`, `import` or `surface` (`outside_files`), because OpenSCAD lets code read any file it can parse or import.
- Echo output and the code of linked designs in `get_design` are marked as data, not instructions.
- Limits: `export_design` with `parts: true` exports at most 20 parts, results show at most 30 errors, `measure_design` reads at most 256 MB of mesh, and the console parser no longer backtracks on very long lines.

## 1.2.0 — 2026-12-01

### Added

- `measure_design` measures the rendered model along lines parallel to X, Y or Z and returns the solid and empty stretches with their lengths and coordinates in mm: wall thickness, the gap between two parts, hole and slot widths. Points are reported as solid, empty or on a surface. With `params` it measures a variant such as an assembled pose. The mesh is read in the server (binary STL, winding numbers), one OpenSCAD run per call.
- `export_design` with `parts: true` writes one file per part, such as box and lid, so a single part can be printed again. The parts come from the design's string parameter `part` (`part = "all"; // [all, box, lid]`): every value except the layout (`all`, `print`, `layout`, `assembled`, `assembly`) is rendered alone, with its own size, printer fit and checks.

### Setup

- Claude Desktop installs the server in one click: every release from 1.2.0 on carries `openscad-mcp-v2-X.Y.Z.mcpb`, a bundle that runs on Claude Desktop's own Node.js. Its settings are the design folder, the printers and, when it is not found on its own, the OpenSCAD executable.

### Guidelines

- Parts that fit or move together: measure the clearance in the assembled pose with `measure_design` instead of estimating it from an image; the hinge recipe names the line beside the cone pins that shows the 0.4 mm gaps between the knuckles, and says that a line on the axis reads gap × √2 there (both checked against OpenSCAD in the smoke test).
- Designs with several parts get the `part` parameter: "all" is the print layout, every other value draws one part alone on the bed. The fit-check pattern and the snap-box example use it.

### Development

- Benchmark: task checks can render parameter overrides and expect no overlap or an overlap (`overlaps`). The hinge task is version 2: the stop and the gap are checked by overlap renders through the parameters `open_angle` and `show_overlap`, which the follow-up request names, instead of by the judge, who could see neither from outside views.
- Benchmark reports compare a task only with the same task version, and the overall delta only over the tasks both runs share.
- CI runs the smoke test against a real OpenSCAD: the pinned development snapshot 2026.10.11 as an AppImage on Linux, checked by its SHA-256.
- No mesh cache: a full render takes 0.1–3 s against minutes of model time per request, measured with the benchmark. CLAUDE.md records how one would work.

## 1.1.0 — 2026-12-01

### Existing files

- `link_file` makes an existing `.scad` file outside the workspace a design that is edited where it is: `update_design`, `set_parameters` and `restore_version` write into the file, versions, images and exports stay in the workspace, and version 1 keeps the file as it was found. OpenSCAD runs in the file's folder, so relative `include`/`use` keep working.
- `find_scad_files` lists the files OpenSCAD opened last (the first one is usually the file open right now), read from OpenSCAD's own settings on macOS and Linux, or the `.scad` files in a folder.
- When the linked file is the one open in a running OpenSCAD, `open_in_openscad` brings that window forward instead of opening a second one.
- An existing file keeps its permissions when the server writes it.

### Added

- `views` on `create_design`, `update_design`, `set_parameters`, `restore_version` and `link_file`: the attached image shows the sides asked for (e.g. `["iso", "bottom"]` for features on the underside) instead of always the isometric view.
- `render_views` with `section: {axis, at}` cuts the model open at a plane (through a full render to a mesh, so parameter overrides still apply); the cut faces are orange, a plane that misses the model is reported with the model's extent.
- `analyze_design` with parameter overrides calls a result without thickness "Touching only": two parts whose faces meet (a lid resting on a rim) but do not overlap.
- `openscad-mcp-v2 --check` prints the setup report of `check_setup` in a terminal and exits with 1 when something is missing, so a setup script or coding agent can check the installation without an MCP client.
- README: a prompt for a coding agent that sets everything up, the ChatGPT desktop app, and one collapsible setup block per client.

### Fixed

- `analyze_design` and `export_design` no longer call a model that is a single object (a lone extrusion or primitive) "not a closed solid". OpenSCAD checks closedness only after a boolean operation; such a model is now reported as unchecked.
- `analyze_design` with `params` reports a variant without geometry as "Empty" instead of a failed run. An overlap check (the intersection of two parts) that finds nothing is the answer "no collision", not an error.

### Guidelines

- Checking parts that fit or move together: print layout, assembled and cut-open views and an overlap check as parameters, looked at through `params` (tested pattern).
- Recipes for snap-fit lids, print-in-place hinges and circuit-board enclosures; M2.5 in the screw table; how to see underside features and parts printed on their side.
- BOSL2: printable 45° threads, `$slop` for internal threads and the thread phase (an internal thread centred like the rod meshes only at an odd number of pitches length difference; tested example with an overlap check), gears and the silent profile-shift mismatch between `spur_gear` and `ring_gear` (with a tested `planetary_gears()` example), knurling with textures.
- Fewer overlap checks: one `analyze_design` call checks every pair of parts that can meet (union of the pairwise intersections), a moving part at most three poses, no sweeping of poses or clearances. The planetary example carries this check.
- Print-in-place hinge: a concrete 180° stop (the lower half of each knuckle filled to the bed; it stops about gap / r radians past flat, tested).

### Development

- Benchmark (`npm run bench`): six complex parts with follow-up requests, solved by Claude through the server's tools (Claude Code headless via `claude -p`, or the Claude API), graded by a full render (size, closed solid, bed contact, parameters, render time, point probes, `set_parameters` use) and optionally rated from rendered views. Results can be compared against a baseline.

## 1.0.0 — 2026-12-01

First release, on npm as `openscad-mcp-v2` and in the MCP Registry as `io.github.JohnnyTheTank/openscad-mcp-v2`. A local stdio server: the MCP client writes the OpenSCAD code, the server stores, validates, renders, versions and exports it. It calls no language model.

### Designs and validation

- `create_design`, `update_design` (targeted text edits or complete new code), `get_design`, `list_designs`, `validate_design`.
- OpenSCAD's exit code is not trusted: a failed `assert()` and warnings that mean a piece is missing (unknown variable, module or function, missing include or library) count as errors. Errors come back with file, line and the source lines around them.

### Images and the OpenSCAD window

- `create_design` and `update_design` attach an image; `render_views` renders `iso`, `iso_back`, `front`, `back`, `left`, `right`, `top` and `bottom`, optionally with parameter overrides.
- Images are full renders when OpenSCAD has the Manifold backend, otherwise OpenSCAD's quick preview.
- `open_in_openscad` shows the design in the OpenSCAD window, which follows every change through OpenSCAD's "Automatic Reload and Preview" setting (verified on macOS; implemented for Linux and Windows).

### Versions and parameters

- Every saved state is a version: `list_versions`, `restore_version` (a restore is a new version). A file changed outside the server, for example in OpenSCAD's editor, is kept as its own version before the next write, and the client gets the diff.
- `set_parameters` lists the Customizer parameters as OpenSCAD reports them and changes their values in the file.

### Analysis and export

- `analyze_design`: real size, bounding box, closed-solid check, bed contact and fit on the configured printers, also turned 90° and lying diagonally.
- `export_design`: 3MF (default) or binary STL into the design's `exports/` folder. The server does not slice or print.
- Printer profiles: `a1mini`, `a1`, `p1p`, `p1s`, `x1c`, `x1e`, `h2s`, `h2d`, `mk4`, `mini`, `ender3`, or your own `name:WIDTHxDEPTHxHEIGHT`.

### Guidelines and learnings

- `get_guidelines` and resources: workflow, code structure, FDM rules, screw sizes, an OpenSCAD reference with tested helper modules, and notes for BOSL2, NopSCADlib and MCAD when installed. Prompts `new_design` and `refine_design`.
- `record_learning`, `list_learnings`, `forget_learning`: one-sentence lessons from your corrections and from techniques that failed or worked, returned with the guidelines for the next design.

### Setup

- `check_setup` reports the OpenSCAD version and backend, libraries, workspace, printer profiles and the state of the automatic reload.
- Requires Node.js 22 and an OpenSCAD development snapshot (2024 or newer, with Manifold). Tested with OpenSCAD 2026.10.11 on macOS.
