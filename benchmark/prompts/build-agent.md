# Build-agent prompts

Each run is one fresh sub-agent with the prompt below. The originals were in German and are translated here. Placeholders:

| Placeholder | Meaning |
|---|---|
| `<WORK>` | the work folder of the benchmark (see `../reproduce.md` for its layout) |
| `<RULES>` | the round's rules: `<WORK>/eval/agent-rules.md`, `<WORK>/round2/agent-rules.md` or `<WORK>/round3/agent-rules.md` (copies of `../tasks/roundN-rules.md`) |
| `<SPEC>` | the round's spec: `<WORK>/specs.md`, `<WORK>/round2/specs.md` or `<WORK>/round3/prompts.md` (copies of `../tasks/`) |
| `<RUN>` | the run folder, e.g. `<WORK>/round2/runs/openscad-r1`; its model subfolders exist before the agent starts |
| `<MODELS>` | the models of this agent, with their original ids (`../data/model-ids.json`) |

In round 2 each run was split into two agents: models 11-15 (part A), then 16-20 (part B). The second agent started fresh and did not see the first one's work. Rounds 1 and 3 used one agent per run.

## Common part

```text
You are taking part in a fair A/B test of 3D-modelling MCP servers (<round description>).
Your assigned server is **<server>** (<tool names>).

First read and strictly follow:
- Rules: <RULES>
- Specification: <SPEC>

Your models: <MODELS>. [Round 2: Models 16-20 are built by another agent; do not start them.]

RUN = <RUN> (the model subfolders already exist).

Notes on your server:
<server-specific notes, below>

Start right away and work through the models. Your last message is the summary from rule 10.
```

Round descriptions: round 1 had none, round 2 "round 2, complex models", round 3 "round 3, everyday prompts".

## Server-specific notes

### openscad (openscad-mcp-v2)
Tools `mcp__openscad__*`. A second OpenSCAD server was installed in the same client; the prompt named it and forbade it.

- Start with `get_guidelines`. Name designs `<prefix>-<nn-model>`: `abtest-` in round 1, `r2-r<run>-` in round 2, `r3-r<run>-` in round 3. Do not use `list_designs` and do not open other designs.
- Export STL with `export_design` (format "stl"). The export lands in the server's workspace: copy the files with `cp` to RUN/<nn-model>/.
  - Multi-part models: a string parameter `part` (parts, print plate, assembled parts or position of use) and `export_design` with `parts: true` or `params`.
  - Export assembled parts one by one and copy them as `asm_<part>.stl` (rounds 2 and 3).
  - Also copy the .scad file as `source.scad`.
- Check printability only with `analyze_design`, `render_views` and `measure_design`. Do not slice and do not print.
- Do not record learnings (`record_learning`), so the user's workspace stays unchanged.

### build123d (bambu-printer-mcp `cad_run`)
Tools `cad_run`, `cad_examples`, `design_guidance` and `cad_check_fit`. Every other tool of that server (slicing, printing, camera, status, Blender and Fusion bridges, STL editing) was forbidden.

- First read `cad_examples` and the matching `design_guidance` texts (fdm_fit, fdm_flexures, fdm_assembly).
- `cad_run` may only write to its temp folder: `output_dir` = `<server temp dir>/<round>-r<run>/<nn-model>`. Then copy the STL and .py files with `cp` to RUN/<nn-model>/: part STLs, plate.stl, asm_<part>.stl, source.py, and render.png from the renders. Do not look at other folders in that temp folder.
- Scripts declare `P = {...}` and `build()`. Multi-part models and assembled poses go through a parameter such as `part`, overridden with `parameters`.
- Do not slice and do not print.

### Blender (Blender MCP add-on, rounds 1 and 2)
Tools `mcp__Blender__*`, mainly `execute_blender_code`, `get_objects_summary`, `get_object_detail_summary`, `render_viewport_to_path`, `get_screenshot_of_area_as_image` and `search_api_docs`. The Blender tools of other servers were forbidden.

- Blender runs with the MCP add-on. The scene is an unsaved test scene that may be cleared freely. Clear it before every model through the data API (`bpy.data.objects.remove(o, do_unlink=True)`), NOT with `bpy.ops.wm.read_homefile`: that destroys the add-on's context.
- Units: `scene.unit_settings.scale_length = 0.001`, `length_unit = 'MILLIMETERS'`, so 1 Blender unit = 1 mm.
- Export: `bpy.ops.wm.stl_export(filepath=..., export_selected_objects=True, global_scale=1.0)`. Set the selection and the active object first.
- Booleans: modifiers with solver 'EXACT' (or Manifold, if available), applied. Before exporting, check that the mesh is closed: every edge has exactly 2 faces.
- Save the executed Python code per model as `source.py`. Do not save the .blend file.
- Do not slice and do not print.

### SolidCraft (rounds 1 and 2)
Tools `mcp__solidcraft__*`: batch, call_command, find_commands, skill_reference, body_topology, inspect_design, measure, pending.

- Start with `skill_reference {"skill":"solidcraft-modeling"}` (and `file: "SKILL.md"`); use solidcraft-checking and solidcraft-mechanisms when needed.
- The session runs headless. Start every model with a new, empty design (find the command with `find_commands` "new design").
- SolidCraft may only write inside the folder it was started with (`--allow-path`); RUN lies inside it.
- Export with `file.export_stl` (bodies for single parts). Also save the design (`file.save`) and the command list or timeline script (e.g. `timeline.export_script`) as the source.
- Do not slice and do not print.

### forma (forma-3d, rounds 1 and 2)
Tools `eval`, `export`, `inspect` and `tx`.

- The language ("Forma-Pipe") is described in the description of `eval`; more topics through `inspect` with `topic` (deform, curves, uv, remesh, scene). The default unit is metres: set `units("mm")`.
- Reset the state before every model (`tx` action "reset").
- Export directly with `export` (`part` or `scene: true`, `path` = absolute path in RUN/<nn-model>/...stl). PNG renders also through `export` (.png, `view`). Save the eval code as `source.forma`.
- Do not slice and do not print.
