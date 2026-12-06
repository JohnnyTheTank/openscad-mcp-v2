# Learnings

What the three rounds show, with the evidence for each point. "Verified" means reproduced with a minimal design or re-measured on the meshes. "Observed" means seen in the runs or reported by the agents. "Inferred" is a reading of the numbers and may be wrong.

## Results in brief

| Server | Round 1 | Round 2 | Round 3 | Places |
|---|---|---|---|---|
| **OpenSCAD (openscad-mcp-v2 1.3.0)** | **96.7 %** | **91.1 %** | **89.7 %** | 1 · 1 · 1 |
| build123d | 93.8 % | 87.7 % | 87.0 % | 2 · 2 · 2 |
| Blender | 89.8 % | 86.2 % | - | 4 · 3 |
| SolidCraft | 91.7 % | 84.2 % | - | 3 · 4 |
| forma | 89.2 % | 84.1 % | - | 5 · 5 |

Shares of the possible points; the rounds use different scales (1000, 1000, 500), so compare places across rounds, not percentages. Details: `results.md`.

## What separates the servers, and what does not

1. **Dimensions and fits hardly separate them** (observed, all rounds).
   - Round 1: 48 of 50 plates pass every dimension check.
   - Round 2: 2 of 100 results miss one dimension check, one fit has no gap, and no assembly interpenetrates.
   - Round 3: each of the four runs misses exactly one hidden check, all on the same task (cable holder).

   Every agent checks its own parts, whichever server it uses.
2. **The lead comes from the agent's loop** (observed): time, failed calls, parametrics and consistency.

   | | Round 1 | Round 2 | Round 3 |
   |---|---|---|---|
   | Agent time, OpenSCAD | 14 min | 35 min | 11 min |
   | Agent time, build123d | 21 min | 76 min | 22 min |
   | Failed calls per run, OpenSCAD | - | 1.0 | 0.5 |
   | Failed calls per run, others | - | 3.5 (Blender) to 25 (forma) | 1.0 (build123d) |

   Failed calls were not compared in round 1.
3. **OpenSCAD is the most consistent server** (observed). Its two runs differ by 0.3 points (round 2) and 0.1 points (round 3). The others differ by 3.8 to 25.7 points.
4. **The blind judge is close** (observed). build123d leads the judge category in rounds 1 and 3, by 1 and 3 percentage points; OpenSCAD and Blender share the lead in round 2. The judge praised build123d's fillets, slim walls and snap fingers.
5. **Parametrics separates the most** (observed). Blender and forma lose 30-50 of 100 points there: constants, destructive booleans, language limits. SolidCraft had user parameters in round 1 and not in round 2. OpenSCAD scores 100 % in rounds 1 and 2 and 85 % in round 3.
6. **On everyday prompts, the agent decides more than the tool** (observed, round 3). All four runs arrive at nearly the same designs:
   - two spice trays, because 6 x 45 mm does not fit the 256 mm bed
   - conical spigot and socket on the adapter
   - SD cards standing in slots
   - a twisted wavy planter

## Learnings for openscad-mcp-v2

### What works and should stay (observed, all rounds)

- `analyze_design` with `variants`: up to four poses per call for collision, stop and meshing checks. Every agent named it a key tool.
- `measure_design`: exact gaps, walls and openings as numbers. One round-3 agent called it "the most valuable check". It found thread phases, a misplaced chamfer and every clearance in the specs.
- `export_design` with `parts: true`: all parts in one call, with size, bed contact and closedness.
- Guideline recipes: threads, gears, print-in-place hinge, snap lid and `rounded_extrude` worked on the first try, and threads ran without iteration in every round.
- Speed: renders in 0.1-2 s, also with gears and threads. Fastest agent time in rounds 2 and 3, fewest failed calls.
- Parametric code: commented parameters at the top, Customizer groups, a `part` parameter, `set_parameters`.

### What to improve, ranked

