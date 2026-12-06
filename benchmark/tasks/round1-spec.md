# MCP A/B test - specification of the 10 test models

Translated from the German original. Every build agent received the German text unchanged.

Applies to all models:
- Dimensions in mm. Material PLA, printer Bambu Lab A1 (build volume 256 x 256 x 256), 0.4 mm nozzle.
- Every part lies in its print orientation on z = 0. Printable without supports unless stated otherwise.
- Multi-part models: each part as its own STL **and** all parts side by side (at least 5 mm apart) as a print plate `plate.stl`.
- Single-part models: the one STL is also called `plate.stl`.
- The geometry must be watertight (manifold).
- Coordinates: front is -Y, right is +X, up is +Z.

## Level 1 - easy

### 01-calibration-cube - Calibration cube
Cube 20 x 20 x 20. All 12 edges with a 1 mm chamfer. Letters 10 mm high, engraved 0.6 mm deep: "X" on the front (-Y), "Y" on the right side (+X), "Z" on the top.

### 02-cable-clip - Cable holder
Base plate 60 x 15 x 3 (lies flat). On it 3 open clips (C shape, opening upwards) for cables of diameter 6, insertion opening 5 mm wide, clip centres on a 15 mm grid, centred on the plate. Clip wall 1.6. Two countersunk holes for 3.5 mm wood screws (through hole diameter 3.8, countersink diameter 7, 90 degrees) in the two plate ends.

## Level 2 - medium

### 03-phone-stand - Phone stand
Backrest inclined 70 degrees to the horizontal. At the front a ledge with a lip, 12 mm high, for a phone 11 mm thick. Width 70. Footprint depth (extent in Y) at least 90 so it does not tip. At the bottom centre of the ledge/lip a cable passage 12 wide x 8 high for a charging cable. Printable without supports (choose the print orientation yourself, for example lying on its side).

### 04-stacking-box - Stacking box with lid (2 parts)
Box outside 80 x 60 x 40, wall 1.6, floor 1.2, open at the top. Under the floor a stacking foot, 2 mm high, sized so that it fits with 0.3 mm clearance per side into the opening (inner dimension) of an identical box below. Plug lid: plate 80 x 60 x 2 with a surrounding plug rim pointing down (5 mm high) that fits into the opening with 0.3 mm clearance per side. Parts: `box.stl`, `lid.stl` (lid printed with the plug rim pointing up), `plate.stl`.

### 05-broom-holder - Broom holder with snap clamp
Back plate 50 (wide, X) x 40 (high) x 5 (thick) for the wall, with 2 countersunk holes for 4 mm screws (through hole diameter 4.5, countersink diameter 8, 90 degrees), one above the other or placed so that the clamp does not cover them. At the front of the plate a C clamp for a handle of diameter 25: inner diameter 25, wall 4, width 20, wrap about 240 degrees, opening 21 (springs open when the handle is clipped in). Printable without supports.

## Level 3 - hard

### 06-screw-jar - Screw jar with threaded lid (2 parts)
Jar body outer diameter 50, total height 60, wall 2, floor 2. At the top rim an external thread, pitch 3, at least 2 full turns. Lid with a matching internal thread, 0.4 mm radial clearance, lid plate 3 thick, a knurl (grip ribbing) on the outside. Parts: `jar.stl`, `lid.stl` (lid printed with the opening pointing up), `plate.stl`.

### 07-gear-train - Gear train (3 parts)
Base plate 100 x 60 x 4 with two axle pins of diameter 5, 10 high, axle distance 33.75. Two spur gears with involute teeth, module 1.5, pressure angle 20 degrees: gear A 15 teeth, gear B 30 teeth, each 8 thick, bore diameter 5.3. The gears must mesh on the pins. Parts: `base.stl`, `gear15.stl`, `gear30.stl`, `plate.stl` (all three side by side).

### 08-hinge - Print-in-place hinge
Two leaves, each 40 (along the axis) x 30 x 3, printed flat. Hinge with 5 knuckles (alternating between the leaves) and an integrated pin, axis parallel to the bed. 0.4 mm gap everywhere between moving parts. Prints in one piece, without supports, and can move through at least 180 degrees after printing.

## Level 4 - very hard

### 09-twist-vase - Twisted vase
Height 150. Mean diameter: 70 at the base, 90 at 60 % of the height (belly), 60 at the opening, smooth transition. Cross-section: rosette with 7 waves, amplitude 4 mm (radially +/-4). Twisted by 90 degrees over the height. Closed floor 2 thick, wall 1.2, open at the top.

### 10-pcb-enclosure - PCB enclosure with snap lid (2 parts)
For a board 60 x 30 x 1.6 with 4 mounting holes of diameter 2.5 on a 54 x 24 rectangle (centred on the board). Enclosure: wall 2, floor 2, interior with 1 mm of air around the board. 4 standoffs of diameter 6, 5 high, core hole diameter 2.2 for M2.5 screws. 20 mm of air above the top of the board up to the lid. USB-C cut-out 10 x 4.5 (rounded corners) centred in one short end wall, lower edge level with the top of the board. Snap lid with 4 latches that engage in recesses of the wall, and vent slots in the lid. Parts: `case.stl`, `lid.stl`, `plate.stl`.
