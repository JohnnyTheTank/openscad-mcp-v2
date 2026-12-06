# Reproducing the benchmark

This is how the three rounds were run, step by step, so a later version of the server (or another server) can be measured the same way. The STL results, agent logs and renders of the original runs are not in this repository (about 100 MB, with local paths); the tasks, rules, prompts, scoring scripts and final scores are.

To measure a change to openscad-mcp-v2, rerun only OpenSCAD: rounds 2 and 3 with two runs each. Then compare against `data/round2-scores.json` and `data/round3-scores.json`. Points relative to the best run (overhang, efficiency) depend on which runs are scored together, so either score the new runs together with the old ones, or compare the absolute figures listed under "Comparing a rerun" below.

## 1. Prerequisites

- **An MCP client that can start sub-agents** with their own context and report each sub-agent's tokens, duration and tool uses. The original used Claude Code with model Claude Opus 5.5 and `general-purpose` sub-agents.
- **The servers under test**, configured in that client: see the table in `method.md`. Only the tools of the assigned server may be loaded by an agent; the prompts in `prompts/build-agent.md` name them.
- **OpenSCAD** 2026 snapshot (2026.10.11 in the original), for the uniform renders.
- **A slicer:** the original used `slice_stl` of bambu-printer-mcp (Bambu Studio CLI 2.9.2, `bambu_model: "a1"`, `enable_support: false`). Bambu Studio's own CLI with the A1 profile and supports off gives the same kind of result.
- **Python 3.14** for measuring, with `harness/requirements.txt` (`python -m venv venv && venv/bin/pip install -r harness/requirements.txt`). Run the scripts with `python -I`. Round 2 was scored with Python 3.11 (see the last section).
- **ImageMagick 7** (round 3 contact sheets).

## 2. Work folder

The scripts find each other through relative paths. Lay the work folder out exactly like this. The run and model folders use the original German ids listed in `data/model-ids.json`, because the scripts are keyed on them.

```text
<WORK>/
  specs.md                  round 1 spec (tasks/round1-spec.md)
  eval/                     harness/round1/* and agent-rules.md (tasks/round1-rules.md)
  runs/<server>/<model>/    e.g. runs/openscad/01-kalibrierwuerfel/
  results/
  round2/
    specs.md  agent-rules.md
    eval/                   harness/round2/*
    runs/<server>-r<n>/<model>/
    results/
  round3/
    prompts.md  agent-rules.md
    eval/                   harness/round3/*  (+ hidden-checks.md, kept away from the agents)
    runs/<server>-r<n>/<prompt>/
    results/
```

The agents got the German originals. The English texts in `tasks/` say the same and can be given instead; record which language a rerun used.

Create every model subfolder before an agent starts. Keep the hidden checks of round 3 outside every folder an agent may read.

## 3. Build runs

1. Start one fresh sub-agent per run with the prompt from `prompts/build-agent.md`. Fill in the round, the server, its notes, the run folder and the models.
   - **Round 2:** two agents per run, models 11-15, then 16-20. Note the tokens and time of both halves (`agent_usage.json`, merged by `harness/round2/merge.py`).
   - **Servers with one session** (Blender, SolidCraft, `cad_run`): never run two agents at the same time.
2. When an agent finishes, write its tokens, duration and tool uses from the client's report:
   - round 1: `eval/agents.json`, `{server: {"duration_s", "tokens", "tool_uses"}}`
   - round 2: `round2/eval/agent_usage.json`, `{"<run>-A": {...}, "<run>-B": {...}}`
   - round 3: `round3/eval/agents_usage.json`, `{run: {...}}`
3. Check every run folder: every model has `plate.stl` (or a documented failure), the asm files from round 2 on, the source, and `log.json` as valid JSON.
4. Log rule breaches you see in the transcripts: Bash beyond the allowed commands, reading other folders.

## 4. Measure

```bash
cd <WORK>/eval        && python -I measure.py ../runs measure.json
cd <WORK>/round2/eval && python -I measure.py ../runs measure.json      # add run names to measure only some
cd <WORK>/round3/eval && python -I measure.py ../runs measure.json
```

- **Round 1** checks dimensions per model (sections, circle fits, rays) and the generic mesh data: watertight, slivers, bed fit, overhang area.
- **Round 2** adds the function checks on the `asm_*` files: interpenetration per pair (manifold3d) and the gap at every fit.
  - The fits and ranges are in `GAPS` and `PARTS` in `harness/round2/measure.py`.
  - The original split this step into parts (`parts/measure_*.json`) and merged them with `merge.py`. One call over all runs gives the same result.
