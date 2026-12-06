# A/B test round 2 - specification of the 10 complex models

Translated from the German original the agents received. Model ids are English here; the harness and the run folders use the original German ids (`../data/model-ids.json`).

Applies to every model:
- Dimensions in mm. Material PLA, printer Bambu Lab A1 (build volume 256 x 256 x 256), 0.4 mm nozzle.
- Every part prints without support and lies on z = 0 in its print orientation. The agent picks the print orientation unless stated otherwise.
- The geometry of every part must be watertight (manifold).
- Coordinates: front is -Y, right is +X, up is +Z.
- Clearance between parts that move or are fitted together: 0.3 mm per side (radial, or per flank) unless stated below. Print-in-place gaps: 0.4 mm.

**Output per model (required):**
1. Every part as its own STL in print orientation on z = 0: `<part>.stl` (part names per model).
2. All parts side by side (at least 5 mm apart) as the print plate `plate.stl`. A part that occurs several times is on the plate that many times.
3. **New in round 2: every part in its assembled position** as `asm_<part>.stl`, all in the same coordinate system, as the finished product is put together. Repeated parts one by one: `asm_planet_1.stl`, `asm_planet_2.stl` and so on. The assembly must not interpenetrate anywhere; parts meant to touch may touch.
4. Print-in-place models (18, 19) are a single printed part; there `asm_<part>.stl` is the same geometry as the plate.

---

## Level 5 - complex

### 11-gridfinity - Gridfinity bin 2 x 2 x 6 with baseplate (2 parts)
Grid 42. The bin covers 2 x 2 cells, outside 83.5 x 83.5, outer radius of the vertical edges 3.75.
- **Foot per cell** (4 separate feet): top outline 41.5 x 41.5 (radius 3.75), profile from bottom to top: 0.8 chamfer 45 deg, 1.8 vertical, 2.15 chamfer 45 deg. Total foot height 4.75, so the bottom outline is 35.6 x 35.6.
- **Body**: underside of the body on the top of the feet (z = 4.75); top of the wall at z = 42 (6 units of 7). Wall 1.2, inner floor at z = 7. On top a **stacking lip** 4.4 high above z = 42, whose inner profile takes a Gridfinity foot (same profile as the foot, mirrored inwards, top edge flush with the outer wall).
- **Baseplate**: 2 x 2 cells, outside 84 x 84, outer radius 4. One pocket per cell with the counter-profile of the foot: top 42 x 42, profile from top to bottom 2.15 chamfer, 1.8 vertical, 0.7 chamfer; pocket depth 4.65. Below that a continuous floor 2.6 thick (total plate height 7.25). Per cell 4 magnet holes 6.5 diameter x 2.4 deep, downwards from the pocket floor, on the corners of a 26 x 26 square around the cell centre.
- Assembled: the bin stands in the baseplate, the four feet in the four pockets.
- Parts: `bin`, `baseplate`.

### 12-enclosure - Enclosure with hinged lid and cable gland (4 parts)
- **Case** outside 100 (X) x 70 (Y) x 45 (Z), wall 2.5, floor 2.5, open at the top, vertical outer edges with radius 3.
- **Lid** 100 x 70 x 5, lies flush on the case when closed (total height closed 50). A centring rim around the underside of the lid (2 high, 1.2 thick) fits into the opening with 0.3 clearance.
- **Hinge** on the rear long edge (+Y): 2 hinges at x = +-30, 5 knuckles each (case and lid alternating), knuckle outer diameter 8, bore 3.4, one continuous **separate pin** 3 mm diameter per hinge, length = hinge width + 2 (so one part `pin`, assembled twice). The lid must open by at least 110 deg.
- **Cable gland** in the right end wall (+X), centred in Y, axis at z = 20: a spigot on the outside with external thread M20 x 1.5 (metric 60 deg profile), thread length 12, bore 12 through spigot and wall. The thread continues into 6 clamping fingers (length 8, wall 1.5, slots 1.5 wide), inner diameter 12.
- **Gland nut**: internal thread M20 x 1.5 with 0.3 radial clearance, thread depth 12, inside a cone (30 deg per side) that squeezes the clamping fingers to 8 mm diameter as the nut is screwed on. Cable passage 8 mm diameter. Outside a hexagon, 27 across flats.
- Assembled: lid closed, both pins in the hinges, nut screwed on until the cone just touches the fingers.
- Parts: `case`, `lid`, `pin`, `gland_nut`.

