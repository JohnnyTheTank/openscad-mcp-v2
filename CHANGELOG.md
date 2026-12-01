# Changelog — openscad-mcp-v2

## Unreleased

### Existing files

- `link_file` makes an existing `.scad` file outside the workspace a design that is edited where it is: `update_design`, `set_parameters` and `restore_version` write into the file, versions, images and exports stay in the workspace, and version 1 keeps the file as it was found. OpenSCAD runs in the file's folder, so relative `include`/`use` keep working.
- `find_scad_files` lists the files OpenSCAD opened last (the first one is usually the file open right now), read from OpenSCAD's own settings on macOS and Linux, or the `.scad` files in a folder.
- When the linked file is the one open in a running OpenSCAD, `open_in_openscad` brings that window forward instead of opening a second one.
- An existing file keeps its permissions when the server writes it.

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
