/** OpenSCAD language reference in short form. Ported from vibecad's common reference block. */
export const OPENSCAD_REFERENCE = `# OpenSCAD in short

## Core ideas

- OpenSCAD is declarative: statements end with semicolons, variables are set once per scope (the last assignment in a scope wins, for the whole scope).
- **Modules** create geometry and can take children; **functions** return values.
- Transformations apply to what follows them, and chains read right to left: \`translate(a) rotate(b) cube(c);\` rotates first, then moves.
- Units are millimetres and degrees.

## Syntax

- Variables: \`width = 40;\`  Conditional: \`x = cond ? a : b;\`  Function: \`function half(x) = x / 2;\`
- Module: \`module peg(d, h) { cylinder(d = d, h = h); }\`  Children: \`module ring() { rotate_extrude() children(); }\`
- Operators: \`+ - * / % ^\`, \`< <= == != >= >\`, \`&& || !\`
- Constants: \`PI\`, \`undef\`, \`true\`, \`false\`
- Special variables: \`$fn\` (fragments per circle), \`$fa\`, \`$fs\`, \`$preview\` (true in the preview, false in a full render), \`$children\`
- Modifier characters before an object: \`#\` highlight, \`%\` transparent and not part of the model, \`!\` show only this, \`*\` disable. Remove them before exporting.

## Shapes

- 3D: \`cube([x, y, z], center = false)\`, \`sphere(d = …)\`, \`cylinder(h = …, d = …, center = false)\`, cone \`cylinder(h = …, d1 = …, d2 = …)\`, \`polyhedron(points, faces)\`
- 2D: \`square([x, y], center)\`, \`circle(d = …)\`, \`polygon(points)\`, \`text("abc", size = 8, halign = "center", valign = "center")\`
- 2D to 3D: \`linear_extrude(height, twist, scale, center)\`, \`rotate_extrude(angle)\` (the 2D profile lies in +X)
- 2D helpers: \`offset(r = …)\` rounds outwards, \`offset(delta = …, chamfer = true)\`, \`projection(cut = true)\`

## Transformations and booleans

- \`translate([x, y, z])\`, \`rotate([x, y, z])\`, \`rotate(a, [vx, vy, vz])\`, \`scale([x, y, z])\`, \`mirror([x, y, z])\`, \`resize([x, y, z])\`, \`color("red")\`
- \`union()\`, \`difference()\` (first child minus all others), \`intersection()\`
- \`hull()\` wraps its children in a convex skin: the cheap way to rounded and tapered bodies.
- \`minkowski()\` rounds every edge but is slow; keep \`$fn\` low on the rounding sphere.

## Rounded and chamfered bodies without a library

\`\`\`scad
// Box with rounded vertical edges
module rounded_box(size, radius) {
  linear_extrude(size.z, convexity = 4) offset(r = radius) offset(delta = -radius) square([size.x, size.y], center = true);
}

// Chamfered top edge on a cylinder
module chamfered_cylinder(d, h, chamfer) {
  cylinder(d = d, h = h - chamfer);
  translate([0, 0, h - chamfer]) cylinder(d1 = d, d2 = d - 2 * chamfer, h = chamfer);
}

// Countersunk screw hole, pointing down from z = 0 (subtract it)
module countersunk_hole(d, head_d, depth) {
  translate([0, 0, -depth - 0.5]) cylinder(d = d, h = depth + 1);
  translate([0, 0, -(head_d - d) / 2]) cylinder(d1 = d, d2 = head_d, h = (head_d - d) / 2 + 0.01);
}
\`\`\`

## Loops and lists

\`for\` creates one object per value; it does not iterate a variable.

\`\`\`scad
for (i = [0 : count - 1]) translate([i * spacing, 0, 0]) peg();          // row
for (a = [0 : 360 / count : 359]) rotate([0, 0, a]) translate([r, 0, 0]) peg(); // circle
for (p = [[0, 0], [15, 10], [30, 5]]) translate(p) peg();                // given positions
for (x = [-1, 1], y = [-1, 1]) translate([x * dx, y * dy, 0]) peg();     // four corners
\`\`\`

- Lists: \`v = [1, 2, 3];\`, \`v[0]\`, \`v.x\`, \`len(v)\`, \`concat(a, b)\`
- Comprehensions: \`[for (i = [0 : 10]) i * 2]\`, \`[for (i = v) if (i > 0) i]\`, \`[each a, each b]\`
- \`if (cond) { … } else { … }\`, \`let (a = 1) …\`, \`intersection_for(i = …)\`

## Functions

- Maths: \`abs sign sin cos tan asin acos atan atan2 floor ceil round sqrt pow exp ln log min max norm cross\` (angles in degrees)
- Strings: \`str(a, b)\`, \`len\`, \`chr\`, \`ord\`, \`search\`
- Type tests: \`is_undef is_num is_bool is_string is_list is_function\`
- Debugging: \`echo("label", value);\` appears in the tool results; \`assert(cond, "message");\`

## Files

- \`include <file.scad>\` runs the file as if pasted; \`use <file.scad>\` imports only its modules and functions.
- \`import("part.stl")\` loads a mesh from the design's folder.`;
