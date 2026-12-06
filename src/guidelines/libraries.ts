/** Library notes, built from what is actually installed. Snippets are checked against the libraries. */
import type { LibraryInfo } from "../openscad/info.js";

/** Exported for the smoke test, which renders every snippet with the installed libraries. */
export const NOTES: Record<string, string> = {
  BOSL2: `## BOSL2

\`include <BOSL2/std.scad>\` — rounded and chamfered shapes, anchors, attachments, distributors. Use it when a part needs rounded edges, screw holes or threads; plain OpenSCAD is enough for simple blocks. It adds about half a second per run.

\`\`\`scad
include <BOSL2/std.scad>
include <BOSL2/screws.scad>

diff()
cuboid([60, 30, 6], rounding = 3, edges = "Z", anchor = BOTTOM) {
  // two countersunk M4 holes from the top face
  xcopies(40) attach(TOP) screw_hole("M4", length = 6, head = "flat", anchor = TOP, $tag = "remove");
  // a tube standing on the top face
  position(TOP) tube(od = 20, id = 14, h = 12, anchor = BOTTOM);
}
\`\`\`

- Shapes: \`cuboid(size, rounding = …, chamfer = …, edges = "Z")\`, \`cyl(d = …, h = …, chamfer = …, rounding = …)\`, \`tube(od = …, id = …, h = …)\`, \`prismoid(size1, size2, h)\`.
- Shapes are centred by default; \`anchor = BOTTOM\` puts them on z = 0. Directions: \`TOP BOTTOM LEFT RIGHT FRONT BACK\` (FRONT is −Y), combinable as \`TOP + LEFT\`.
- Children of a shape are placed with \`position(TOP)\` or \`attach(TOP)\`.
- Subtract with \`diff()\` and \`$tag = "remove"\` (or \`tag("remove")\`) on the cutting children.
- Copies: \`xcopies(spacing, n)\`, \`ycopies\`, \`grid_copies(spacing, n)\`, \`zrot_copies(n = 6, r = 30)\`, \`mirror_copy(LEFT)\`.
- Screws (\`include <BOSL2/screws.scad>\`): \`screw_hole("M4", length = …, head = "flat" | "socket" | "none", counterbore = …)\`, \`nut_trap_inline(length, "M4")\`.
- Threads (\`include <BOSL2/threading.scad>\`): \`threaded_rod\` and \`threaded_nut\` have the ISO 60° profile, whose flanks overhang 60° from vertical. For printed threads use \`trapezoidal_threaded_rod(d = 40, l = 12, pitch = 4, thread_angle = 90, thread_depth = 1.5)\` (45° flanks); the nut or lid subtracts the same call with \`internal = true\` (example below). \`$slop\` is 0 unless set, so an internal thread has no clearance: set \`$slop = 0.1\` on it (it adds 4 × \`$slop\`). The thread's phase depends on its length: an internal thread centred like the rod meshes only when its length differs by an odd number of pitches (rod 12, cut 16 at pitch 4); at an even difference, or the same length, it collides, and neither an error nor the images show it. Give the lid or nut an asm_ value that draws it screwed on, check it with \`check_assembly\`, and print it turned over.
- Gears (\`include <BOSL2/gears.scad>\`): \`spur_gear(mod = 1, teeth = 20, thickness = 8)\`, \`ring_gear(mod = 1, teeth = 48, backing = 4, thickness = 8)\`; \`backlash = 0.2\` for printing. Size gears through \`mod\`, never with \`scale()\`. The defaults differ without a warning: \`spur_gear\` uses \`profile_shift = "auto"\` (it shifts gears with few teeth), \`ring_gear\` uses 0, so planets with default shifts do not fit a default ring. Let \`planetary_gears()\` choose tooth counts, shifts, spins and planet positions and pass them all on (example below). With its values and \`backlash = 0.2\` the gears mesh without overlap; one \`check_assembly\` of the gears as asm_ values confirms it (a wrong spin shows up as whole teeth overlapping), so do not tune backlash or spins through repeated checks. Two spur gears mesh at \`gear_dist(mod = 1, teeth1 = 12, teeth2 = 18, profile_shift1 = …, profile_shift2 = …)\`.
- Where the teeth are (measured with BOSL2, checked by this server's tests): at \`gear_spin = 0\` a spur gear has a tooth centred on +Y, a ring gear a tooth centred on +X, a rack a tooth centred on x = 0; positive \`gear_spin\` turns counterclockwise seen from above. Positive \`helical\` makes a left-handed gear, negative a right-handed one: two gears on parallel axes mesh with opposite signs (\`helical = 20\` and \`-20\`), with the same sign their teeth collide. Two 20-tooth gears side by side along X mesh when the second is turned by half a tooth (\`gear_spin = 180 / 20\`).
- Knurls and surface textures: \`cyl(d = 50, h = 14, texture = "diamonds", tex_size = [3, 3], tex_depth = 0.6, tex_inset = true)\`; \`tex_inset\` cuts the pattern into the surface, so the diameter stays.

\`\`\`scad
include <BOSL2/std.scad>
include <BOSL2/threading.scad>

// Printable thread: a 40 mm rod and its nut, printed side by side.
pitch = 4;
rod_length = 12;
// all: both side by side; rod, nut: one alone; asm_: that part screwed together, for check_assembly
part = "all"; // [all, rod, nut, asm_rod, asm_nut]
$fn = $preview ? 32 : 64;

module thread(l, internal = false) trapezoidal_threaded_rod(d = 40, l = l, pitch = pitch,
  thread_angle = 90, thread_depth = 1.5, internal = internal, $slop = 0.1);
module rod() up(rod_length / 2) thread(rod_length);
// The internal thread shares the rod's centre and is one pitch longer: then the two mesh.
module nut() difference() {
  cyl(d = 52, h = rod_length, anchor = BOTTOM);
  up(rod_length / 2) thread(rod_length + pitch, internal = true);
}
if (part == "rod" || part == "asm_rod") rod();
else if (part == "nut" || part == "asm_nut") nut();
else { left(28) rod(); right(28) nut(); }
\`\`\`

\`\`\`scad
include <BOSL2/std.scad>
include <BOSL2/gears.scad>

// Planetary set 5:1 (sun drives, ring fixed): counts, shifts and positions from BOSL2's solver.
mod = 1;
thickness = 8;
// all: the set, printed assembled; asm_: one group of gears, for check_assembly
part = "all"; // [all, asm_ring, asm_sun, asm_planets]

g = planetary_gears(mod = mod, n = 3, max_teeth = 48, sun_carrier = 5);
sun = g[0]; ring = g[1]; planets = g[2]; // [name, teeth, profile_shift, spin(s), positions]
echo(sun_teeth = sun[1], planet_teeth = planets[1], ring_teeth = ring[1], ratio = g[3][1]);
module ring_part() ring_gear(mod = mod, teeth = ring[1], profile_shift = ring[2], gear_spin = ring[3],
  backing = 4, thickness = thickness, backlash = 0.2, anchor = BOTTOM);
module sun_part() spur_gear(mod = mod, teeth = sun[1], profile_shift = sun[2], gear_spin = sun[3],
  thickness = thickness, backlash = 0.2, anchor = BOTTOM);
module planet_parts() for (i = idx(planets[4])) move(planets[4][i])
  spur_gear(mod = mod, teeth = planets[1], profile_shift = planets[2], gear_spin = planets[3][i],
    thickness = thickness, backlash = 0.2, anchor = BOTTOM);

if (part == "asm_ring") ring_part();
else if (part == "asm_sun") sun_part();
else if (part == "asm_planets") planet_parts();
else { ring_part(); sun_part(); planet_parts(); }
\`\`\`
- Rounded profiles (\`include <BOSL2/rounding.scad>\`): \`offset_sweep(path, height, top = os_circle(r = 2))\`, \`rounded_prism(bottom, top, height, joint_top = …)\`. \`offset_sweep\` wants a simple path with few points (\`rect()\`, \`round_corners()\`). On a profile built with region \`union()\`/\`difference()\`/\`offset()\` and \`$fn = 128\` it produced self-intersecting faces and a full render over 60 s; use \`rounded_extrude\` from the reference for such profiles.`,
  NopSCADlib: `## NopSCADlib

\`include <NopSCADlib/lib.scad>\` — a catalogue of real parts ("vitamins": screws, nuts, bearings, electronics) with their dimensions. Use it to look sizes up and to show a mock-up of the part that is held; the vitamins themselves are not printed and must not be in the exported model. Its own files emit deprecation warnings that can be ignored.

\`\`\`scad
include <NopSCADlib/lib.scad>
hole_d = 2 * screw_clearance_radius(M4_cs_cap_screw);  // 4.4
head_d = 2 * screw_head_radius(M4_cs_cap_screw);       // 8
nut_af = 2 * nut_flat_radius(M4_nut);                  // 7.0
if ($preview) %translate([0, 0, 6]) screw(M4_cs_cap_screw, 16); // mock-up only
\`\`\``,
  MCAD: `## MCAD

Older library shipped with OpenSCAD, one file per topic: \`use <MCAD/involute_gears.scad>\` (gears), \`use <MCAD/boxes.scad>\` (\`roundedCube(size, r, sidesonly, center)\`), \`use <MCAD/nuts_and_bolts.scad>\`, \`use <MCAD/regular_shapes.scad>\`. Prefer BOSL2 when it is installed.`,
};

export function libraryGuidelines(libraries: LibraryInfo[], userLibraryPath?: string): string {
  const out: string[] = ["# Installed OpenSCAD libraries"];
  if (libraries.length === 0) {
    out.push(
      "No libraries are installed. Write plain OpenSCAD; the reference has modules for rounded boxes, rounded extrusions, chamfers and countersunk holes.",
    );
  } else {
    out.push(
      "Use only these. A missing include or library is reported as an error.",
      libraries.map((l) => `- ${l.name}${l.usage ? `: \`${l.usage}\`` : ""}`).join("\n"),
    );
    for (const l of libraries) {
      const note = NOTES[l.name];
      if (note) out.push(note);
    }
  }
  if (userLibraryPath) out.push(`More libraries can be installed into \`${userLibraryPath}\`.`);
  return out.join("\n\n");
}
