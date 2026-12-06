# Method

Three rounds, 5 and 6 December 2026. Each round gives every server the same written task. One fresh LLM agent per run builds it with that server's tools only, and the results are scored by scripts, a slicer and a blind judge. No agent saw another agent's work, and nothing was printed.

## Setup common to all rounds

| Item | Value |
|---|---|
| Agent | Claude Code sub-agent (`general-purpose`), model Claude Opus 5.5, one fresh agent per run. The orchestrating session wrote the prompts and did the scoring. |
| Printer target | Bambu Lab A1: build volume 256 x 256 x 256 mm, 0.4 mm nozzle, PLA, no supports |
| Slicer | `slice_stl` of bambu-printer-mcp (Bambu Studio CLI 2.9.2), `bambu_model: "a1"`, `enable_support: false`. It records ok, warnings, print time and filament. |
| Mesh checks | Python 3.14, trimesh 5.2.2, shapely 2.2.0, manifold3d 3.5.5, numpy 2.5 (`harness/requirements.txt`); round-2 scoring on Python 3.11 (see `reproduce.md`) |
| Renders for the judge | OpenSCAD 2026.10.11 `import()` of the STLs: same camera, colour scheme (Tomorrow) and image size for every server (`harness/*/render*.sh`). ImageMagick 7.1 for the round-3 contact sheets. |
| Agent effort | Tokens, duration and tool uses from the sub-agent's completion report; server calls and failed calls from the agent's own `log.json` |

## Servers

| Server | How it was run | Rounds |
|---|---|---|
| **openscad-mcp-v2 1.3.0** (this repo) | `npx -y openscad-mcp-v2@latest`, OpenSCAD 2026.10.11 snapshot with Manifold, BOSL2 installed | 1, 2, 3 |
| build123d 0.13.0 | the `cad_run` tool of bambu-printer-mcp (with `cad_examples`, `design_guidance`, `cad_check_fit`) | 1, 2, 3 |
| Blender 5.3 | Blender with its MCP add-on (`execute_blender_code` and inspection tools) | 1, 2 |
| SolidCraft 0.55 | `solidcraft-cli mcp --allow-path <work folder>`, headless session | 1, 2 |
| forma-3d | `npx -y -p forma-3d@latest forma-3d-mcp` (0.4.5 on npm at the time of writing) | 1, 2 |

Versions of build123d, Blender and SolidCraft are those installed during the runs. The bambu-printer-mcp version was not recorded. Each server got the same task text, the same rules and a short server-specific note on loading its tools, units and exports (`prompts/build-agent.md`).

## Rules for the build agents

Full text: `tasks/round1-rules.md`, `tasks/round2-rules.md` and `tasks/round3-rules.md`. In short:

- Model only with the assigned server's tools. No other CAD server, no slicer, printer or model-download tools, no own scripts outside the server. Bash only for `date`, `mkdir`, `cp` and `ls`.
- Read the server's own instructions first.
- Do not look at other runs.
- Budget: about 20 (round 1), 35 (round 2) or 30 (round 3) server calls per model; deliver `partial` or `failed` when it runs out.
- Check the result with the server's own means and fix visible faults within the budget.
- Write the STLs (print orientation on z = 0, plus `plate.stl` and, from round 2, `asm_<part>.stl` in the assembled or in-use pose) and the source.
- Keep `log.json` with calls, failed calls, iterations, assumptions and problems.
- End with a summary: status per model, server weaknesses, server strengths.

## Round 1: 10 parts with full specifications

- **Tasks** (`tasks/round1-spec.md`), four levels:
  - level 1: calibration cube, cable clip
  - level 2: phone stand, stacking box, broom holder
  - level 3: screw jar, gear train, print-in-place hinge
  - level 4: twisted vase, PCB enclosure with snap lid
- **Runs:** 5 servers x 1 run = 50 results.
- **Scoring:** 100 points per model, 1000 per server.

| Criterion | Points | How |
|---|---|---|
| Gate | else 0 | watertight plate and status not `failed` |
| Dimensions | 30 | share of passed checks per model (`harness/round1/measure.py`: sections, circle fits, ray casts) |
| Printability | 25 | slice ok 10, no slicer warning 10, overhang area relative to the best server 5, minus 5 for a mesh defect |
| Blind judge | 25 | mean of form and detail, each 1-5 |
| Efficiency | 10 | failed calls per model 4; agent duration and tokens relative to the best server, 3 each |
| Parametrics | 10 | inspection of the source: named, commented parameters that drive the geometry |

## Round 2: 10 mechanical assemblies, two runs