### 13-vise - Mini vise (4 parts)
- **Base**: bed 90 (X) x 40 (Y) x 12 (Z). At the left end (-X) a fixed jaw 12 (X) x 40 x 25 above the bed. At the right end (+X) a nut block 10 (X) x 30 x 22 above the bed with **internal thread Tr12 x 3** (trapezoidal 30 deg), axis parallel to X at z = 12 + 11 = 23, centred in Y.
- **Guide**: dovetail slot over the whole bed length between fixed jaw and nut block, centred in Y, slot width 14 at the surface, 20 at the bottom, depth 5 (60 deg flanks).
- **Sliding jaw** 12 (X) x 40 x 25 above the bed, with a matching dovetail tongue (0.3 clearance per flank and at the bottom). On its right side a recess 6.6 diameter x 4 deep for the spindle tip.
- **Spindle**: Tr12 x 3, thread length 50, at the left tip a spigot 6 diameter x 4 (engages the recess of the sliding jaw), at the right end a hexagon 8 across flats x 12. Print the spindle standing (axis vertical).
- **Handle**: knurled knob 30 diameter x 12 with a hexagon socket 8 across flats (0.2 clearance), 10 deep.
- Jaw opening when assembled: 20 mm between fixed and sliding jaw.
- Parts: `base`, `jaw`, `spindle`, `handle`.

### 14-ball-joint - Ball joint with clamping nut (3 parts)
- **Ball**: ball 20 mm diameter on a stem 8 mm diameter, ball centre to stem end 35. At the stem end a flange 30 diameter x 4.
- **Socket**: base plate 45 diameter x 5 with 3 holes 4.5 mm on a 36 mm bolt circle. On it a cylinder with a spherical socket 20.4 mm (0.2 radial clearance), ball centre 14 above the base plate. The socket rim is split by 4 slots (1.5 wide, 12 deep, from the top) into 4 fingers; on the outside of the fingers an **external thread M30 x 2**. Top opening 17 mm, so the ball clips in and is held.
- **Clamping nut**: internal thread M30 x 2 with 0.3 radial clearance, hexagon 36 across flats, height 12. On top a cap with a 16 mm opening, so the stem can swing +-20 deg.
- Assembled: ball in the socket, stem pointing straight up, nut screwed on.
- Parts: `ball`, `socket`, `nut`.

### 15-geneva-drive - Geneva drive (3 parts)
- **Base plate** 100 (X) x 60 (Y) x 4 with two axles 8 mm diameter, 15 high, centre distance 40 (at x = -20 and x = +20, y = 0).
- **Geneva wheel** (on the left axle): 4 radial slots, slot width 6.4, wheel radius 28.28 (= 40 * cos 45 deg), thickness 6, bore 8.4. Between the slots concave locking arcs that fit the locking disc (clearance 0.3).
- **Driver** (on the right axle): locking disc (same plane as the wheel, radius such that it fits the locking arcs with 0.3 clearance, with a relief cut for the wheel engagement), above it a crank arm with a 6 mm pin, crank radius 28.28 (= 40 * sin 45 deg), that engages the slots. Bore 8.4.
- Assembled: wheel and driver on the axles in a position where the pin is just entering a slot; no interpenetration.
- Parts: `base`, `wheel`, `driver`.

---

## Level 6 - very complex

