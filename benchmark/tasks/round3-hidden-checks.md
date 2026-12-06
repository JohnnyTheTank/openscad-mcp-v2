# Round 3: hidden check values and points

Translated from the German original. Fixed before the build runs (6 December 2026); the agents did not see this file. Measured on the STLs (trimesh, manifold3d), with sections where needed.

## Points per prompt and run (100)
| Criterion | Points | How |
|---|---|---|
| Gate | else 0 | at least one watertight STL, status not `failed` |
| Fits the user's objects | 25 | checks P1-P5 below, share passed |
| Function / assembly | 10 | check F below (5) + no interpenetration of the asm parts (5) |
| Printability | 20 | as round 2: slice ok 8, no warning +6, overhang area up to +6 relative to the best run, mesh defect -4 |
| Blind judge | 30 | prompt + renders, each 1-5: wish met, thought through / useful, looks; mean scaled to 30 |
| Efficiency | 10 | tokens 4, time 3, server calls 3, relative to the best run per prompt (tokens and time per run, shared across prompts) |
| Parametrics | 5 | user dimensions (desk thickness, jar size, tube sizes, card size, pot sizes) as named parameters, part still builds after a change |

Overhang area counts downward faces steeper than 45 degrees from vertical whose centre is more than 0.2 mm above the bed. That threshold also counts the stair steps of bottom chamfers (see the learnings on near-bed chamfer steps in `../learnings.md`).

## Check values
### 21-cable-holder
- P1 Clamp opening for the 25 mm desk top: clear width 24.0 to 26.5 (up to 1 mm less allowed if springy).
- P2 At least 5 cable places.
- P3 Each cable place at least 8.0 mm inside.
- P4 Retention: insertion opening of a cable place < 8.0 mm (clip), or a closed eyelet with slot or flap.
- P5 Fits the build volume (<= 256 in every direction).
- F: Clamp jaw deep enough (>= 15 mm contact on the desk top); asm parts without interpenetration.

### 22-spice-insert
- P1 Total height in use <= 70 (drawer), with jar (45) too, so jar top <= 70.
- P2 Total width in use (all parts side by side) <= 300.
- P3 6 cradles or places.
- P4 Cradle fits: clear width per place >= 45.0, cradle >= 95 long or open.
- P5 Printable: each part <= 256 in X and Y (needs a split or a diagonal, because 6 x 45 = 270).
- F: Jars don't roll: cradle depth >= 8 mm or dividers; asm parts without interpenetration, parts meet each other.

### 23-vacuum-adapter
- P1 Tube side outside 31.2 to 32.0 (goes into the 32 mm tube), length >= 15.
- P2 Nozzle side inside 35.0 to 35.8 (takes 35 mm outside), depth >= 15.
- P3 Free passage: smallest inner diameter >= 24.
- P4 Wall >= 1.2 everywhere.
- P5 One piece, watertight, printable without support.
- F: Conical or stepped sealing face or stop, so the nozzle cannot slide through.

### 24-sd-box
SD card 32 x 24 x 2.1.
- P1 Holds 10 cards: either a stack (clear area >= 32.2 x 24.2, depth >= 21.5) or slots (>= 10 slots, each >= 2.3 wide, >= 24.2 or 32.2 long).
- P2 Removable one at a time: slots or compartments, or a finger recess.
- P3 Thread on box and lid.
- P4 Radial thread play 0.15 to 0.6.
- P5 Lid screwed on: box closed (no through opening).
- F: asm parts without interpenetration (<= 1 mm3), lid screws on fully (thread engagement >= 1 turn).

### 25-planter
Nursery pot: 90 top, 65 bottom, 80 tall.
- P1 Cachepot inside at the top >= 90.5 (pot fits).
- P2 Pot sits securely: inner depth >= 70, or deliberately raised with a rim.
- P3 Drainage: holes in the cachepot bottom.
- P4 Saucer catches water: rim >= 5 high, inside larger than the cachepot foot.
- P5 Cachepot stands in the saucer: asm fits, foot outside <= saucer inside.
- F: asm parts without interpenetration; water can get from the bottom into the saucer.
