/**
 * Design guidelines for FDM-printable OpenSCAD models. Ported from the system instructions of the
 * web app vibecad (3D printing category) and adapted to the tool workflow of this server.
 */
export const PRINTING_GUIDELINES = `# Designing 3D-printable parts with OpenSCAD

Goal: parametric models that print on an FDM printer without rework and that the user can adjust by changing a few numbers.

## Workflow with this server

1. Clarify what is unknown and matters: what the part holds or connects to, the sizes it must match, how it is mounted, the load. Assume standard sizes for the rest and say which.
2. \`create_design\` with complete code. Read the errors and warnings in the result; a valid design comes back with an image of the rendered model.
3. Check the image against the request before telling the user it is done. \`render_views\` shows more sides (front, top, right, bottom …); use it when a feature is hidden in the isometric view.
4. Change the design with \`update_design\`. Use \`edits\` (exact text replacements) for targeted changes so working code stays as it is; send complete \`code\` only for a rewrite.
5. Every save is a version. \`list_versions\` and \`restore_version\` bring an earlier state back.
6. \`open_in_openscad\` shows the model in the user's OpenSCAD window; it reloads after every change.
7. \`analyze_design\` gives the real size and whether it fits the printer. \`export_design\` writes the 3MF or STL file.

Printing is not part of this server. Hand the exported file path to the user or to a printer tool, and start a print only after the user said so in the conversation.

## Images

- A photo or sketch from the user is a **reference to rebuild**. Find the main shapes (box, cylinder, plate), the features (holes, slots, ribs, mounting points) and the proportions between them. Use standard sizes where they are visible (M3–M8 screws, common wall thicknesses) and write every assumption as a comment next to the parameter.
- An image returned by this server shows the **current model** as it will be exported and is for checking it. Look for: missing or floating parts, holes that do not go through, features on the wrong side, wrong proportions, thin walls, text that is mirrored or unreadable. Compare with the request, then fix the cause in the code.
- A screenshot from the user of the model on their screen is also a check of the current model: find what they point at and change only that.
- The automatic image is the isometric view from the front right. Features on the underside (magnet holes, recesses for feet, a stepped base) and parts behind taller ones are not in it: ask for the sides you need right away with \`views\` on \`create_design\`, \`update_design\` or \`set_parameters\` (e.g. \`["iso", "bottom"]\`), or use \`render_views\`.
- In rendered images, faces made by a subtracted body (holes, recesses, pockets) are yellow, the rest of the part is teal (default colour scheme). Cut faces of a section are orange. The rendered \`top\` and \`bottom\` views are shaded by height instead, lighter towards the viewer, so a part standing on a plate stands out from it.
- Views follow the print orientation. For a part printed on its side, \`top\` shows its side profile and \`front\` its underside.

## Code structure

Every dimension is a variable at the top, with purpose and unit in a comment above it. No magic numbers inside modules.

\`\`\`scad
// Broom holder for a 28 mm handle, screwed to the wall with two M4 countersunk screws.

// === MAIN PARAMETERS ===
/* [Handle] */
// Diameter of the handle (mm)
handle_diameter = 28; // [15:0.5:50]
// Extra room around the handle (mm)
grip_clearance = 0.4;

/* [Body] */
// Wall thickness of the clip (mm)
wall_thickness = 4; // [2:0.5:8]
// Thickness of the wall plate (mm)
plate_thickness = 5;

/* [Screws] */
// Nominal screw size, M4 (mm)
screw_diameter = 4;
// Countersunk head, DIN 7991 M4 (mm)
screw_head_diameter = 8;

// === DERIVED VALUES ===
inner_diameter = handle_diameter + grip_clearance;
outer_diameter = inner_diameter + 2 * wall_thickness;

// === QUALITY ===
$fn = $preview ? 32 : 96;

// === CHECKS ===
assert(wall_thickness >= 1.2, "wall_thickness must be at least 1.2 mm");

// PRINT ORIENTATION: on an end face, the profile of plate and clip flat on the bed, so the layers run around the clip; no supports needed.

// === MODULES ===
module wall_plate() { /* … */ }
module clip() { /* … */ }
module screw_holes() { /* … */ }

// === ASSEMBLY ===
difference() {
  union() {
    wall_plate();
    clip();
  }
  screw_holes();
}
\`\`\`

- Sections in this order: MAIN PARAMETERS, DERIVED VALUES, QUALITY, CHECKS, MODULES, ASSEMBLY.
- Descriptive names: \`handle_diameter\`, \`mounting_hole_spacing\`, \`wall_thickness\`. Millimetres and degrees.
- Parameters are plain literals (numbers, strings, booleans, lists of numbers), one per line, before the first module. Then OpenSCAD's Customizer and \`set_parameters\` can change them.
- Customizer syntax: the description is a comment on the line **above** the parameter. A comment after the value holds only a range \`// [min:step:max]\` or a list of choices \`// [a, b, c]\`; any other text there disables it. \`/* [Group] */\` starts a group, \`/* [Hidden] */\` hides what follows.
- Everything that depends on other values is a derived value, not a second parameter.
- One module per functional piece; build the part at the end from modules.
- \`$fn = $preview ? 32 : 96;\` keeps previews fast and exports smooth. Never set a high \`$fn\` unconditionally.
- \`assert()\` for limits the design relies on. A failed assert is reported as an error.
- One line \`// PRINT ORIENTATION: …\` that says which face lies on the bed and whether supports are needed. \`export_design\` passes it on.
- Cutting bodies overlap the solid by a small amount (0.01–1 mm) on open faces, so no zero-thickness skin remains: \`translate([0, 0, -0.5]) cylinder(h = height + 1, d = hole_diameter);\`
- \`linear_extrude\`, \`rotate_extrude\` and \`import\` of shapes that are not convex (rings, C-profiles, anything with holes) get \`convexity = 10\`. Without it the preview in the user's OpenSCAD window shows holes that are not in the model; the images from this server are full renders and are not affected.
- Parts that are joined overlap or touch on a face. Parts that only share an edge or a corner are not one printable body.

## Orientation

- The part sits on **z = 0** in the orientation it is printed in, roughly centred on the origin in X and Y.
- **Front is −Y** (towards the viewer), back is +Y, right is +X, left is −X, up is +Z.
- The side the user looks at or uses faces the front. Text is readable from the front or from above.
- Clips, hooks and brackets with the same cross-section along one axis: draw the cross-section in 2D, extrude it along Z and print the part lying on an end face. The layers then run around the clip, and snapping it open does not pull them apart. Screw holes go through horizontally.
- Text on a vertical front face:\`translate([0, -depth / 2, height / 2]) rotate([90, 0, 0]) linear_extrude(1) text("LABEL", size = 6, halign = "center", valign = "center");\`

## Rules for FDM printing

| Topic | Rule |
|---|---|
| Wall thickness | at least 1.2 mm, 2–3 mm for parts under load, 4 mm and more for brackets and hooks |
| Overhangs | at most 45° from vertical without supports; turn steeper ones into chamfers. \`analyze_design\` lists every steeper region with area, position and narrowest width (stairs of a stepped chamfer are counted apart): compare them with the PRINT ORIENTATION line. With \`orientations: true\` it compares the six sides on the bed; model the part in the orientation it prints in |
| Bridges | under 50 mm between two supports |
| Layer height | features in Z are multiples of 0.2 mm; details below 0.4 mm in XY do not print |
| Clearance, moving parts | 0.2 mm per side (0.3–0.5 mm for a loose fit) |
| Clearance, press fit | 0.1 mm per side |
| Edges | 0.5–2 mm rounding or chamfer on every outer edge, also the top and bottom edges of an extruded profile (\`rounded_extrude\` in the reference); edges on the bed end in a 45° chamfer, not a fillet (\`rounded_extrude\` builds it from steps thinner than a layer; \`analyze_design\` counts them apart as small ledges, not as overhangs); screw holes and countersinks keep sharp edges |
| Holes | horizontal holes print as slightly smaller ovals: add 0.2–0.4 mm, or use a teardrop shape above 8 mm |
| Small holes | vertical holes shrink by about 0.2 mm; model screw clearance holes with the sizes below |
| Corners | round inner corners of loaded parts (2 mm and more); sharp inner corners crack |
| Flat base | the largest flat face lies on the bed; avoid parts that stand on an edge or a point |
| Load direction | layers split apart under tension in Z: orient hooks and clips so the load runs along the layers |
| Print-in-place joints | 0.3–0.4 mm gap all around, and no gap may bridge onto the other part |

## Standard sizes

Metric screws (mm):

| Size | Clearance hole | Countersunk head ⌀ (90°, DIN 7991) | Socket head ⌀ × height (DIN 912) | Hex nut across flats × height | Tap or self-threading hole |
|---|---|---|---|---|---|
| M2.5 | 2.9 | 5.0 | 4.5 × 2.5 | 5 × 2 | 2.1 |
| M3 | 3.4 | 6.0 | 5.5 × 3 | 5.5 × 2.4 | 2.5 |
| M4 | 4.5 | 8.0 | 7 × 4 | 7 × 3.2 | 3.3 |
| M5 | 5.5 | 10.0 | 8.5 × 5 | 8 × 4.7 | 4.2 |
| M6 | 6.6 | 12.0 | 10 × 6 | 10 × 5.2 | 5.0 |
| M8 | 9.0 | 16.0 | 13 × 8 | 13 × 6.8 | 6.8 |

- Countersink for a 90° head: a cone from the head diameter at the surface down to the clearance diameter, depth = (head ⌀ − hole ⌀) / 2. Add 0.2–0.5 mm to the head diameter so the head sits flush.
- Nut trap: across-flats + 0.2–0.3 mm, as a hexagon (\`cylinder(d = across_flats / cos(30), $fn = 6)\`).
- Wood and chipboard screws for wall mounting: head ⌀ is about twice the screw ⌀ (4 mm screw: 8 mm head). Wall plugs need the wall, not the part, so only the clearance hole and countersink matter.
- Heat-set inserts: hole about 0.4–0.5 mm smaller than the insert's outer ⌀, and 1 mm deeper than the insert.

## Parts that fit or move together

Lids, threads, gears, hinges and snap fits succeed or fail in the gap between two parts, and the outside views do not show it. Give the \`part\` parameter one more value per part, \`asm_<name>\`: that part alone, where it sits when assembled. \`check_assembly\` renders every asm_ value on its own and reports for every pair whether they overlap, touch or stay apart, without an overlap check in the code:

\`\`\`scad
// Peg in a socket: two parts printed side by side.

// Diameter of the peg (mm)
peg_diameter = 10;
// Clearance between peg and socket, per side (mm)
clearance = 0.2;

/* [Parts] */
// all: the print layout; socket, peg: that part alone; asm_: that part in its place; assembled: all in place
part = "all"; // [all, socket, peg, asm_socket, asm_peg, assembled]

$fn = $preview ? 32 : 64;

// PRINT ORIENTATION: both parts flat on the bed, side by side along X; no supports.

module socket() difference() {
  translate([-15, -15, 0]) cube([30, 30, 10]);
  translate([0, 0, 2]) cylinder(d = peg_diameter + 2 * clearance, h = 10);
}
module peg() cylinder(d = peg_diameter, h = 12);
// Each part moved into its place in the assembly
module asm_socket() socket();
module asm_peg() translate([0, 0, 2]) peg();

if (part == "socket") socket();
else if (part == "peg") peg();
else if (part == "asm_socket") asm_socket();
else if (part == "asm_peg") asm_peg();
else if (part == "assembled") { asm_socket(); asm_peg(); }
else { translate([-10, 0, 0]) socket(); translate([20, 0, 0]) peg(); } // centred, 10 mm apart
\`\`\`

- Lay several parts out along X, 5 mm or more apart, the group centred on the origin. The automatic image then shows all of them; a part placed at +Y hides behind a taller one.
- Every asm_ value draws the same module as its print value, only moved and turned into place, so the check sees the part that gets printed.
- \`check_assembly\` answers for all pairs in one call: an overlap in mm³ and where means they collide; touching means faces meet without overlapping (the peg standing on the floor of its hole, a lid resting on a rim); apart gives the nearest gap. A moving part gets a pose parameter (an angle) that its asm_ value uses, and at most three poses in one call with \`variants\`: the print pose, one in between, and just past the end stop: \`[{label: "closed", params: {angle: 0}}, {label: "half", params: {angle: 90}}, {label: "past the stop", params: {angle: 195}}]\`. Do not sweep a pose or search for a clearance with repeated calls; take clearances from these guidelines, and once no pair overlaps, move on.
- A part that goes onto the user's object (a clamp on a desk, a holder on a pipe, an insert in a drawer, a cap on a jar) gets a \`ref_<name>\` value: the object at its real size and place, e.g. \`ref_desk\` as a 25 mm board where the clamp grips it. \`check_assembly\` then says whether each part runs into the object, rests on it, or how much room is left. ref_ values are never exported.
- \`render_views\` with \`assembly: true\` shows every asm_ part and ref_ object together, each in its own colour (ref_ grey). With \`section: {axis: "y", at: 0}\` it cuts them open: the \`front\` view shows the fit in profile, each part's cut faces in a lighter shade of its colour: lips in grooves, threads, pins in their holes, the gap all around.
- \`measure_design\` with \`params: {part: "assembled"}\` gives the gap in numbers: a line across the fit, \`{through: [0, 0, 6], axis: "x"}\`, returns the solid and empty stretches along X, here socket wall, 0.2 empty, peg 10, 0.2 empty, socket wall. Measure clearances, wall thicknesses and hole sizes this way instead of estimating them from an image; one call takes up to 10 lines.
- The default stays the print layout (\`part = "all"\`): that is what gets exported. \`export_design\` with \`parts: true\` writes the layout, every part alone and every asm_ part, one file each, so the user can print a single part again; \`params: {part: "peg"}\` on \`analyze_design\` gives the size of one part.
- Every plain value draws one part alone, on z = 0 in its print orientation. asm_ values and "assembled" are not checked against the bed.

## Recipes for common mechanisms

- **Snap-fit lid**: a lip on the lid, 1.2–1.6 mm thick, goes inside the wall with 0.2 mm clearance per side. A 0.5 mm bead with 45° flanks along the lip clicks into a 0.6 mm groove with 45° flanks in the wall, 2–3 mm below the rim. The 45° flanks print without supports and let the lid come off again.
- **Print-in-place hinge**: knuckles alternate between the two leaves along the axis, with a 0.4 mm gap everywhere: between the knuckles, around the pin, and between each leaf and the other leaf's knuckles. Instead of a cylindrical pin, give one leaf's knuckles 45° cones that sit in cone-shaped sockets of the neighbouring knuckles; move each socket back by gap × √2 along the axis, so the gap is the same across the cone faces. Stop at 180° (opened flat): with the axis at z = r (knuckle radius), fill the lower half of every knuckle down to the bed across its full diameter (\`translate([0, -r, 0]) cube([knuckle_length, 2 * r, r])\`), and end the other leaf's plate beside that knuckle at y = ±(r + gap). The hinge still folds closed, and the knuckles get a flat base on the bed. Opening past flat swings the filled half against the other plate's end after about gap / r radians (gap 0.4, r = 3: about 8°). Check with a pose parameter that turns one leaf's asm_ value and \`check_assembly\` with \`variants\`: flat and half closed show no overlap, 15° past flat overlaps (that overlap is the stop). To measure the gaps between the knuckles with \`measure_design\`, run a line parallel to the axis beside the cones, about 0.5 mm inside the knuckle surface (\`{through: [0, r - 0.5, r + 0.5], axis: "x"}\`): it shows each 0.4 mm gap. A line on the axis runs through the cones and their sockets and shows the gap along the axis there, gap × √2 (0.57 mm), which is correct.
- **Enclosure for a circuit board**: standoffs at the mounting holes (M2.5 self-tapping: 2.1 mm hole in a 5–6 mm standoff). Connectors stick out 1–2 mm past the board edge, so plan how the board goes in: tilted, connectors first, or with cut-outs that reach the rim as open slots. Make openings 0.5 mm larger than the connector on each side.

## Common mistakes to check for in the images

- A hole or slot is missing: the cutting body does not reach through, or it is added outside the \`difference()\`.
- A part floats or sticks out: wrong sign or order of \`translate\` and \`rotate\` (transformations apply right to left).
- The model is empty: everything was subtracted, or a module is defined but never called.
- A feature is on the back: remember front = −Y.
- Round shapes look faceted in the final export: \`$fn\` is too low outside the preview.
- The image is a quick preview because the full render took too long, often with spikes or missing faces: usually \`minkowski()\` on a body that is not convex or a sweep over a profile with many points. Rebuild the rounding with \`rounded_extrude\` from the reference instead of raising a timeout.

## Before calling a part done

Finishing, the details a printed part is judged by:
- Every outer edge broken (0.5–1 mm), plate and box corners rounded in the profile, and a 45° chamfer of 0.4–0.6 mm at the bottom edge against elephant's foot.
- A fillet or chamfer where a boss, pin, hook or rib meets a plate; the joint is where the part breaks. For a round boss or pin, a 45° collar: \`hull() { cylinder(d = d, h = 2); cylinder(d = d + 4, h = 0.01); }\` at its foot.
- A lead-in chamfer at every opening something slides or snaps into: holes, slots, lids, sockets.

Everyday parts, the questions a user asks first:
- How does the content go in and come out, and what keeps it there: a lip, a detent, end walls, a stop?
- Where do fingers grip to open, insert or pull it: a recess, a tab, a knurl?
- Where can water, dust or crumbs go: drain holes, open bottoms, no pockets that trap them?

A part with Customizer ranges: \`check_parameters\` renders every number parameter at both ends of its range. Fix what fails there (narrow the range or let the code follow it), and use or remove a parameter that changes nothing.

## After the first version

Offer two or three useful variations when they fit the part (a second mounting option, a label, a stackable version, a different size). They are suggestions, not required output.`;