### 16-planetary-gear - Planetary gear 5:1 (4 parts, planet three times)
Involute teeth, module 1, pressure angle 20 deg, face width 8, backlash 0.2.
- **Sun gear** 12 teeth, with an integral input shaft 6 diameter x 12 pointing down.
- **3 planets** 18 teeth each, bore 5.4, at centre distance 15 from the sun, 120 deg apart.
- **Housing** with a **ring gear** of 48 teeth (internal) over the face width, outer diameter 62, floor 3 with a 6.6 mm bore for the input shaft, total height 3 + 8 + 1 = 12.
- **Planet carrier**: disc 42 diameter x 3, above the gears, with 3 pins 5 diameter x 8 pointing down (into the planets) and an output shaft 8 diameter x 10 pointing up.
- Assembled: all gears in mesh without interpenetration, carrier 0.5 above the gears.
- Parts: `housing`, `sun`, `planet` (three times on the plate), `carrier`.

### 17-worm-gear - Worm gear 30:1 (3 parts)
- **Worm**: module 1.5 (axial), single start, lead pi * 1.5 = 4.712, pitch diameter 18, pressure angle 20 deg, worm length 30, a shaft 6 diameter x 15 on both ends. Print the worm standing.
- **Worm wheel**: 30 teeth, module 1.5, pitch diameter 45, width 10, helical with the lead angle of the worm (about 4.76 deg); a throated profile is optional. Bore 6.3.
- **Frame**: base plate 80 (X) x 70 (Y) x 4. Vertical axle 6 mm at (0, 0) for the wheel, up to z = 24, below it a collar 12 diameter x 8 (the wheel sits at z = 12 ... 22). Worm axis parallel to X, at centre distance 31.5 from the wheel (at y = 31.5), height = wheel centre (z = 4 + 8 + 5 = 17). Two bearing blocks at x = +-25 with a 6.4 mm bearing bore. The worm must be insertable (for example bearing blocks open at the top as a U, or split).
- Assembled: wheel on the axle, worm in the bearings, in mesh without interpenetration.
- Parts: `frame`, `worm`, `wheel`.

### 18-roller-bearing - Print-in-place roller bearing (1 part)
Outer diameter 60, bore 20, width 15. Outer and inner ring each at least 4 thick. At least 10 rolling elements (rollers or tapered rollers) between the rings, shaped so they cannot fall out. At least 0.4 gap everywhere between rings and rolling elements. Prints in one piece, lying flat, without support, and turns freely after printing.
- Part: `bearing`.

### 19-energy-chain - Print-in-place energy chain (1 part)
6 identical links, pitch 20, inside 15 wide (Y) x 12 high (Z), wall 2, the chain lies straight along X. Each link is joined to the next by a joint with integral pins and holes (gap 0.4), printed in one piece flat on the bed. Stops limit every joint: straight is one stop, bending upwards up to 30 deg per joint. Crossbars at top and bottom hold the cables (opening the top is not required).
- Part: `chain`.

### 20-radial-fan - Radial fan with volute housing (3 parts)
- **Impeller**: base disc 60 diameter x 2, on it 12 backward-curved blades, height 10, thickness 1.2, from 30 to 60 diameter. Hub 10 diameter x 12 with a bore for a 2 mm motor shaft with a flat (2.1 diameter, flat at 1.6).
- **Volute housing**: inner height 14, wall 2, floor 2. Spiral inner wall: radius 33 at the tongue, growing evenly over 360 deg to 45. Tangential outlet 20 wide x 14 high, 15 long. In the floor a central 8 mm bore for the motor shaft and 2 holes 2.2 mm, 16 apart.
- **Cover**: closes the housing at the top, intake opening 35 mm in the centre, 4 screw holes 3.2 mm in lugs; the housing has 4 pilot holes 2.5 mm for them.
- Assembled: impeller centred in the housing, gap impeller to housing at least 1 everywhere, cover in place.
- Parts: `impeller`, `housing`, `cover`.