| # | Item | Evidence | Rounds |
|---|---|---|---|
| 1 | **Assemblies in the position of use.** Every agent writes `show`/`part` branches only to export `asm_*` files; `parts: true` gives print positions only; one round-3 run spent its only correction round on exporting the lid screwed on. A pose per part, and print parts, plate and asm files in one export, would save 2-4 calls per model. | observed | 2, 3 |
| 2 | **Touching vs. overlapping.** A union of pairs reports contact faces as a volume. "Touching only" is decided by bounding-box extent, and in round 3 it came with a halved bounding box. Agents build pair selectors by hand. Needed: per pair, overlap volume, a "touching" status by volume, minimum gap. | verified | 1, 2, 3 |
| 3 | **Closedness from the mesh, not the CSG tree.** `closed_solid` is `null` for a single extrusion, `rotate_extrude` or BOSL2 polyhedron. Edges shared by 4 or 6 faces pass as closed: 5 of 20 OpenSCAD plates in round 2, about a quarter of the printability points lost there. | verified | 1, 2, 3 |
| 4 | **Measure against the user's objects.** Every failed hidden check in round 3, for both servers, was a fit to a real object: a hook wider than the cable, a clamp narrower than the desk. The agents model those objects as `%` placeholders, but `measure_design` ignores them, and sections (render mode only) do not show them. | observed; the fix is inferred | 3 |
| 5 | **Parameter stress test.** Parametrics fell to 85 % in round 3: the adapter cones were absolute numbers (another tube size fires an `assert`), and one planter did not follow a larger pot. A call that varies each parameter and reports dead parameters, firing `assert`s and thin walls would show this. | observed | 3 |
| 6 | **Overhang noise and the chamfer recipe.** The `rounded_extrude` chamfer is stacked offsets, so it has tiny horizontal ledges. `analyze_design` reports them as overhangs, and so did the benchmark's own measure: in round 3, all of OpenSCAD's scored overhang area except 0.7 mm² lies less than 1.3 mm above the bed, about 8 printability points per run. Also: thread flanks are flagged like real problems, overhangs are reported per plate rather than per part, and there is no cheap comparison of print orientations. | verified | 1, 2, 3 |
| 7 | **BOSL2 traps without a warning:** automatic profile shift below 17 teeth and in the planetary solver, undocumented tooth phase and helix hand, a user function shadowing a BOSL2 name (`cumsum`), `ycyl` ignoring `orient`, threads longer than asked. | observed | 1, 2 |
| 8 | **Export names.** Exports with `params` get a hash suffix; agents copy and rename by hand. | verified | 2, 3 |
| 9 | **Axis views of assemblies.** `top` shows parts standing on a plate in the same shade as the plate, so they look missing. | verified | 1, 2 |
| 10 | **Small items:** sections in preview mode with placeholders; no blanket warning for asm exports below z = 0; parts and plate in one export; a `save_to` path for images. | observed | 1-3 |
| 11 | **Token cost.** More tokens than Blender and forma in round 1, and more than build123d, Blender and forma in round 2 (568k per run); fewer than build123d in round 3. Suspects: every fact sent as JSON and as prose, long `export_design` messages, 30k characters of guidelines, many images. Measure per-tool result sizes before changing anything. | inferred | 1, 2 |
| 12 | **Design checklists in the guidelines.** The judge is the largest single loss in every round: 10 of 33 points lost in round 1, 35 of 89 in round 2, 27.5 of 51.6 in round 3. A finishing list (edges, fillets, lead-in and elephant-foot chamfers) and an everyday-part list (what holds the content, end stops, grip zones, material use) might help; whether guideline text moves a judge score is untested. | inferred | 1, 2, 3 |

## Learnings about the other servers (observed)

- **build123d (`cad_run`).**
  - Strengths: a real B-rep kernel (threads, involutes, helices, clean fillets), an automatic gap check on every run, good example scripts and fit guidance. Best judge marks in rounds 1 and 3.
  - Weaknesses:
    - the slowest server in every round
    - one STL per run
    - every change resends the whole script
    - thread booleans can fail silently
    - pair checks skip pairs under a time budget
    - strict wording rules in its `use()` declarations
- **Blender.**
  - Strengths: full Python, a fast and robust Manifold boolean, a whole model in 1-3 calls, the smoothest free-form surfaces.
  - Weaknesses:
    - no CAD semantics and no measuring tool
    - constants instead of parameters
    - mesh defects on 8 of 20 plates in round 2 (a concave triangulation broke gear faces without any check noticing)
- **SolidCraft.**
  - Strengths: parametric B-rep CAD with a feature tree, exact collision and distance checks, modelled threads.
  - Weaknesses:
    - no render in a headless session
    - no gear or worm generator
    - very large "fine" exports
    - the largest spread between two runs (25.7)
    - no user parameters in round 2
- **forma.**
  - Strengths: fast, few tokens, exact `clearance()` and `section()`.
  - Weaknesses:
    - hard language limits: no list concatenation, no floor or modulo, caps on macro calls, sweep points and cylinder segments
    - booleans on twisted sweeps break meshes
    - `revolve()` closes ring profiles silently
    - 25 failed calls per run in round 2
    - the weakest judge marks

## Learnings about the benchmark itself

1. **One run per server is not enough.** Places 3-5 of round 1 were 25 points apart, within the spread of a single run (up to 25.7 in round 2). Use at least two runs and report the spread.
2. **Write and check the specs like code.** Four spec faults in round 2 hit every server alike:
   - the dovetail closed at both ends
   - a horizontal cable gland and a planet carrier that cannot print support-free
   - a fan spiral too narrow for its outlet

   Work every spec through before the runs: assembly, build volume, support-free orientation.
3. **Fix the hidden checks before the runs and apply them as written.** That keeps round 3 honest, but a strict limit (clamp at least 24.0 mm) also fails a deliberate 2 mm preload. Write the intent next to each limit.
4. **Validate the measurement on known cases first:** a body that must collide, one that only touches, a print-in-place part. All corrections in this benchmark came from meshes the scripts had not met before (memory limits, edges with 4 faces, a tongue cut by an outlet). Make every correction before scoring, and apply it to all runs.
5. **Set the overhang threshold above the first layers.** A 0.2 mm threshold counts bottom-chamfer steps as overhangs (verified in round 3). Use one or two layer heights.
6. **Score the judge on uniform renders only,** and use the in-use view. Round 3's contact sheets (plate, use pose from the front and from the back) worked better than separate images. A remark on "unclean mesh edges" in round 3 turned out to be render highlights; check judge remarks against the mesh.
7. **Record agent effort from the harness, not from the agent.** Agents' own timestamps per model were unreliable; tokens, time and tool uses from the sub-agent report were not. Count server calls from the logs only.
8. **Rule breaches happen.** 6 of 20 build agents in round 2 and one in round 3 used Bash beyond the allowed commands (`sed`, `cat`, `python3`) on their own files. None changed a model; log them anyway.
9. **Nothing was printed.** Clamping force, snap fits, thread running, seals and print-in-place release are judged from geometry and slicing only. A print of the top results would close that gap.