- **Tasks** (`tasks/round2-spec.md`), two levels:
  - level 5: Gridfinity bin with baseplate, enclosure with hinged lid and cable gland, mini vise, ball joint, Geneva drive
  - level 6: planetary gear, worm gear, print-in-place roller bearing and energy chain, radial fan
- **New output:** every part also as `asm_<part>.stl` in its assembled pose.
- **Runs:** 5 servers x 2 runs = 100 results. Each run was split into two agents (models 11-15, then 16-20). The two runs of one server ran one after the other, never at the same time, because Blender, SolidCraft and `cad_run` hold one session.
- **Scoring:** 100 points per model and run; server score = mean of the two runs.

| Criterion | Points | How |
|---|---|---|
| Gate | else 0 | plate closed (trimesh or manifold3d) and status not `failed` |
| Dimensions | 25 | 4-8 checks per model (`harness/round2/measure.py`): tooth counts, tip circles, centre distances, thread diameters, grids, spiral radii, body counts |
| Function | 15 | asm files present 3; interpenetration of every pair of parts (manifold3d) 6; gap at every fit within range 6. Print-in-place: separate bodies and gap. |
| Printability | 20 | slice ok 8, no warning 6, overhang area relative to the best run 6, minus 4 for a mesh defect |
| Blind judge | 20 | form and detail, 10 anonymous candidates per model |
| Efficiency | 10 | failed calls per model 4; duration and tokens relative to the fastest run, 3 each |
| Parametrics | 10 | inspection of the sources per server |

## Round 3: 5 everyday prompts, no follow-up questions

- **Tasks** (`tasks/round3-prompts.md`): short user requests with incomplete dimensions, as users write them:
  - a cable holder clamped to a 25 mm desk top
  - a spice insert for 6 jars in a drawer
  - a vacuum adapter from a 32 mm tube to a 35 mm nozzle
  - an SD-card box with a screw lid
  - a planter with saucer for a nursery pot

  The agent may not ask back; it states its assumptions in the log.
- **Runs:** OpenSCAD and build123d (the top two of rounds 1 and 2) x 2 runs = 20 results.
- **Hidden checks** (`tasks/round3-hidden-checks.md`): written before the runs and not shown to the agents. They test fit to the user's objects: desk thickness, cable size, jar size, tube sizes, card size, nursery pot.
- **Scoring:** 100 points per prompt and run, 500 per server.

| Criterion | Points | How |
|---|---|---|
| Gate | else 0 | at least one watertight STL, status not `failed` |
| Fit to the user's objects | 25 | share of hidden checks P1-P5 passed, measured with sections and the helper scripts in `harness/round3/` |
| Function | 10 | hidden check F 5, no interpenetration of the asm parts 5 |
| Printability | 20 | as round 2 |
| Blind judge | 30 | wish met, useful, looks; each 1-5, scaled to 30 |
| Efficiency | 10 | tokens 4, time 3, server calls 3, relative to the best run |
| Parametrics | 5 | user dimensions as named parameters; the part still builds and follows after a change (tested with `-D` overrides and rebuilds) |

## The blind judge

A fresh sub-agent sees only the task text and uniform renders under random letters, drawn anew per model. The key (`key.json`, `blind/key.json` or `blind_key.json`) is applied after the scores are written. Prompts: `prompts/judge.md`.

| Round | Candidates per model | Marks |
|---|---|---|
| 1 | 5 | form and detail |
| 2 | 10 | form and detail |
| 3 | 4 | wish, useful and look |

## What the overhang measure counts

Downward faces steeper than 45 degrees from vertical whose centre is more than 0.2 mm above the bed (`overhang_area` in `harness/round1/measure.py`). It is scored relative to the best run of the same model, so a spec that forces an overhang costs every server about the same. In round 3 this threshold turned out to count the stair steps of bottom chamfers (see `learnings.md`). For a rerun, use a threshold above the first one or two layers.

## Corrections made before points were awarded

- **Round 2, gap measurement** moved to manifold3d; trimesh ran out of memory on SolidCraft meshes.
- **Round 2, measurement pose:** enclosure and planet carrier are measured in the assembled pose, because their print orientation is free.
- **Round 2, contact:** the planet-housing pair may touch at the floor.
- **Round 2, spiral check:** it accepts a tongue cut by the outlet up to r = 35 and also checks the growth over 360 degrees.
- **Round 2, closedness and body split** use manifold3d where trimesh reports edges with 4 faces as open.
- **Round 1, slivers:** a plate that is watertight only after removing slivers without volume counts as a mesh defect, not as a failure.

Every correction applies to all runs alike.
