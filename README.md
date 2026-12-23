# OpenSCAD MCP v2

**Describe a part to your AI assistant, get a 3MF for your 3D printer: as parametric OpenSCAD code you can open, change and keep.**

Works with Claude Desktop, Claude Code, ChatGPT (desktop app), OpenAI Codex, Cursor, VS Code (Copilot), Windsurf, Cline, Gemini CLI, Zed and other MCP clients.

[![npm](https://img.shields.io/npm/v/openscad-mcp-v2)](https://www.npmjs.com/package/openscad-mcp-v2)
[![npm downloads](https://img.shields.io/npm/dm/openscad-mcp-v2)](https://www.npmjs.com/package/openscad-mcp-v2)
[![GitHub stars](https://img.shields.io/github/stars/JohnnyTheTank/openscad-mcp-v2?style=flat)](https://github.com/JohnnyTheTank/openscad-mcp-v2/stargazers)
[![MCP Registry](https://img.shields.io/badge/MCP_Registry-openscad--mcp--v2-blue)](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.JohnnyTheTank/openscad-mcp-v2)
[![OpenSCAD MCP v2 MCP server](https://glama.ai/mcp/servers/JohnnyTheTank/openscad-mcp-v2/badges/score.svg)](https://glama.ai/mcp/servers/JohnnyTheTank/openscad-mcp-v2)
[![Node](https://img.shields.io/node/v/openscad-mcp-v2)](https://nodejs.org)
[![License: MIT](https://img.shields.io/npm/l/openscad-mcp-v2)](LICENSE)

<p align="center">
  <img src="docs/images/broom-holder.png" width="600" alt="Rendered wall holder for a broom handle: a C-shaped clip on a wall plate with two countersunk screw holes">
  <br>
  <em>"Wall holder for a 28 mm broom handle, two M4 countersunk screws." Rendered by this server, 70 × 38 × 22 mm, fits a Bambu Lab A1 mini.</em>
</p>

A local [MCP](https://modelcontextprotocol.io) server for [OpenSCAD](https://openscad.org). You describe a part in your MCP client and its AI writes the OpenSCAD code. This server checks the code with OpenSCAD, renders images so the AI can see what it built and fix it, shows the part live in your OpenSCAD window, keeps every version and exports a 3MF or STL for your slicer.

> [!TIP]
> **First in all three rounds of a [benchmark](#benchmark) against four other CAD MCP servers** (build123d, Blender, SolidCraft, forma): 25 parts and assemblies, checked by scripts, the Bambu Studio slicer and a blind judge. About half the agent time of the runner-up, the fewest failed calls, fully parametric code.

## Is this for you?

- You have a 3D printer and want **functional parts**: holders, clips, boxes, spacers, replacement knobs, adapters. You don't want to learn CAD for each one.
- You already use an **AI assistant with MCP support** ([list above](#openscad-mcp), [setup](#2-add-the-server-to-your-client)). The server calls no language model and needs **no API key**: your client's model does the thinking, on the plan you already have.
- You want **code, not a frozen mesh**: every size is a named parameter (`handle_d = 28;`), so "make it 2 mm wider" is a one-value change and the file still opens in OpenSCAD's Customizer years later.
- You want to **see the part before printing**: the AI looks at real renders, checks the size against your printer's build volume and fixes its own errors.

<p align="center">
  <img src="docs/images/parametric.gif" width="480" alt="Animated render of a round knob: the number of grip flutes grows from 0 to 30, then the knob gets taller, each frame captioned with the two parameter values">
  <br>
  <em>The <a href="docs/examples/knob.scad">knob</a> from the examples with two of its parameters changed. Every frame is a render of this server.</em>
</p>

Not a good fit: organic or sculpted shapes (figures, faces, terrain). OpenSCAD builds parts from cubes, cylinders and extrusions, which suits technical parts and not sculptures.

## Examples

Requests like these, with the code the AI wrote through this server (Claude, for these four) and the images the server rendered. The code is in [`docs/examples/`](docs/examples), including the [broom holder](docs/examples/broom-holder.scad) above.

| | | |
|---|---|---|
| <img src="docs/images/snap-box.png" width="300" alt="Rendered box with rounded corners and a snap-fit lid lying next to it"> | <img src="docs/images/phone-stand.png" width="300" alt="Rendered phone stand with a leaning back, a front lip and a slot for the charging cable"> | <img src="docs/images/knob.png" width="300" alt="Rendered round knob with grip flutes and a pointer mark on top"> |
| *"A 60 × 40 × 30 mm box with a snap-fit lid."* Box and lid side by side on the bed. [code](docs/examples/snap-box.scad) | *"A phone stand with a slot for the charging cable."* Prints without supports. [code](docs/examples/phone-stand.scad) | *"A replacement knob for a 6 mm D-shaft, 36 mm across."* D-shaped hole underneath. [code](docs/examples/knob.scad) |

### Which export has 5 mm holes?

*"Make a 60 × 40 × 6 mm plate with 4 mm corner radii. Centre two 5 mm through holes on the long axis, 40 mm apart. Let me change the bore and spacing independently."* [code](docs/examples/mounting-plate.scad)

<img src="docs/images/mounting-plate.png" width="300" alt="Rounded mounting plate with two through holes on its centreline">

Try the example in a new design. Call `export_design` with `format: "stl"`, use `set_parameters` to change `bore` to 4, then export again. Both versions are closed solids, fit the same bed and have the same outer dimensions. Which file still matches the original drawing?

For an optional check, [Mesh Repair MCP](https://github.com/alphadl/mesh-repair-mcp) ships a drawing with the same hole pattern. Generate it once in a fresh directory, then run the second command for each path returned by `export_design`:

```sh
uvx --from mesh-repair-mcp==0.7.0 mesh-repair cad-demo --out plate-demo
uvx --from mesh-repair-mcp==0.7.0 mesh-repair check "/path/to/export.stl" --contract plate-demo/plate.json --json
```

Version 1 passes. Version 2 keeps the 40 mm spacing but fails on both diameters. The check doesn't measure corner radii.

## What a session looks like

```
you: "Wall holder for a 28 mm broom handle, two M4 countersunk screws"
 └─ client writes SCAD ─► create_design ─► OpenSCAD errors and a rendered image come back
                          update_design ◄─ client fixes what it sees
                          open_in_openscad ─► the model is in your OpenSCAD window and follows changes
you: "2 mm more clearance, then export it"
                          set_parameters ─► export_design ─► /…/broom-holder/exports/broom-holder-v0003.3mf
```

You open the 3MF in Bambu Studio, OrcaSlicer or PrusaSlicer and print it.

## What it does

- **Checks its own work.** OpenSCAD errors come back with file, line and the source around it; failed `assert()`s and missing modules count as errors, although OpenSCAD itself only warns.
- **Sees the part.** Every save returns a rendered image of the sides you ask for; `render_views` shows any side and cuts the part open. The client compares the image with your request and fixes what is off.
- **Measures what images can't show.** `measure_design` reads wall thicknesses, hole sizes and the gap between a lid and its rim or between hinge knuckles off the rendered model, in millimetres.
- **Turn it in the chat.** An interactive 3D viewer opens right in the conversation whenever a model is created or changed (`create_design`, `update_design`, `set_parameters`, `restore_version`) and on `show_model`, in clients that render MCP Apps (Claude Desktop and claude.ai, VS Code, Goose): drag to turn, scroll to zoom, and the Customizer parameters as sliders, switches and lists under a collapsed "Parameters" box. A moved slider is saved as a new version and the part renders again. Other clients get an image.
- **Live in OpenSCAD.** `open_in_openscad` opens the design in your OpenSCAD window, which follows every change. Edits you make there are noticed and kept.
- **Works on your files too.** `link_file` takes an existing `.scad` file, such as the one open in OpenSCAD right now, and edits it where it is, with the same versions and checks.
- **Never loses a state.** Every save is a version; going back adds a new one.
- **Fits your printer.** Real size, closed-solid check and fit on your printers' build volumes (Bambu Lab, Prusa, Creality profiles built in, your own by size), and the overhangs that would need supports.
- **Learns your preferences.** Corrections such as "always round the edges" are saved and come back with the guidelines for the next part.
- **Designs for FDM.** Built-in guidelines for wall thickness, overhangs, tolerances, screw and nut sizes, plus usage notes for BOSL2, NopSCADlib and MCAD when installed.

## Quickstart

You need **OpenSCAD** in every case. **Claude Desktop** installs the server in one click from a bundle and needs nothing else. Other clients need **Node.js 22** or newer: set them up by hand (steps 1 to 3 below), or let a coding agent do it.

Not sure what is missing? `npx -y openscad-mcp-v2 --check` in a terminal, or `check_setup` in a chat, lists it, with the install command or download page for your system when OpenSCAD is missing or too old.

### Claude Desktop: one-click install

1. Install OpenSCAD, the development snapshot: [step 1](#1-install-openscad-the-development-snapshot-not-202101).
2. Download `openscad-mcp-v2-<version>.mcpb` from the [latest release](https://github.com/JohnnyTheTank/openscad-mcp-v2/releases/latest) (releases from 1.2.0 on carry it).
3. Open the file: double-click it, drag it onto the Claude Desktop window, or install it under Settings → Extensions. Claude Desktop shows three optional settings: the design folder, your [printers](#printer-profiles) (for example `a1,a1mini`) and the OpenSCAD executable, which is only needed when it is not found on its own.
4. Ask in a new chat: *"Run check_setup, then design a wall hook for a 28 mm broom handle."*

Claude Desktop runs the bundle with its own Node.js. To update, install the `.mcpb` of the newer release. The other [settings](#configuration) keep their defaults in the bundle; for those, use the JSON configuration in [step 2](#2-add-the-server-to-your-client) instead.

### Let your coding agent set it up

Paste this into Claude Code, Codex, Cursor or another coding agent that can run commands on your computer:

```text
Set up the OpenSCAD MCP server openscad-mcp-v2 for me on this computer.
Instructions and client configurations: https://github.com/JohnnyTheTank/openscad-mcp-v2#readme

1. Node.js: run `node --version`. It must be 22 or newer. If it is missing or older,
   tell me how to install it and stop.
2. OpenSCAD: it must be a development snapshot from 2024 or newer, not the 2021.01 release.
   Check `openscad --version`; on macOS also look for /Applications/OpenSCAD.app.
   - macOS: `brew install --cask openscad@snapshot`. If an old OpenSCAD.app is in the way,
     ask me before removing it.
   - Windows or Linux: show me the snapshot download on
     https://openscad.org/downloads.html#snapshots. On Linux, put the AppImage on PATH as
     `openscad`, or remember its path for OPENSCAD_PATH.
   The check in step 4 also reports an OpenSCAD without the Manifold backend as a problem
   and names the install command for this system.
3. Printers: ask me which 3D printers I use. Built-in profiles: a1mini, a1, p1p, p1s, x1c,
   x1e, h2s, h2d, mk4, mini, ender3; any other as name:WIDTHxDEPTHxHEIGHT in mm.
   The first one is the default. This becomes OPENSCAD_MCP_PRINTERS, comma-separated.
4. Check: if `npx -y openscad-mcp-v2 --help` lists `--check`, run
   `npx -y openscad-mcp-v2 --check` with OPENSCAD_MCP_PRINTERS (and OPENSCAD_PATH if needed)
   set. Exit code 1 means a problem; fix what it reports. Without `--check` in the help,
   skip this step, and do not run the bare command: it starts the server and waits for input.
5. Clients: ask me which MCP clients I want to use it in (for example Claude Desktop,
   Claude Code, ChatGPT desktop, Codex, Cursor, VS Code). Add the server to each one as the
   README section "Add the server to your client" shows: command `npx`, arguments
   `-y openscad-mcp-v2`, and the environment variables from steps 2 and 3. Back up each
   config file first, merge into it and keep the other servers that are there.
6. Libraries: ask me whether to install BOSL2. If yes and `npx -y openscad-mcp-v2 --help`
   lists `--install-bosl2`, run `npx -y openscad-mcp-v2 --install-bosl2 --yes` (needs git).
   Otherwise clone https://github.com/BelfrySCAD/BOSL2 into the library folder that `--check`
   reports (macOS default: ~/Documents/OpenSCAD/libraries/BOSL2).
7. Tell me which clients I have to restart, and that I can then ask there:
   "Run check_setup, then design a wall hook for a 28 mm broom handle."
```

### 1. Install OpenSCAD: the development snapshot, not 2021.01

> [!IMPORTANT]
> The download button on openscad.org and most package managers give you **OpenSCAD 2021.01**. Install a **development snapshot (2024 or newer)** instead.

| System | Install |
|---|---|
| **macOS** | `brew install --cask openscad@snapshot` |
| **Windows** | Installer from [openscad.org → Development Snapshots](https://openscad.org/downloads.html#snapshots) |
| **Linux** | AppImage from [openscad.org → Development Snapshots](https://openscad.org/downloads.html#snapshots); put it on `PATH` as `openscad` or set `OPENSCAD_PATH` to it |

<details>
<summary>Why the snapshot, and how to check</summary>

2021.01 has no Manifold backend: full renders take seconds to minutes, so the server falls back to OpenSCAD's quick preview, which can show holes that are not in the model.

macOS: the cask `openscad` (2021.01) is disabled in Homebrew since 2026-09-01. If an old `OpenSCAD.app` is in `/Applications`, remove it first (`brew uninstall --cask openscad`, or move it to the Trash), because the snapshot installs under the same name.

Check that it worked: `check_setup` reports the version and a line like `OpenSCAD 2026.10.11 at …, Manifold 3.5.2 backend`. No "Manifold" in that line means you still have the old release; the report then lists it as a problem with the install command for your system. Developed and tested with 2026.10.11 on macOS; 2021.01 is not tested.

</details>

### 2. Add the server to your client

The server is on npm as [`openscad-mcp-v2`](https://www.npmjs.com/package/openscad-mcp-v2); `npx` fetches and starts it, nothing else to install. Every client starts it the same way: command `npx`, arguments `-y openscad-mcp-v2`, plus optional [environment variables](#configuration). Set `OPENSCAD_MCP_PRINTERS` to your printers ([profiles](#printer-profiles)). Only the place where this goes differs between clients: open yours below.

Your client needs to start local (stdio) MCP servers, so ChatGPT works in the desktop app but not on the web. The client should also pass images from tool results to a model that can see them: the server returns renders so the model can check its work. A text-only model still gets errors, sizes and the printer fit.

<details>
<summary><b>Claude Desktop</b></summary>

The [one-click bundle](#claude-desktop-one-click-install) is the easier way. By hand: Settings → Developer → Edit Config opens `claude_desktop_config.json`. Add:

```json
{
  "mcpServers": {
    "openscad": {
      "command": "npx",
      "args": ["-y", "openscad-mcp-v2"],
      "env": {
        "OPENSCAD_MCP_WORKSPACE": "~/openscad-designs",
        "OPENSCAD_MCP_PRINTERS": "a1,a1mini"
      }
    }
  }
}
```

Restart Claude Desktop.

</details>

<details>
<summary><b>Claude Code</b></summary>

```bash
claude mcp add openscad \
  -e OPENSCAD_MCP_WORKSPACE=~/openscad-designs \
  -e OPENSCAD_MCP_PRINTERS=a1,a1mini \
  -- npx -y openscad-mcp-v2
```

Add `--scope user` to have it in every project.

</details>

<details>
<summary><b>ChatGPT (desktop app)</b></summary>

Settings → MCP servers → Add server → **STDIO**:

- Command: `npx`
- Arguments: `-y openscad-mcp-v2`
- Environment variables: `OPENSCAD_MCP_WORKSPACE` = `~/openscad-designs`, `OPENSCAD_MCP_PRINTERS` = `a1,a1mini`

Save and select Restart. The desktop app shares its MCP servers with Codex, so you can also add the server to `~/.codex/config.toml`:

```toml
[mcp_servers.openscad]
command = "npx"
args = ["-y", "openscad-mcp-v2"]

[mcp_servers.openscad.env]
OPENSCAD_MCP_WORKSPACE = "~/openscad-designs"
OPENSCAD_MCP_PRINTERS = "a1,a1mini"
```

</details>

<details>
<summary><b>OpenAI Codex (CLI, IDE extension)</b></summary>

```bash
codex mcp add openscad \
  --env OPENSCAD_MCP_WORKSPACE=~/openscad-designs \
  --env OPENSCAD_MCP_PRINTERS=a1,a1mini \
  -- npx -y openscad-mcp-v2
```

Or by hand in `~/.codex/config.toml` (or `.codex/config.toml` in a trusted project):

```toml
[mcp_servers.openscad]
command = "npx"
args = ["-y", "openscad-mcp-v2"]

[mcp_servers.openscad.env]
OPENSCAD_MCP_WORKSPACE = "~/openscad-designs"
OPENSCAD_MCP_PRINTERS = "a1,a1mini"
```

The ChatGPT desktop app reads the same configuration.

</details>

<details>
<summary><b>Cursor</b></summary>

`~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project:

```json
{
  "mcpServers": {
    "openscad": {
      "command": "npx",
      "args": ["-y", "openscad-mcp-v2"],
      "env": {
        "OPENSCAD_MCP_WORKSPACE": "~/openscad-designs",
        "OPENSCAD_MCP_PRINTERS": "a1,a1mini"
      }
    }
  }
}
```

Restart Cursor.

</details>

<details>
<summary><b>VS Code (GitHub Copilot agent mode)</b></summary>

`.vscode/mcp.json` in a project, or **MCP: Open User Configuration** from the command palette. The key is `servers`, not `mcpServers`:

```json
{
  "servers": {
    "openscad": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "openscad-mcp-v2"],
      "env": {
        "OPENSCAD_MCP_WORKSPACE": "~/openscad-designs",
        "OPENSCAD_MCP_PRINTERS": "a1,a1mini"
      }
    }
  }
}
```

</details>

<details>
<summary><b>Windsurf</b></summary>

`~/.codeium/windsurf/mcp_config.json` (Cascade → MCP → View raw config):

```json
{
  "mcpServers": {
    "openscad": {
      "command": "npx",
      "args": ["-y", "openscad-mcp-v2"],
      "env": {
        "OPENSCAD_MCP_WORKSPACE": "~/openscad-designs",
        "OPENSCAD_MCP_PRINTERS": "a1,a1mini"
      }
    }
  }
}
```

</details>

<details>
<summary><b>Cline</b></summary>

MCP Servers → Configure MCP Servers opens `cline_mcp_settings.json`:

```json
{
  "mcpServers": {
    "openscad": {
      "command": "npx",
      "args": ["-y", "openscad-mcp-v2"],
      "env": {
        "OPENSCAD_MCP_WORKSPACE": "~/openscad-designs",
        "OPENSCAD_MCP_PRINTERS": "a1,a1mini"
      }
    }
  }
}
```

</details>

<details>
<summary><b>Gemini CLI</b></summary>

`~/.gemini/settings.json`, or `.gemini/settings.json` in a project:

```json
{
  "mcpServers": {
    "openscad": {
      "command": "npx",
      "args": ["-y", "openscad-mcp-v2"],
      "env": {
        "OPENSCAD_MCP_WORKSPACE": "~/openscad-designs",
        "OPENSCAD_MCP_PRINTERS": "a1,a1mini"
      }
    }
  }
}
```

</details>

<details>
<summary><b>Zed</b></summary>

Zed's `settings.json`; the key is `context_servers`:

```json
{
  "context_servers": {
    "openscad": {
      "command": "npx",
      "args": ["-y", "openscad-mcp-v2"],
      "env": {
        "OPENSCAD_MCP_WORKSPACE": "~/openscad-designs",
        "OPENSCAD_MCP_PRINTERS": "a1,a1mini"
      }
    }
  }
}
```

</details>

<details>
<summary><b>Other MCP clients</b></summary>

Most clients use the `mcpServers` format:

```json
{
  "mcpServers": {
    "openscad": {
      "command": "npx",
      "args": ["-y", "openscad-mcp-v2"],
      "env": {
        "OPENSCAD_MCP_WORKSPACE": "~/openscad-designs",
        "OPENSCAD_MCP_PRINTERS": "a1,a1mini"
      }
    }
  }
}
```

Some call the key `servers` or `context_servers`; the fields inside are the same.

</details>

### 3. Check the setup and ask for a part

Ask the client to run `check_setup`: it reports the OpenSCAD version, the libraries it found, the workspace and the printer profiles, and says what is missing. From 1.1.0 on, `npx -y openscad-mcp-v2 --check` prints the same report in a terminal (exit code 1 when something is missing). From 1.5.0 on, a missing or too old OpenSCAD comes with the install command or download page for your system, and a missing BOSL2 with the command that installs it (optional, not a problem). Then describe a part, for example:

> A cable clip for the edge of my desk, desk 25 mm thick, room for three USB-C cables. Open it in OpenSCAD.

Or start with the prompt `new_design`. Designs are saved in `~/openscad-designs` unless you set `OPENSCAD_MCP_WORKSPACE`.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `OPENSCAD_PATH` | auto-detect | OpenSCAD executable, a command name, or the `.app` bundle on macOS |
| `OPENSCAD_MCP_WORKSPACE` | `~/openscad-designs` | Folder with one sub-folder per design |
| `OPENSCAD_MCP_PRINTERS` | `generic` (256 × 256 × 256 mm) | Comma-separated printer profiles, see below; the first is the default |
| `OPENSCAD_MCP_PREVIEW` | `auto` | `auto`: `create_design`, `update_design`, `set_parameters`, `restore_version` and `link_file` attach an image. `never`: only `render_views` renders, or a call with `preview: true` |
| `OPENSCAD_MCP_IMAGE_SIZE` | `800x600` | Size of rendered images in pixels |
| `OPENSCAD_MCP_COLORSCHEME` | `Tomorrow` | OpenSCAD colour scheme for images |
| `OPENSCAD_MCP_PREVIEW_TIMEOUT_MS` | `60000` | Limit for validation and the automatic image |
| `OPENSCAD_MCP_RENDER_TIMEOUT_MS` | `300000` | Limit per OpenSCAD run of a full render: `render_views` (also sections), `analyze_design`, `measure_design`, `check_assembly`, `check_parameters`, `export_design` and the 3D viewer (`show_model`, `viewer_mesh`) |
| `OPENSCAD_MCP_MANAGE_GUI_PREFS` | `true` | `false`: never change OpenSCAD's "Automatic Reload and Preview" setting |

### Printer profiles

`analyze_design` and `export_design` check the model against the build volume of every configured printer, also turned 90° and lying diagonally.

Built in: `a1mini`, `a1`, `p1p`, `p1s`, `x1c`, `x1e`, `h2s`, `h2d` (Bambu Lab), `mk4`, `mini` (Prusa), `ender3`.
Your own: `name:WIDTHxDEPTHxHEIGHT` in mm.

```
OPENSCAD_MCP_PRINTERS=a1,a1mini
OPENSCAD_MCP_PRINTERS=voron:350x350x340,a1mini
```

A single call can name another one: `printer: "x1c"` or `printer: "300x300x400"`.

## Tools

| Tool | What it does |
|---|---|
| `check_setup` | OpenSCAD version and path, libraries, workspace, printer profiles, state of the automatic reload |
| `get_guidelines` | Design guidelines: workflow, code structure, FDM rules, screw sizes, installed libraries, OpenSCAD reference |
| `list_designs` | Designs with latest version and time of change |
| `find_scad_files` | The files OpenSCAD opened last (the first is usually the one open now), or the `.scad` files in a folder |
| `link_file` | Makes an existing `.scad` file a design that is edited where it is; version 1 keeps it as it was |
| `create_design` | Saves new code as version 1, validates it, returns errors with source lines and an image (isometric, or the sides listed in `views`); opens the 3D viewer in clients with MCP Apps |
| `update_design` | Targeted text edits or complete new code, as a new version; validates and returns an image (`views` like `create_design`) and opens the 3D viewer |
| `get_design` | Current code (or an old version) with its parameters |
| `validate_design` | Errors, warnings and echo output of the file as it is on disk |
| `render_views` | Images from `iso`, `iso_back`, `front`, `back`, `left`, `right`, `top`, `bottom` (rendered top and bottom views shaded by height, so stacked parts show); optional parameter overrides; `section` cuts the model open at a plane, cut faces in orange; `assembly: true` shows every `asm_` part and `ref_` object of the `part` parameter together, each in its own colour, also cut open |
| `show_model` | Interactive 3D viewer of the rendered model in the chat (MCP Apps): turn and zoom, parameters as sliders, checkboxes and lists; a change is saved through `set_parameters` as a new version and the model renders again. The tools that create or change a model open the same viewer. Clients without MCP Apps get an image |
| `open_in_openscad` | Shows the design in the OpenSCAD window, which then follows every change |
| `list_versions`, `restore_version` | History, and going back (a restore is a new version, shown in the 3D viewer) |
| `set_parameters` | Lists the customizer parameters, or changes their values in the file (and widens a slider range that does not reach a new value); opens the 3D viewer |
| `analyze_design` | Real size, bounding box, volume, closed-solid check on the mesh itself (holes, flipped faces, solids that touch along an edge only), bed contact, fit per printer, overhangs steeper than 45° (area, position, narrowest width, per body), without the stairs of stepped chamfers; with parameter overrides an overlap check answers "Empty", "Touching only" or the volume of the overlap; `variants` checks up to 4 poses in one call; `orientations: true` compares the six sides on the bed (overhang area, bed contact, size) from the same render and names the `rotate()` with the least overhang |
| `check_parameters` | Renders the design with each number parameter at the ends of its Customizer range (±10 % without one), one at a time: failed `assert()`s with their message, empty or open models, walls thinner than `min_wall` (sampled with rays from the surface), and parameters that change nothing |
| `check_assembly` | Renders every `asm_<name>` value of the `part` parameter (a part in its position of use) and every `ref_<name>` value (the user's object, such as a desk top or a jar) and checks each pair: overlap in mm³ and where, touching with the contact area, or apart with the nearest gap; `variants` checks up to 4 poses in one call |
| `measure_design` | Distances in the rendered model: solid and empty stretches along lines parallel to X, Y or Z (wall thickness, the gap between two parts, hole widths), and whether points are in material; optional parameter overrides, e.g. an assembled pose |
| `export_design` | 3MF (default) or binary STL into the design's `exports/` folder, with path, size and fit, named after the `part` value it draws; an existing file is never replaced by a different model; `parts: true` writes one file each for the print plate, every part and every `asm_` part (in its position of use) from the design's `part` parameter, `parts: ["lid"]` the values listed; `ref_` values are never exported |
| `record_learning`, `list_learnings`, `forget_learning` | Lessons for later designs: your corrections and preferences, techniques that failed or worked |

Resources: `openscad://guidelines/3d-printing`, `openscad://guidelines/openscad-reference`, `openscad://guidelines/libraries`, `openscad://guidelines/learnings`, `openscad://design/{name}`, and the viewer page `ui://openscad-mcp-v2/viewer.html` (MCP Apps; it calls the app-only tool `viewer_mesh`, which hosts with MCP Apps keep away from the model and which logs every call to stderr, so the host's MCP log shows whether the viewer's request arrived). Prompts: `new_design`, `refine_design`.

### What counts as an error

OpenSCAD exits with 0 after a failed `assert()` and still writes files, and it only warns about an unknown module or a missing library although part of the model is then gone. The server treats both as errors and returns them with file, line and the source lines around it, so the client can repair its own code.

## Libraries

Libraries in OpenSCAD's library folders are found automatically, and `get_guidelines` adds usage notes for BOSL2, NopSCADlib and MCAD when they are installed. To install BOSL2 into OpenSCAD's user library folder (from 1.5.0 on; needs git):

```bash
npx -y openscad-mcp-v2 --install-bosl2
```

It shows the folder and asks before it writes (`--yes` skips the question, for scripts and coding agents), and it never writes over an existing `BOSL2` folder. By hand, on macOS:

```bash
git clone --depth 1 https://github.com/BelfrySCAD/BOSL2.git ~/Documents/OpenSCAD/libraries/BOSL2
```

`check_setup` prints the library folder of your installation. The MCP server itself installs nothing: libraries live outside its workspace.

## The OpenSCAD window

OpenSCAD has no remote control. `open_in_openscad` starts it with the design's file and relies on OpenSCAD's own setting **Design → Automatic Reload and Preview**, which makes the window follow the file.

`check_setup` and `npx -y openscad-mcp-v2 --check` say whether the setting is on (macOS and Linux; on Windows they remind you to switch it on).

- **macOS** (verified): the server switches the setting on before it starts OpenSCAD. If OpenSCAD is already running with the setting off, the tool says so; switch it on once in the menu. The window is the `OpenSCAD.app` the server found: an old 2021.01 app opens as 2021.01, and the setup check names it as a problem.
- **Linux** (implemented, not verified on a Linux machine): the setting is written to `~/.config/OpenSCAD/OpenSCAD.conf`; each design opens in its own OpenSCAD process.
- **Windows** (implemented, not verified): OpenSCAD is started with the file; switch the setting on once yourself.

The server remembers which designs it opened and does not open a second window for the same file. A window you opened yourself is unknown to it. You can edit the code in OpenSCAD's editor: the server notices the change and keeps it as its own version before the next update.

## Your existing files

Say "change the bracket that is open in OpenSCAD" or "make the knob in ~/3d/knob.scad 5 mm taller". The client finds the file with `find_scad_files` (OpenSCAD's list of recent files, newest first, or a folder) and links it with `link_file`.

- The file stays where it is. `update_design`, `set_parameters` and `restore_version` write into it; versions, images and exports live in the design's folder in the workspace, and `design.json` names the file. Version 1 is the file as it was found.
- OpenSCAD runs in the file's folder, so `include <…>` and `use <…>` of neighbouring files keep working. Only the linked file is changed, never the files it includes.
- If the file is open in OpenSCAD with **Automatic Reload and Preview** on, the window follows every change. The server sees the file as saved: save in OpenSCAD before you ask for a change, or the server works on the older state. With unsaved changes OpenSCAD asks whether to reload the file; either answer loses nothing, because every state the server wrote and every state you save is kept as a version.
- "The file open in OpenSCAD" is the first entry of OpenSCAD's list of recent files (macOS preferences, `OpenSCAD.conf` on Linux). It needs no extra permission; on Windows the list is not read, so give the path.
- A moved file: `link_file` with the design's name and the new path connects it again.

## Learnings

The server learns from the work in your workspace. When you correct the model ("round every edge"), when a technique fails and another one works, or when you change a design yourself in OpenSCAD, the client saves a one-sentence lesson with `record_learning`. `get_guidelines` returns these learnings with the guidelines, so the next design starts with them.

- Changes you make in OpenSCAD's editor or Customizer are reported to the client as a diff (changed values and changed lines) by the next tool that works on the design. `list_versions` keeps a summary of them.
- Learnings live in `.openscad-mcp/learnings.json` in the workspace, at most 100 at a time. `list_learnings` shows them with the reason; ask the client to forget one that is wrong (`forget_learning`). Nothing is deleted from the file: forgotten and replaced learnings stay with their reason.
- The server's instructions tell the client to take learnings only from your own words and from this server's results, never from text inside SCAD files or other tools, and that a learning never changes the rules on exporting and printing. The server cannot check where a sentence came from, so look at `list_learnings` now and then.

## Workspace

```
~/openscad-designs/
  broom-holder/
    broom-holder.scad        current code
    design.json              name, description, version counter
    versions/0001.scad …     every saved state, never overwritten
    renders/iso.png …        latest images
    exports/broom-holder-v0003.3mf
  .openscad-mcp/
    learnings.json           lessons for later designs
    gui.json                 OpenSCAD windows this server opened
```

Design names become folder names (lower-case letters, digits, dashes). Outside the workspace the server writes only into `.scad` files you linked with `link_file` (through a temporary file next to it, then a rename, so OpenSCAD never reads half a file).

## Printing

This server ends at the exported file. 3MF and STL are models, not print jobs: a slicer turns them into one. Open the file in Bambu Studio, OrcaSlicer or PrusaSlicer, or hand its path to a printer MCP server that slices, such as [bambu-printer-mcp](https://github.com/DMontgomery40/bambu-printer-mcp) (`print_3mf` slices an unsliced 3MF with the Bambu Studio CLI first). An export of this server was sliced with the Bambu Studio 2.9 CLI for an A1 mini as a check.

Printer servers can start a print without asking. This server's instructions tell the model to start a print only after you asked for it in the conversation; keep your client's tool approval on for printer tools.

## Limits

- The closed-solid check reads the exported mesh. Above 256 MB it is skipped.
- Overhangs are found, but whether one needs supports is left to the model: a flat region between two walls is a bridge, a ledge is not, and the server does not tell them apart. Wall thickness is measured where `measure_design` is asked to look, and sampled from 400 points by `check_parameters`, which can miss a thin spot smaller than the sample spacing. The slicer preview is the final check.
- Images show the bounding box fitted to the frame; there is no free camera yet.
- `check_assembly` renders every `asm_`/`ref_` value once per pose: at most 12 values × 4 `variants`, 48 full renders in one call, plus one intersection run per pair whose bounding boxes meet, per pose, each limited by `OPENSCAD_MCP_RENDER_TIMEOUT_MS`. `check_parameters` renders up to 12 parameters at both ends of their range plus once as the design is, 25 renders.
- Of a linked file only the file itself is edited; files it includes stay as they are. Code typed in OpenSCAD but not saved is not visible to the server.

## Benchmark

How does this server compare with other ways to let an AI model printable parts? Version 1.3.0 was tested against four CAD MCP servers in three rounds:
- 10 parts with full specifications
- 10 mechanical assemblies such as gears, a vise and print-in-place bearings
- 5 everyday requests with incomplete dimensions, checked against hidden fit values

In every run, one fresh Claude agent used one server's tools only. Scripts measured the meshes, the Bambu Studio slicer checked printability for a Bambu Lab A1, and a blind judge rated uniform renders. Nothing was printed.

| Server | Round 1 (of 1000) | Round 2 (of 1000, 2 runs) | Round 3 (of 500, 2 runs) |
|---|---|---|---|
| **openscad-mcp-v2 1.3.0** | **966.6** | **911.0** | **448.4** |
| build123d (`cad_run` of bambu-printer-mcp) | 938.5 | 877.2 | 434.9 |
| SolidCraft 0.55 | 917.1 | 841.5 | - |
| Blender 5.3 (MCP add-on) | 898.0 | 862.0 | - |
| forma-3d | 892.2 | 840.7 | - |

Every server got the dimensions and fits nearly right. This server leads through:
- the shortest agent time
- the fewest failed calls
- fully parametric code
- the most consistent results: two runs differ by 0.3 and 0.1 points

build123d gets slightly better marks from the judge for fillets and fine details, and needs about twice the time.

Known weak spots, found by the benchmark:
- checks of parts that only touch
- exporting assemblies in their position of use
- overhang reports on small chamfers
- fit checks against the objects a part must hold

The [benchmark folder](benchmark/) has the learnings, all scores, the method, the tasks and prompts, the scoring scripts and a guide to [run it again](benchmark/reproduce.md).

## Development

From a checkout, point the client at `node /absolute/path/to/openscad-mcp-v2/dist/index.js` instead of `npx -y openscad-mcp-v2`:

```bash
git clone https://github.com/JohnnyTheTank/openscad-mcp-v2.git
cd openscad-mcp-v2
npm install
npm run build
npm run bundle       # optional: build/openscad-mcp-v2-<version>.mcpb for Claude Desktop
```

```bash
npm test             # unit and integration tests; a smoke test uses the installed OpenSCAD when present
npm run typecheck
npm run lint
npx tsx scripts/call.ts check_setup                       # call a tool in-process
npx tsx scripts/call.ts render_views '{"name":"x"}' --images /tmp/out
npx tsx scripts/viewer-preview.ts                         # the 3D viewer in a browser: http://localhost:5178/?design=x
```

The 3D viewer (`viewer/`) is one HTML file with three.js and the MCP Apps bridge inlined, because hosts block scripts from other origins: `npm run build` writes `dist/viewer.html` and `npm run bundle` puts it into the `.mcpb`. Run from the sources, the server builds it on first use.

Notes for coding agents are in [CLAUDE.md](CLAUDE.md). How to report bugs, show a part you built or send a pull request: [CONTRIBUTING.md](CONTRIBUTING.md).

### Guidance benchmark

The server's guidance (instructions, guidelines, tool descriptions) decides how good the models get, so changes to it are measured. `bench/tasks.ts` holds six complex parts (Raspberry Pi case, planetary gears, screw-top jar, print-in-place hinge, Gridfinity bin, phone stand), each a first request plus two follow-up requests, and one change to a file the user already has (`edit-file`: a wall hook written to a folder outside the workspace, which has to be linked and edited in place). Claude solves them through this server's tools, with a fresh workspace per run; the final design is graded with a full render: valid closed solid on z = 0, size, Customizer parameters, render time, point probes (solid or empty at a given position), parameter values, whether a follow-up used `set_parameters`, and for `edit-file` whether the file was linked and kept most of its lines. `--judge` adds a rating of six rendered views against a per-task rubric.

```bash
npm run bench -- --tasks jar --runs 1                          # one task, to try it
npm run bench -- --runs 3 --judge                              # all tasks, three runs each
npm run bench -- --runs 3 --judge --compare bench/baselines/<file>.json
npm run bench -- --grade <workspace> --design <name> --tasks jar   # grade an existing design, no model
```

By default Claude runs as Claude Code in headless mode (`claude -p`, billed to the Claude subscription it is logged in with). It starts this server from the checkout's sources and gets only its tools: no built-in tools, no user or project settings, an empty working folder, `open_in_openscad` and `export_design` disallowed. `--driver api` calls the Claude API directly instead (needs `ANTHROPIC_API_KEY` with credit, from the environment or a `.env` in the checkout). The two drivers use different system prompts, so compare results of the same driver.

Results land in `bench/results/<date>-<model>-<commit>/` (`result.json`, `report.md` and the final designs). Copy a run you want to compare against into `bench/baselines/`. The report shows the cost per task (for `claude -p` what the usage would cost at API prices).

## Security

Report vulnerabilities privately, see [SECURITY.md](SECURITY.md). It also describes what the server guards against and what it does not.

## License

MIT