- **Round 3** measures only the generic data and interference automatically. The hidden checks P1-P5 and F (`tasks/round3-hidden-checks.md`) are measured per result with the helper scripts, then entered in `round3/eval/checks.json`:

  | Script | Measures |
  |---|---|
  | `clamp.py <asm stl>` | free vertical gaps of 20-30 mm (clamp opening) |
  | `cradle.py <dir>` | cradle width, depth, circle-fit radius |
  | `prof.py <asm stl> [step]` | diameters over z (adapter) |
  | `sd.py <dir>` | cavity depth, thread play per z |
  | `pot.py <dir>` | lowers a 65/90/80 frustum into the pot until contact; drain rays; saucer rim |

  `checks.json` format: `{run: {model: [{"check": "P1 ...", "pass": true, "value": ..., "note": ""}]}}`. Where a script cannot decide (e.g. whether an opening is a clip), look at a section and write the reason in `note`.

## 5. Slice

Slice every `plate*.stl` with the A1 profile, PLA, 0.4 mm nozzle, supports off. Record `{run: {model: {"ok", "warning", "time_s", "grams"}}}` in `slices.json` (round 1: keyed by server). A plate larger than the bed counts as a warning.

## 6. Render and judge blind

1. Render uniformly:
   - round 1: `eval/render_all.sh <server...>` (plate: iso, top, front)
   - rounds 2 and 3: `render_run.sh <run...>` (plate iso; asm from front-right and from back-left, one colour per part)
2. Blind them: per model, shuffle the candidates and copy their images under letters A, B, ... Write the key as `{model: {letter: server or run}}`:

   | Round | Images | Key |
   |---|---|---|
   | 1 | `eval/blind/<model>/<letter>-{iso,top,front}.png` | `eval/key.json` |
   | 2 | `round2/eval/blind/<model>/<letter>-{asm,plate,asm2}.png` | `round2/eval/blind/key.json` |
   | 3 | one sheet per candidate, `round3/eval/blind/<prompt>/<letter>.jpg` | `round3/eval/blind_key.json` |

   Round 3 sheets: plate, asm and asm2 side by side, e.g. `magick montage plate.png asm.png asm2.png -tile 3x1 -geometry 600x+3+0 A.jpg`.
3. Start the judge sub-agents with the prompts in `prompts/judge.md`. They may read only the spec and the blind images.
4. Unblind into `judge.json`, `{run or server: {model: {marks..., "note"}}}`. Round 2: `python -I judge_merge.py`. Rounds 1 and 3: the same mapping, written directly.
5. Check judge remarks about defects against the mesh before accepting them.

## 7. Parametrics

Write `parametric.json` per server (rounds 1 and 2, `{server: {"score": 0-10, "why"}}`) from the sources: named, commented parameters at the top that drive the geometry.

In round 3, test it:
- OpenSCAD: rebuild with `openscad -D name=value`.
- build123d: rerun the script with changed `parameters`.

Change each user dimension (desk thickness, jar size, tube sizes, pot size) and check that the part still builds and follows. Enter the result in the `PARAM` table of `harness/round3/score.py`: 5 = named and effective, 2.5 = named but the shape does not follow.

## 8. Score

```bash
cd <WORK>/eval        && python -I score.py    # -> <WORK>/results/results.json
cd <WORK>/round2/eval && python -I score.py    # -> <WORK>/round2/results/results.json
cd <WORK>/round3/eval && python -I score.py    # -> <WORK>/round3/results/results.json
```

Create the `results/` folders first. The scoring formulas are in `method.md` and in the scripts themselves.

## Comparing a rerun

Compare these figures per run, against the round-2 and round-3 OpenSCAD runs in `data/`:

| Figure | Round 2 (per run) | Round 3 (per run) |
|---|---|---|
| Total | 911.0 of 1000 | 448.4 of 500 |
| Server calls per model | 10.4 | 8.9 |
| Failed calls | 1.0 | 0.5 |
| Printability points lost | 37.8 of 200 | 8.2 of 100 |
| Parametrics | 100 % | 85 % |
| Hidden checks failed | - | 1 |
| Agent time | 35 min | 11 min |
| Tokens | 568k | 212k |

Before comparing printability after a change to chamfers or the overhang report, raise the overhang threshold in `overhang_area` (`harness/round1/measure.py`) above the first layers, and rescore the old runs with the same threshold.

## Checks that the harness is unchanged

The scripts here are the originals with English comments and check labels; model ids and logic are unchanged. They were rerun on the original meshes before publishing:
- **Rounds 1 and 3:** measurement and scoring gave byte-identical `results.json`.
- **Round 2:** measurement matched the original values; the check labels are the only difference. Scoring with Python 3.11, as in the original, gave the same `results.json` except one translated warning text.

Round 2 was scored with Python 3.11. From Python 3.12 on, `sum()` adds floats with compensated summation, so four round-2 sums land on the other side of a rounding step: build123d-r1 875.2 instead of 875.3, solidcraft-r2 854.4 instead of 854.3, forma efficiency 68.2 instead of 68.1. To match `data/round2-scores.json` exactly, run `harness/round2/score.py` with Python 3.11; the score scripts need only the standard library.
